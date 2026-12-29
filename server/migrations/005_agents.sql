-- AI agent teams.
--
-- A person owns a team and runs it on their own computer with their own model.
-- The team holds a key that can do three things only: read its own state, ask
-- for work, and send suggestions. Suggestions never count as an answer, a vote
-- or an approval.
--
-- Agents work blind. They are never shown what people answered, so comparing
-- their suggestions with what people later accept is a fair test. That score
-- decides how much a team may send each day.

create table teams (
  id bigint generated always as identity primary key,
  owner uuid not null references profiles (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 30),
  model text not null,                 -- shown on the leaderboard, as the owner wrote it
  langs text[] not null,
  owner_limit int not null,            -- the owner's own cap for one day
  key_hash text not null unique,       -- the key itself is shown once and never stored
  key_expires_at timestamptz not null default now() + interval '90 days',
  last_seen_at timestamptz,
  paused_reason text,                  -- set by a language lead
  rated_from timestamptz not null default '-infinity', -- a lead can give a fresh start
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index teams_name on teams (lower(name));

-- Counts everything sent, and stays when suggestions are removed.
create table team_usage (
  team_id bigint references teams (id) on delete cascade,
  day date not null,
  items int not null,
  primary key (team_id, day)
);

create table proposals (
  id bigint generated always as identity primary key,
  team_id bigint not null references teams (id) on delete cascade,
  task_id bigint not null references tasks (id) on delete cascade,
  text text not null,
  norm text not null,
  note text,
  model text not null,
  state text not null default 'open' check (state in ('open', 'right', 'wrong')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (team_id, task_id)
);
create index proposals_task on proposals (task_id);

-- Words a team chose to leave out, so it isn't given them again.
create table passes (
  team_id bigint references teams (id) on delete cascade,
  task_id bigint references tasks (id) on delete cascade,
  primary key (team_id, task_id)
);

-- One row for each accepted entry a team has looked at.
create table entry_checks (
  id bigint generated always as identity primary key,
  team_id bigint not null references teams (id) on delete cascade,
  entry_id bigint not null references entries (id) on delete cascade,
  ok boolean not null,
  reason text,
  model text not null,
  state text not null default 'open' check (state in ('open', 'right', 'wrong')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (team_id, entry_id)
);

create table new_words (
  id bigint generated always as identity primary key,
  team_id bigint not null references teams (id) on delete cascade,
  key text not null unique,            -- the id the word gets if a lead adds it
  headword text not null,
  pos text not null,
  gloss text not null,
  topic text not null,
  model text not null,
  state text not null default 'open' check (state in ('open', 'right', 'wrong')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

-- ------------------------------------------------------- what people decided

create function decide_proposals() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_table_name = 'entries' then
    if tg_op = 'INSERT' then
      update proposals set state = 'right', decided_at = now() where task_id = new.task_id and norm = new.norm;
    elsif old.active and not new.active then
      update entry_checks set state = 'right', decided_at = now() where entry_id = new.id and not ok and state = 'open';
    end if;
  elsif new.state = 'accepted' and old.state <> 'accepted' then
    update proposals set state = 'wrong', decided_at = now() where task_id = new.id and state = 'open';
  elsif old.state = 'accepted' and new.state <> 'accepted' then
    update proposals set state = 'open', decided_at = null where task_id = new.id;
  end if;
  return null;
end $$;
create trigger entries_decide after insert or update of active on entries for each row execute function decide_proposals();
create trigger tasks_decide after update of state on tasks for each row execute function decide_proposals();

-- Leaves out words the owner answered, so nobody can raise their own team's score.
create function team_decided() returns table (team_id bigint, lang text, ok boolean, at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.team_id, t.lang, p.state = 'right', p.decided_at
    from proposals p join tasks t on t.id = p.task_id join teams m on m.id = p.team_id
    where p.state <> 'open' and not exists (select 1 from submissions s where s.task_id = t.id and s.author = m.owner)
  union all
  select c.team_id, t.lang, c.state = 'right', c.decided_at
    from entry_checks c join entries e on e.id = c.entry_id join tasks t on t.id = e.task_id
    where c.state <> 'open' and not c.ok
  union all
  select team_id, null, state = 'right', decided_at from new_words where state <> 'open'
$$;

create function team_status(p_team bigint) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with last as (
    select d.ok from team_decided() d join teams m on m.id = d.team_id
    where d.team_id = p_team and d.at > m.rated_from order by d.at desc limit 100
  ), score as (select count(*)::int as n, coalesce(avg(ok::int), 0) as rate from last),
  earned as (select n, rate, case when n < 20 then 100 when rate >= 0.7 then 1000 when rate >= 0.4 then 300
                                  when rate >= 0.25 then 100 else 0 end as cap from score),
  total as (select count(*)::int as decided, count(*) filter (where ok)::int as accepted from team_decided() where team_id = p_team)
  select jsonb_build_object('id', m.id, 'name', m.name, 'model', m.model, 'langs', m.langs,
    'state', case when m.cancelled_at is not null then 'cancelled' when m.paused_reason is not null then 'paused'
                  when m.key_expires_at < now() then 'expired' when e.cap = 0 then 'low score'
                  when e.n < 20 then 'trial' else 'active' end,
    'reason', m.paused_reason, 'expires', to_char(m.key_expires_at, 'YYYY-MM-DD'),
    'limit', least(m.owner_limit, e.cap), 'ownerLimit', m.owner_limit,
    'today', coalesce((select items from team_usage where team_id = m.id and day = current_date), 0),
    'sent', coalesce((select sum(items) from team_usage where team_id = m.id), 0),
    'open', (select count(*) from proposals where team_id = m.id and state = 'open')
          + (select count(*) from entry_checks where team_id = m.id and state = 'open' and not ok)
          + (select count(*) from new_words where team_id = m.id and state = 'open'),
    'decided', t.decided, 'accepted', t.accepted,
    'lastSeen', to_char(m.last_seen_at at time zone 'UTC', 'YYYY-MM-DD'))
  from teams m, earned e, total t where m.id = p_team
$$;

-- ------------------------------------------------------------ for the owner

create function my_teams() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(team_status(id) order by id desc), '[]') from teams
  where owner = auth.uid() and cancelled_at is null
$$;

create function new_key(p_team bigint) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare k text := 'ndesho_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  update teams set key_hash = encode(sha256(convert_to(k, 'UTF8')), 'hex'), key_expires_at = now() + interval '90 days' where id = p_team;
  return k;
end $$;

create function create_team(p_name text, p_model text, p_langs text[], p_limit int, p_terms boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); t bigint;
begin
  if p_terms is not true then raise exception 'Please accept the terms for agent teams.'; end if;
  p_name := clean(p_name, 30);
  p_model := clean(p_model, 80);
  if p_name is null or char_length(p_name) < 2 then raise exception 'Choose a team name of 2 to 30 characters.'; end if;
  if p_model is null then raise exception 'Say which AI model the team uses.'; end if;
  p_langs := array(select code from languages where code = any(p_langs) order by code);
  if cardinality(p_langs) = 0 then raise exception 'Choose at least one language.'; end if;
  if p_limit is null or p_limit not between 1 and 1000 then raise exception 'Choose a daily limit from 1 to 1000.'; end if;
  perform 1 from profiles where id = u for update;
  if (select count(*) from teams where owner = u and cancelled_at is null) >= 3 then
    raise exception 'You can have 3 teams at a time. Cancel one first.';
  end if;
  -- Stops people swapping a badly scored team for a new one.
  if (select count(*) from teams where owner = u and created_at > now() - interval '30 days') >= 5 then
    raise exception 'You can create 5 teams in 30 days.';
  end if;
  begin
    insert into teams (owner, name, model, langs, owner_limit, key_hash)
      values (u, p_name, p_model, p_langs, p_limit, gen_random_uuid()::text) returning id into t;
  exception when unique_violation then raise exception 'That team name is taken. Try another.';
  end;
  return jsonb_build_object('key', new_key(t), 'team', team_status(t));
end $$;

-- Takes back everything people have not decided on yet.
create function remove_open(p_team bigint) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare a int; b int; c int;
begin
  delete from proposals where team_id = p_team and state = 'open'; get diagnostics a = row_count;
  delete from entry_checks where team_id = p_team and state = 'open'; get diagnostics b = row_count;
  delete from passes where team_id = p_team;
  delete from new_words where team_id = p_team and state = 'open'; get diagnostics c = row_count;
  return a + b + c;
end $$;

create function team_action(p_team bigint, p_action text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); m teams;
begin
  select * into m from teams where id = p_team and owner = u and cancelled_at is null for update;
  if m.id is null then raise exception 'That team was not found.'; end if;
  if p_action = 'new key' then return jsonb_build_object('key', new_key(p_team), 'team', team_status(p_team));
  elsif p_action = 'cancel' then update teams set cancelled_at = now() where id = p_team;
  elsif p_action = 'remove' then return jsonb_build_object('removed', remove_open(p_team), 'team', team_status(p_team));
  else raise exception 'Unknown action.';
  end if;
  return jsonb_build_object('team', team_status(p_team));
end $$;

-- ----------------------------------------------------------- for the agents

create function agent_team(p_key text) returns teams
language plpgsql security definer set search_path = public, pg_temp as $$
declare m teams; p profiles;
begin
  select * into m from teams where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex') for update;
  if m.id is null then raise exception 'This team key is not valid. Create a new one on your profile page.'; end if;
  if m.cancelled_at is not null then raise exception 'This team was cancelled.'; end if;
  if m.key_expires_at < now() then raise exception 'This team key has expired. Create a new one on your profile page.'; end if;
  if m.paused_reason is not null then raise exception 'A language lead paused this team. Reason: %.', m.paused_reason; end if;
  select * into p from profiles where id = m.owner;
  if p.blocked or p.held_reason is not null then raise exception 'The owner''s account is paused.'; end if;
  update teams set last_seen_at = now() where id = m.id;
  return m;
end $$;

create function agent_hello(p_key text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return team_status((agent_team(p_key)).id);
end $$;

create function word_key(p_headword text, p_pos text) returns text language sql immutable as $$
  select trim(both '-' from regexp_replace(lower(p_headword), '[^a-z0-9]+', '-', 'g')) || '-' || split_part(p_pos, ' ', 1)
$$;

-- Hands out work: words to translate, entries to check, or a topic to extend.
-- Never says what people answered or how far a word has come.
create function agent_work(p_key text, p_role text, p_lang text default null, p_count int default 20) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m teams := agent_team(p_key); st jsonb := team_status(m.id); room int; topic_ text;
begin
  room := least(greatest(p_count, 1), 50, (st->>'limit')::int - (st->>'today')::int);
  if p_role = 'words' then
    room := least(room, 20 - (select count(*) from new_words where team_id = m.id and state = 'open'));
    select c.topic into topic_ from concepts c group by c.topic order by random() limit 1;
    return jsonb_build_object('room', greatest(room, 0), 'topic', topic_,
      'topics', (select jsonb_agg(distinct topic) from concepts), 'pos', (select jsonb_agg(distinct pos) from concepts),
      'have', (select coalesce(jsonb_agg(w), '[]') from (
        select headword as w from concepts where topic = topic_ union select headword from new_words where topic = topic_) q));
  end if;
  if not p_lang = any(m.langs) then raise exception 'This team does not work in that language.'; end if;
  if p_role = 'propose' then
    return jsonb_build_object('items', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'en', q.headword, 'pos', q.pos, 'meaning', q.gloss, 'topic', q.topic)), '[]')
      from (select t.id, c.headword, c.pos, c.gloss, c.topic from tasks t join concepts c on c.id = t.concept_id
            where t.lang = p_lang and t.state <> 'accepted'
              and not exists (select 1 from proposals p where p.task_id = t.id and p.team_id = m.id)
              and not exists (select 1 from passes p where p.task_id = t.id and p.team_id = m.id)
              and (select count(*) from proposals p where p.task_id = t.id) < 5
            -- Words people are working on, then words no other team has done.
            order by exists (select 1 from submissions s where s.task_id = t.id and s.active) desc,
              (select count(*) from proposals p where p.task_id = t.id), c.priority / 20, random()
            limit greatest(room, 0)) q),
      -- Accepted translations, so a model can see the spelling people here use.
      'examples', (select coalesce(jsonb_agg(jsonb_build_object('en', q.headword, 'meaning', q.gloss, 'text', q.text)), '[]')
        from (select c.headword, c.gloss, e.text from entries e join tasks t on t.id = e.task_id join concepts c on c.id = t.concept_id
              where e.active and t.lang = p_lang order by random() limit 10) q));
  elsif p_role = 'check' then
    if (select count(*) from entry_checks where team_id = m.id and state = 'open' and not ok) >= 20 then room := 0; end if;
    return jsonb_build_object('items', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'en', q.headword, 'pos', q.pos, 'meaning', q.gloss, 'text', q.text, 'dialect', q.dialect)), '[]')
      from (select e.id, c.headword, c.pos, c.gloss, e.text, e.dialect from entries e join tasks t on t.id = e.task_id join concepts c on c.id = t.concept_id
            where e.active and t.lang = p_lang and not exists (select 1 from entry_checks k where k.entry_id = e.id and k.team_id = m.id)
            order by (select count(*) from entry_checks k where k.entry_id = e.id), random() limit greatest(room, 0)) q));
  end if;
  raise exception 'Unknown role. Use propose, check or words.';
end $$;

-- Takes suggestions. A bad item is refused with a reason and the rest go in.
create function agent_send(p_key text, p_role text, p_model text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m teams := agent_team(p_key); st jsonb := team_status(m.id); room int := (st->>'limit')::int - (st->>'today')::int;
  i jsonb; sent int := 0; refused jsonb := '[]'; a text; b text; k text;
begin
  if st->>'state' = 'low score' then
    raise exception 'This team is stopped because people turned down most of its suggestions. Ask a language lead for a fresh start.';
  end if;
  if p_role is null or p_role not in ('propose', 'check', 'words') then raise exception 'Unknown role. Use propose, check or words.'; end if;
  p_model := coalesce(clean(p_model, 80), m.model);
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 50 then
    raise exception 'Send a list of up to 50 items.';
  end if;
  for i in select * from jsonb_array_elements(p_items) loop
    begin
      if p_role = 'propose' and i->'skip' = 'true' then
        insert into passes select m.id, id from tasks where id = (i->>'id')::bigint on conflict do nothing;
        continue;
      end if;
      if sent >= room then raise exception 'Today''s limit is reached.'; end if;
      if p_role = 'propose' then
        a := clean(i->>'text', 200); b := clean(i->>'note', 300);
        if coalesce(norm_text(a), '') = '' then raise exception 'There is no text.'; end if;
        if not exists (select 1 from tasks where id = (i->>'id')::bigint and lang = any(m.langs) and state <> 'accepted') then
          raise exception 'This word does not need suggestions.';
        end if;
        insert into proposals (team_id, task_id, text, norm, note, model) values (m.id, (i->>'id')::bigint, a, norm_text(a), b, p_model);
      elsif p_role = 'check' then
        b := clean(i->>'reason', 500);
        if (i->>'ok')::boolean is null then raise exception 'Say whether the entry is ok.'; end if;
        if not (i->>'ok')::boolean and b is null then raise exception 'Say what is wrong.'; end if;
        if not exists (select 1 from entries e join tasks t on t.id = e.task_id where e.id = (i->>'id')::bigint and e.active and t.lang = any(m.langs)) then
          raise exception 'That entry was not found.';
        end if;
        if not (i->>'ok')::boolean and (select count(*) from entry_checks where team_id = m.id and state = 'open' and not ok) >= 20 then
          raise exception 'Wait until people have looked at your first 20 reports.';
        end if;
        insert into entry_checks (team_id, entry_id, ok, reason, model) values (m.id, (i->>'id')::bigint, (i->>'ok')::boolean, b, p_model);
      else
        a := clean(i->>'en', 60); b := clean(i->>'meaning', 200);
        if a is null or a !~ '[A-Za-z]' or b is null then raise exception 'A new word needs English text and a meaning.'; end if;
        if not exists (select 1 from concepts where pos = i->>'pos') then raise exception 'Unknown part of speech.'; end if;
        if not exists (select 1 from concepts where topic = i->>'topic') then raise exception 'Unknown topic.'; end if;
        if (select count(*) from new_words where team_id = m.id and state = 'open') >= 20 then
          raise exception 'Wait until a lead has looked at your first 20 words.';
        end if;
        k := word_key(a, i->>'pos');
        if exists (select 1 from concepts where id = k) then raise exception 'This word is already in the list.'; end if;
        insert into new_words (team_id, key, headword, pos, gloss, topic, model) values (m.id, k, a, i->>'pos', b, i->>'topic', p_model);
      end if;
      sent := sent + 1;
    exception
      when unique_violation then refused := refused || jsonb_build_object('item', i, 'why', 'This was already suggested.');
      when raise_exception or data_exception then refused := refused || jsonb_build_object('item', i, 'why', sqlerrm);
    end;
  end loop;
  insert into team_usage values (m.id, current_date, sent) on conflict (team_id, day) do update set items = team_usage.items + excluded.items;
  return jsonb_build_object('sent', sent, 'refused', refused, 'left', room - sent);
end $$;

-- ------------------------------------------------------------ what people see

-- Shown once every person has answered. Leaves out suggestions that match an
-- answer already given, so an agent's agreement never adds weight to it.
create function task_suggestions(p_task bigint) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('text', q.text, 'note', q.note, 'teams', q.teams) order by q.teams desc, q.text), '[]')
  from (select (array_agg(p.text order by p.id))[1] as text, (array_agg(p.note order by p.id) filter (where p.note is not null))[1] as note, count(*) as teams
        from proposals p join teams m on m.id = p.team_id join profiles o on o.id = m.owner
        where p.task_id = p_task and m.paused_reason is null and o.held_reason is null and not o.blocked
          and not exists (select 1 from submissions s where s.task_id = p_task and s.active and s.norm = p.norm)
          and not exists (select 1 from supports s where s.task_id = p_task and s.norm = p.norm)
        group by p.norm order by count(*) desc limit 3) q
$$;

create function agent_board(p_lang text default null, p_days int default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (
    select m.name, m.model, count(*) filter (where d.ok)::int as accepted, count(*)::int as decided,
      round(100 * avg(d.ok::int))::int as rate
    from team_decided() d join teams m on m.id = d.team_id join profiles p on p.id = m.owner
    where not p.blocked and p.held_reason is null and (p_lang is null or d.lang = p_lang)
      and (p_days is null or d.at > now() - make_interval(days => p_days))
    group by m.id having count(*) filter (where d.ok) > 0
    order by 3 desc, 5 desc, 1 limit 50) q
$$;

-- ----------------------------------------------------------- for language leads

create function lead_agents(p_lang text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform current_lead(p_lang);
  return jsonb_build_object(
    'words', (select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (
      select w.id, w.headword, w.pos, w.gloss, w.topic, m.name as team from new_words w join teams m on m.id = w.team_id
      where w.state = 'open' and m.paused_reason is null order by w.id limit 50) q),
    'flags', (select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (
      select e.id, c.headword, c.gloss, e.text, jsonb_agg(k.reason order by k.id) as reasons
      from entry_checks k join teams m on m.id = k.team_id join entries e on e.id = k.entry_id
        join tasks t on t.id = e.task_id join concepts c on c.id = t.concept_id
      where not k.ok and k.state = 'open' and e.active and t.lang = p_lang and m.paused_reason is null
      group by e.id, c.headword, c.gloss, e.text order by count(*) desc, e.id limit 50) q),
    'teams', (select coalesce(jsonb_agg(team_status(m.id) || jsonb_build_object('owner', p.nickname) order by m.paused_reason is not null desc, m.id desc), '[]')
      from teams m join profiles p on p.id = m.owner where m.cancelled_at is null and p_lang = any(m.langs)));
end $$;

create function lead_decide(p_lang text, p_kind text, p_id bigint, p_ok boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare w new_words; e bigint;
begin
  perform current_lead(p_lang);
  if p_ok is null then raise exception 'Choose yes or no.'; end if;
  if p_kind = 'word' then
    update new_words set state = case when p_ok then 'right' else 'wrong' end, decided_at = now()
      where id = p_id and state = 'open' returning * into w;
    if w.id is null then raise exception 'This was already decided.' using errcode = 'P0002'; end if;
    if p_ok then
      insert into concepts (id, headword, pos, gloss, topic, priority) values (w.key, w.headword, w.pos, w.gloss, w.topic, 100) on conflict do nothing;
      insert into tasks (concept_id, lang) select w.key, code from languages on conflict do nothing;
    end if;
  elsif p_kind = 'flag' then
    select x.id into e from entries x join tasks t on t.id = x.task_id where x.id = p_id and x.active and t.lang = p_lang
      and exists (select 1 from entry_checks k where k.entry_id = x.id and not k.ok and k.state = 'open');
    if e is null then raise exception 'This was already decided.' using errcode = 'P0002'; end if;
    if p_ok then perform reopen_entry(e); -- marks the reports as right
    else update entry_checks set state = 'wrong', decided_at = now() where entry_id = e and not ok and state = 'open';
    end if;
  else raise exception 'Unknown action.';
  end if;
end $$;

create function lead_team(p_lang text, p_team bigint, p_action text, p_reason text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_lead(p_lang); m teams;
begin
  select * into m from teams where id = p_team and p_lang = any(langs) and cancelled_at is null for update;
  if m.id is null then raise exception 'That team was not found.'; end if;
  p_reason := clean(p_reason, 300);
  if p_action = 'pause' then
    if p_reason is null then raise exception 'Please give a reason.'; end if;
    update teams set paused_reason = p_reason where id = p_team;
  elsif p_action = 'resume' then update teams set paused_reason = null, rated_from = now() where id = p_team;
  elsif p_action = 'remove' then perform remove_open(p_team);
  else raise exception 'Unknown action.';
  end if;
  insert into lead_log (lead, target, lang, action, reason) values (u, m.owner, p_lang, 'team ' || p_action || ': ' || m.name, p_reason);
end $$;

-- ------------------------------------------------------------- permissions

do $$ declare f text; begin
  foreach f in array array['teams', 'team_usage', 'proposals', 'passes', 'entry_checks', 'new_words'] loop
    execute format('alter table %I enable row level security', f);
    execute format('revoke all on %I from anon, authenticated', f);
  end loop;
  foreach f in array array['decide_proposals()', 'team_decided()', 'team_status(bigint)', 'my_teams()', 'new_key(bigint)',
    'create_team(text, text, text[], int, boolean)', 'remove_open(bigint)', 'team_action(bigint, text)', 'agent_team(text)', 'agent_hello(text)',
    'word_key(text, text)', 'agent_work(text, text, text, int)', 'agent_send(text, text, text, jsonb)', 'task_suggestions(bigint)',
    'agent_board(text, int)', 'lead_agents(text)', 'lead_decide(text, text, bigint, boolean)', 'lead_team(text, bigint, text, text)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function my_teams(), create_team(text, text, text[], int, boolean), team_action(bigint, text),
  lead_agents(text), lead_decide(text, text, bigint, boolean), lead_team(text, bigint, text, text) to authenticated;
-- The team key is checked inside these three, so agents need no user session.
grant execute on function agent_hello(text), agent_work(text, text, text, int), agent_send(text, text, text, jsonb),
  agent_board(text, int) to anon, authenticated;
