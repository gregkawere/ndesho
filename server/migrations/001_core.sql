-- NdeSho core: tables and review rules.
-- People never touch tables directly. Every change goes through a function in
-- this file, so the app, an agent or a script cannot skip a review step.

create table languages (
  code text primary key,
  name text not null
);
insert into languages values ('sn', 'Shona'), ('nd', 'Ndebele');

create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 2 and 30),
  kind text not null default 'person' check (kind in ('person', 'agent')),
  is_lead boolean not null default false,
  blocked boolean not null default false,
  held_reason text,                    -- set while an account is paused
  resumed_at timestamptz,
  email_key text unique,               -- a hash, so one inbox gets one account
  show_on_board boolean not null default true,
  accepted_terms_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index profiles_nickname on profiles (lower(nickname));

create table profile_languages (
  user_id uuid references profiles (id) on delete cascade,
  lang text references languages (code),
  primary key (user_id, lang)
);

create table concepts (
  id text primary key,
  headword text not null,
  pos text not null,
  gloss text not null,
  topic text not null,
  priority int not null
);

create table tasks (
  id bigint generated always as identity primary key,
  concept_id text not null references concepts (id),
  lang text not null references languages (code),
  state text not null default 'answering'
    check (state in ('answering', 'comparing', 'cross_checking', 'accepted', 'stuck')),
  needed int not null default 3,       -- people who must answer
  round int not null default 0,        -- comparison rounds so far
  rounds_used int not null default 0,  -- rounds since people were last added
  state_since timestamptz not null default now(),
  unique (concept_id, lang)
);
create index tasks_pick on tasks (lang, state);

create table assignments (
  task_id bigint references tasks (id) on delete cascade,
  user_id uuid references profiles (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '1 hour',
  skipped boolean not null default false,
  primary key (task_id, user_id)
);

create table submissions (
  id bigint generated always as identity primary key,
  task_id bigint not null references tasks (id) on delete cascade,
  author uuid not null references profiles (id) on delete cascade,
  text text not null,
  norm text not null,
  first_norm text not null,            -- the answer given before seeing others
  pronunciation text,
  dialect text,
  noun_class text,
  note text,
  active boolean not null default true,
  responded_round int not null default 0,
  created_at timestamptz not null default now(),
  unique (task_id, author)
);
create index submissions_author on submissions (author, created_at);

-- Which spellings each person says are correct. Usually one, sometimes two.
create table supports (
  task_id bigint references tasks (id) on delete cascade,
  user_id uuid references profiles (id) on delete cascade,
  norm text not null,
  primary key (task_id, user_id, norm)
);

create table comments (
  id bigint generated always as identity primary key,
  task_id bigint not null references tasks (id) on delete cascade,
  author uuid not null references profiles (id) on delete cascade,
  round int not null,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);

create table recordings (
  id bigint generated always as identity primary key,
  task_id bigint not null references tasks (id) on delete cascade,
  speaker uuid not null references profiles (id) on delete cascade,
  norm text not null,
  path text not null unique,
  duration_ms int not null check (duration_ms between 200 and 10500),
  may_publish boolean not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index recordings_one_live on recordings (task_id, speaker, norm) where active;

create table voice_reviews (
  recording_id bigint references recordings (id) on delete cascade,
  reviewer uuid references profiles (id) on delete cascade,
  ok boolean not null,
  primary key (recording_id, reviewer)
);

create table confirmations (
  task_id bigint references tasks (id) on delete cascade,
  norm text not null,
  reviewer uuid references profiles (id) on delete cascade,
  primary key (task_id, norm, reviewer)
);

create table entries (
  id bigint generated always as identity primary key,
  task_id bigint not null references tasks (id),
  text text not null,
  norm text not null,
  dialect text,
  noun_class text,
  pronunciation text,
  approvals int not null check (approvals >= 3),
  recording_id bigint references recordings (id) on delete set null,
  pack text not null default 'core',
  version int not null,
  active boolean not null default true,
  accepted_at timestamptz not null default now()
);
create unique index entries_one_live on entries (task_id, norm) where active;

create table reports (
  entry_id bigint references entries (id) on delete cascade,
  reporter uuid references profiles (id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 1000),
  settled boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (entry_id, reporter)
);

create table points (
  user_id uuid not null references profiles (id) on delete cascade,
  entry_id bigint not null references entries (id) on delete cascade,
  kind text not null,
  amount int not null,
  earned_at timestamptz not null default now(),
  primary key (user_id, entry_id, kind)
);

-- Used by the rules in 004_trust.sql.
create table trusted_people (
  user_id uuid references profiles (id) on delete cascade,
  lang text references languages (code),
  added_by uuid references profiles (id) on delete set null,
  primary key (user_id, lang)
);

-- Agreed by three people, none of them trusted yet.
create table final_queue (
  task_id bigint references tasks (id) on delete cascade,
  norm text not null,
  recording_id bigint not null references recordings (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (task_id, norm)
);

-- Final checks (expected is null) and spot checks (expected is the right reply).
create table reviews (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles (id) on delete cascade,
  lang text not null references languages (code),
  concept_id text not null references concepts (id),
  task_id bigint references tasks (id) on delete cascade,
  entry_id bigint references entries (id) on delete cascade,
  norm text not null,
  text text not null,
  recording_id bigint references recordings (id) on delete set null,
  expected boolean,
  verdict boolean,
  reason text,
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index reviews_user on reviews (user_id, lang, created_at);

create table lead_log (
  id bigint generated always as identity primary key,
  lead uuid references profiles (id) on delete set null,
  target uuid references profiles (id) on delete cascade,
  lang text not null,
  action text not null,
  reason text,
  at timestamptz not null default now()
);

-- ---------------------------------------------------------------- helpers

-- Ignores capitals, spacing and sentence punctuation. Keeps the apostrophe,
-- because it changes the sound of a word (n'anga is not nanga).
create function norm_text(t text) returns text language sql immutable as $$
  select trim(regexp_replace(
    regexp_replace(translate(lower(normalize(t, NFC)), '’‘ʼ`', ''''''''''), '[.,!?;:"“”()\-]', ' ', 'g'),
    '\s+', ' ', 'g'))
$$;

create function clean(t text, max_len int) returns text language plpgsql immutable as $$
begin
  t := nullif(trim(regexp_replace(normalize(t, NFC), '\s+', ' ', 'g')), '');
  if char_length(t) > max_len then
    raise exception 'That is too long. The limit is % characters.', max_len;
  end if;
  return t;
end $$;

create function current_person() returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare p profiles;
begin
  select * into p from profiles where id = auth.uid();
  if p.id is null then raise exception 'Please sign in and choose a nickname first.'; end if;
  if p.kind <> 'person' then raise exception 'Agents cannot translate, vote or approve.'; end if;
  if p.blocked then raise exception 'This account is blocked.'; end if;
  if p.held_reason is not null then
    raise exception 'Your account is paused until a language lead has looked at it. Reason: %.', p.held_reason;
  end if;
  return p.id;
end $$;

-- Locks the task so two people acting at once are handled one after the other.
create function lock_task(p_task bigint, p_state text) returns tasks
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tasks;
begin
  select * into t from tasks where id = p_task for update;
  if t.id is null then raise exception 'That word was not found.'; end if;
  if t.state <> p_state then
    raise exception 'This word has moved on. Refresh to see where it is.' using errcode = 'P0002';
  end if;
  return t;
end $$;

create function is_participant(p_task bigint, p_user uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from submissions where task_id = p_task and author = p_user and active)
$$;

-- Spellings backed by three or more active people.
create function agreed(p_task bigint) returns table (norm text, people int)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.norm, count(*)::int
  from supports s join submissions a on a.task_id = s.task_id and a.author = s.user_id and a.active
  where s.task_id = p_task group by s.norm having count(*) >= 3
$$;

create function open_candidates(p_task bigint) returns setof text
language sql stable security definer set search_path = public, pg_temp as $$
  select a.norm from agreed(p_task) a
  where not exists (select 1 from entries e where e.task_id = p_task and e.norm = a.norm and e.active)
$$;

create function set_state(p_task bigint, p_state text) returns void
language sql security definer set search_path = public, pg_temp as $$
  update tasks set state = p_state, state_since = now() where id = p_task
$$;

-- No agreement: compare again, then bring in two more people, then ask a lead.
create function advance_dispute(p_task bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tasks;
begin
  select * into t from tasks where id = p_task;
  delete from confirmations where task_id = p_task;
  delete from final_queue where task_id = p_task;
  if t.rounds_used < 2 then
    update tasks set round = round + 1, rounds_used = rounds_used + 1 where id = p_task;
    perform set_state(p_task, 'comparing');
  elsif t.needed = 3 then
    update tasks set needed = 5, rounds_used = 0 where id = p_task;
    perform set_state(p_task, 'answering');
  else
    perform set_state(p_task, 'stuck');
  end if;
end $$;

-- Runs when everyone needed has answered.
create function settle_answers(p_task bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (
    select 1 from submissions s where s.task_id = p_task and s.active and not exists (
      select 1 from supports u join agreed(p_task) a on a.norm = u.norm
      where u.task_id = p_task and u.user_id = s.author)
  ) then
    perform advance_dispute(p_task);
  elsif exists (select 1 from open_candidates(p_task)) then
    perform set_state(p_task, 'cross_checking');
  else
    perform set_state(p_task, 'accepted');
  end if;
end $$;

-- Seats left empty for a week go to someone else, so one absent person
-- cannot hold up a word.
create function release_stale(p_lang text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tasks; u uuid;
begin
  for t in select * from tasks where lang = p_lang and state in ('comparing', 'cross_checking')
           and state_since < now() - interval '7 days' order by id limit 20 for update skip locked
  loop
    for u in select author from submissions s where s.task_id = t.id and s.active
             and task_need(t.id, s.author) in ('compare', 'check', 'record') loop
      perform vacate(t.id, u);
    end loop;
  end loop;
end $$;

-- A recording can still pass if two listeners other than the speaker have
-- approved it or could still do so.
create function recording_viable(p_recording bigint) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select (select count(*) from supports s
            join submissions a on a.task_id = s.task_id and a.author = s.user_id and a.active
          where s.task_id = r.task_id and s.norm = r.norm and s.user_id <> r.speaker)
       - (select count(*) from voice_reviews v
            join supports s on s.task_id = r.task_id and s.norm = r.norm and s.user_id = v.reviewer
          where v.recording_id = r.id and not v.ok) >= 2
  from recordings r where r.id = p_recording and r.active
$$;

create function needs_recording(p_task bigint, p_norm text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select not exists (select 1 from recordings r
    where r.task_id = p_task and r.norm = p_norm and r.active and recording_viable(r.id))
$$;

-- What the task is waiting for from this person.
create function task_need(p_task bigint, p_user uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare t tasks; s submissions;
begin
  select * into t from tasks where id = p_task;
  select * into s from submissions where task_id = p_task and author = p_user and active;
  if s.id is null then return 'none'; end if;
  if t.state = 'comparing' then
    return case when s.responded_round < t.round then 'compare' else 'wait' end;
  elsif t.state = 'cross_checking' then
    if exists (
      select 1 from open_candidates(p_task) c(norm)
      join supports u on u.task_id = p_task and u.user_id = p_user and u.norm = c.norm
      where not exists (select 1 from confirmations k
                        where k.task_id = p_task and k.norm = c.norm and k.reviewer = p_user)
         or exists (select 1 from recordings r
                    where r.task_id = p_task and r.norm = c.norm and r.active and r.speaker <> p_user
                      and not exists (select 1 from voice_reviews v
                                      where v.recording_id = r.id and v.reviewer = p_user))
    ) then return 'check'; end if;
    if exists (
      select 1 from open_candidates(p_task) c(norm)
      join supports u on u.task_id = p_task and u.user_id = p_user and u.norm = c.norm
      where needs_recording(p_task, c.norm)
    ) then return 'record'; end if;
    return 'wait';
  end if;
  return case when t.state = 'accepted' then 'done' else 'wait' end;
end $$;

create function accept_candidate(p_task bigint, p_norm text, p_recording bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare e bigint; n int; best submissions; shown text;
begin
  select count(*) into n from confirmations where task_id = p_task and norm = p_norm;
  select mode() within group (order by text) into shown
    from submissions where task_id = p_task and active and norm = p_norm;
  select * into best from submissions where task_id = p_task and active and norm = p_norm
    order by (noun_class is not null)::int + (pronunciation is not null)::int + (dialect is not null)::int desc, id limit 1;
  insert into entries (task_id, text, norm, dialect, noun_class, pronunciation, approvals, recording_id, version)
    values (p_task, coalesce(shown, p_norm), p_norm, best.dialect, best.noun_class, best.pronunciation, n, p_recording,
            1 + coalesce((select max(version) from entries where task_id = p_task), 0))
    returning id into e;

  insert into points (user_id, entry_id, kind, amount)
    select c.reviewer, e, 'cross_check', 3 from confirmations c where c.task_id = p_task and c.norm = p_norm
    union all
    select s.author, e, 'translation', case when s.first_norm = p_norm then 10 else 5 end
      from submissions s join confirmations c on c.task_id = p_task and c.norm = p_norm and c.reviewer = s.author
      where s.task_id = p_task and s.active and s.norm = p_norm
    union all
    select r.speaker, e, 'recording', 5 from recordings r
      where r.task_id = p_task and r.norm = p_norm and r.active
        and (select count(*) from voice_reviews v where v.recording_id = r.id and v.ok) >= 2;

  -- A report earns points once the entry it named is replaced by a new one.
  insert into points (user_id, entry_id, kind, amount)
    select r.reporter, e, 'report', 15 from reports r join entries old on old.id = r.entry_id
    where old.task_id = p_task and not r.settled and not old.active and old.norm <> p_norm
    on conflict do nothing;
  update reports r set settled = true from entries old
    where old.id = r.entry_id and old.task_id = p_task and not old.active;
end $$;

create function evaluate_checks(p_task bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c text; rec bigint;
begin
  for c in select * from open_candidates(p_task) loop
    if (select count(*) from confirmations where task_id = p_task and norm = c) < 3 then continue; end if;
    select r.id into rec from recordings r
      where r.task_id = p_task and r.norm = c and r.active
        and (select count(*) from voice_reviews v where v.recording_id = r.id and v.ok) >= 2
      order by (select count(*) from voice_reviews v where v.recording_id = r.id and not v.ok), r.may_publish desc, r.id
      limit 1;
    if rec is null then continue; end if;
    if exists (select 1 from confirmations k join tasks t on t.id = k.task_id
               where k.task_id = p_task and k.norm = c and is_trusted(k.reviewer, t.lang)) then
      delete from final_queue where task_id = p_task and norm = c;
      perform accept_candidate(p_task, c, rec);
    else
      insert into final_queue (task_id, norm, recording_id) values (p_task, c, rec)
        on conflict (task_id, norm) do update set recording_id = excluded.recording_id;
    end if;
  end loop;
  if not exists (select 1 from open_candidates(p_task)) then
    perform set_state(p_task, 'accepted');
  end if;
end $$;

-- ------------------------------------------------- functions the app may call

create function me() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('nickname', p.nickname, 'isLead', p.is_lead, 'held', p.held_reason, 'showOnBoard', p.show_on_board,
    'langs', (select coalesce(jsonb_agg(lang order by lang), '[]') from profile_languages where user_id = p.id),
    'points', (select coalesce(sum(amount), 0) from points where user_id = p.id))
  from profiles p where p.id = auth.uid()
$$;

create function join_project(p_nickname text, p_langs text[], p_terms boolean, p_show boolean default true)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Please sign in first.'; end if;
  if p_terms is not true then raise exception 'Please accept the contributor terms to join.'; end if;
  p_nickname := clean(p_nickname, 30);
  if p_nickname is null or char_length(p_nickname) < 2 then
    raise exception 'Choose a nickname of 2 to 30 characters.';
  end if;
  begin
    insert into profiles (id, nickname, show_on_board, email_key)
      values (auth.uid(), p_nickname, p_show, (select email_key(email) from auth.users where id = auth.uid()))
      on conflict (id) do update set nickname = excluded.nickname, show_on_board = excluded.show_on_board;
  exception when unique_violation then
    if exists (select 1 from profiles p join auth.users a on a.id = auth.uid()
               where p.id <> a.id and p.email_key = email_key(a.email)) then
      raise exception 'This email address already has an account. Sign in the way you did before.';
    end if;
    raise exception 'That nickname is taken. Try another.';
  end;
  delete from profile_languages where user_id = auth.uid();
  insert into profile_languages select auth.uid(), l from unnest(p_langs) l group by l; -- may be empty: some people only run agents
  return me();
end $$;

create function task_card(p_task bigint) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', t.id, 'lang', t.lang, 'state', t.state, 'round', t.round,
    'headword', c.headword, 'pos', c.pos, 'gloss', c.gloss, 'topic', c.topic, 'needed', t.needed,
    'answered', (select count(*) from submissions s where s.task_id = t.id and s.active))
  from tasks t join concepts c on c.id = t.concept_id where t.id = p_task
$$;

-- Hands out a word at random. People cannot pick words, which makes it hard
-- for friends to arrange to approve each other.
create function next_task(p_lang text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); pick bigint; done_today int; cap int; review jsonb; avoid uuid[];
begin
  if not exists (select 1 from profile_languages where user_id = u and lang = p_lang) then
    raise exception 'Add this language to your profile first.';
  end if;
  perform release_stale(p_lang);

  select a.task_id into pick from assignments a join tasks t on t.id = a.task_id
    where a.user_id = u and not a.skipped and a.expires_at > now() and t.lang = p_lang
      and t.state = 'answering' and not is_participant(t.id, u) limit 1;
  if pick is not null then return task_card(pick) || '{"kind": "word"}'; end if;

  review := next_review(u, p_lang);
  if review is not null then return review; end if;

  select count(*) into done_today from submissions where author = u and created_at > now() - interval '1 day';
  select case when created_at > now() - interval '7 days' then 100 else 500 end into cap from profiles where id = u;
  if done_today >= cap then raise exception 'You have reached today''s limit of % words. Thank you! Come back tomorrow.', cap; end if;

  avoid := overshared(u, p_lang);
  select id into pick from (
    select t.id, c.priority,
      (select count(*) from submissions s where s.task_id = t.id and s.active) as answered,
      (select count(*) from assignments a where a.task_id = t.id and not a.skipped and a.expires_at > now()
         and not is_participant(t.id, a.user_id)) as held, t.needed
    from tasks t join concepts c on c.id = t.concept_id
    where t.lang = p_lang and t.state = 'answering'
      and not exists (select 1 from submissions s where s.task_id = t.id and s.author = u)
      and not exists (select 1 from assignments a where a.task_id = t.id and a.user_id = u and a.skipped)
      and not exists (select 1 from submissions s where s.task_id = t.id and s.active and s.author = any(avoid))
  ) q where answered + held < needed
  order by (answered > 0) desc, priority / 20, random() limit 1;
  if pick is null then return null; end if;

  insert into assignments (task_id, user_id) values (pick, u)
    on conflict (task_id, user_id) do update set expires_at = now() + interval '1 hour';
  return task_card(pick) || '{"kind": "word"}';
end $$;

create function skip_task(p_task bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update assignments set skipped = true where task_id = p_task and user_id = current_person();
end $$;

create function submit_answer(p_task bigint, p_text text, p_pronunciation text default null,
  p_dialect text default null, p_noun_class text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); t tasks; n text;
begin
  t := lock_task(p_task, 'answering');
  if not exists (select 1 from assignments where task_id = p_task and user_id = u and not skipped) then
    raise exception 'This word was not given to you.';
  end if;
  if is_participant(p_task, u) then raise exception 'You have already answered this word.'; end if;
  if (select count(*) from submissions where task_id = p_task and active) >= t.needed then
    raise exception 'Enough people have answered this word. Take another one.' using errcode = 'P0002';
  end if;
  p_text := clean(p_text, 200);
  n := norm_text(p_text);
  if coalesce(n, '') = '' then raise exception 'Type a translation first.'; end if;

  insert into submissions (task_id, author, text, norm, first_norm, pronunciation, dialect, noun_class, note)
    values (p_task, u, p_text, n, n, clean(p_pronunciation, 200), clean(p_dialect, 60), clean(p_noun_class, 20), clean(p_note, 1000));
  insert into supports values (p_task, u, n);
  if (select count(*) from submissions where task_id = p_task and active) >= t.needed then
    perform settle_answers(p_task);
  end if;
  return get_task(p_task);
end $$;

-- Compare step: keep, change or switch your answer, and say which others are also right.
create function respond(p_task bigint, p_text text, p_also text[] default '{}', p_comment text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); t tasks; n text; also text[];
begin
  t := lock_task(p_task, 'comparing');
  if not is_participant(p_task, u) then raise exception 'You are not working on this word.'; end if;
  if (select responded_round from submissions where task_id = p_task and author = u) >= t.round then
    raise exception 'You have already replied in this round.';
  end if;
  p_text := clean(p_text, 200);
  n := norm_text(p_text);
  if coalesce(n, '') = '' then raise exception 'Type a translation first.'; end if;
  p_comment := clean(p_comment, 1000);
  select coalesce(array_agg(distinct norm_text(x)), '{}') into also from unnest(p_also) x;
  if exists (select 1 from unnest(also) x where x <> n and not exists
             (select 1 from submissions where task_id = p_task and active and norm = x)) then
    raise exception 'You can only agree with an answer someone gave.';
  end if;
  if p_comment is null and not exists (
      select 1 from submissions where task_id = p_task and active and author <> u and norm = n
      union all select 1 from supports where task_id = p_task and user_id <> u and norm = n) then
    raise exception 'Nobody else gave this answer yet, so please explain why it is right.';
  end if;

  update submissions set text = p_text, norm = n, responded_round = t.round where task_id = p_task and author = u;
  delete from supports where task_id = p_task and user_id = u;
  insert into supports select p_task, u, x from unnest(also || n) x group by x;
  if p_comment is not null then
    insert into comments (task_id, author, round, body) values (p_task, u, t.round, p_comment);
  end if;

  if not exists (select 1 from submissions where task_id = p_task and active and responded_round < t.round) then
    if exists (select 1 from open_candidates(p_task)) then perform set_state(p_task, 'cross_checking');
    elsif exists (select 1 from agreed(p_task)) then perform set_state(p_task, 'accepted');
    else perform advance_dispute(p_task);
    end if;
  end if;
  return get_task(p_task);
end $$;

create function add_recording(p_task bigint, p_text text, p_path text, p_duration_ms int, p_may_publish boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); n text := norm_text(p_text); st text;
begin
  select state into st from tasks where id = p_task for update;
  if st in ('accepted', 'stuck') then raise exception 'This word no longer needs a recording.' using errcode = 'P0002'; end if;
  if not is_participant(p_task, u) or not exists
     (select 1 from supports where task_id = p_task and user_id = u and norm = n) then
    raise exception 'You can only record a translation you agree with.';
  end if;
  if p_path not like u::text || '/%' then raise exception 'That recording is not yours.'; end if;
  if p_may_publish is null then raise exception 'Say whether the recording may be published.'; end if;
  update recordings set active = false where task_id = p_task and speaker = u and norm = n and active;
  insert into recordings (task_id, speaker, norm, path, duration_ms, may_publish)
    values (p_task, u, n, p_path, p_duration_ms, p_may_publish);
  return get_task(p_task);
end $$;

-- Cross-check step. p_voice maps recording id to true (clear and correct) or false.
create function cross_check(p_task bigint, p_text text, p_ok boolean, p_voice jsonb default '{}', p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); t tasks; n text := norm_text(p_text); v record; r recordings;
begin
  t := lock_task(p_task, 'cross_checking');
  if not is_participant(p_task, u) or not exists
     (select 1 from supports where task_id = p_task and user_id = u and norm = n) then
    raise exception 'You are not checking this translation.';
  end if;
  if not exists (select 1 from open_candidates(p_task) c(x) where x = n) then
    raise exception 'This translation is already settled.' using errcode = 'P0002';
  end if;
  if p_ok is null then raise exception 'Say whether the translation is correct.'; end if;
  p_reason := clean(p_reason, 1000);
  if not p_ok then
    if p_reason is null then raise exception 'Please say what is wrong.'; end if;
    insert into comments (task_id, author, round, body) values (p_task, u, t.round + 1, p_reason);
    perform advance_dispute(p_task);
    return get_task(p_task);
  end if;

  for v in select key::bigint as id, value::boolean as ok from jsonb_each_text(coalesce(p_voice, '{}')) loop
    select * into r from recordings where id = v.id and task_id = p_task and norm = n and active;
    if r.id is null then raise exception 'That recording was replaced. Refresh and listen again.' using errcode = 'P0002'; end if;
    if r.speaker = u then raise exception 'You cannot approve your own recording.'; end if;
    insert into voice_reviews values (r.id, u, v.ok)
      on conflict (recording_id, reviewer) do update set ok = excluded.ok;
  end loop;
  insert into confirmations values (p_task, n, u) on conflict do nothing;
  perform evaluate_checks(p_task);
  return get_task(p_task);
end $$;

-- Everything one person may see about a word. Other answers stay hidden until
-- they have given their own and everyone needed has answered.
create function get_task(p_task bigint) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); t tasks; open boolean; mine boolean; card jsonb := task_card(p_task);
begin
  select * into t from tasks where id = p_task;
  mine := is_participant(p_task, u);
  if not mine and not exists (select 1 from assignments where task_id = p_task and user_id = u and not skipped) then
    raise exception 'You are not working on this word.';
  end if;
  open := mine and t.state <> 'answering';
  return card || jsonb_build_object(
    'need', case when mine then task_need(p_task, u) else 'answer' end,
    'answers', (select coalesce(jsonb_agg(jsonb_build_object(
        'who', a.who, 'mine', a.author = u, 'text', a.text, 'norm', a.norm, 'pronunciation', a.pronunciation,
        'dialect', a.dialect, 'nounClass', a.noun_class, 'note', a.note,
        'supports', (select jsonb_agg(norm) from supports s where s.task_id = p_task and s.user_id = a.author)) order by a.who), '[]')
      from (select s.*, row_number() over (order by s.id) as who from submissions s where s.task_id = p_task and s.active) a
      where a.author = u or open),
    'comments', (select coalesce(jsonb_agg(jsonb_build_object('who', w.who, 'mine', c.author = u, 'round', c.round, 'body', c.body) order by c.id), '[]')
      from comments c left join (select author, row_number() over (order by id) as who from submissions
                            where task_id = p_task and active) w on w.author = c.author
      where c.task_id = p_task and open),
    'suggestions', case when open then task_suggestions(p_task) else '[]' end,
    'awaitingTrusted', mine and exists (select 1 from final_queue f where f.task_id = p_task),
    'candidates', (select coalesce(jsonb_agg(jsonb_build_object(
        'norm', g.norm, 'people', g.people,
        'text', coalesce((select mode() within group (order by s.text) from submissions s where s.task_id = p_task and s.active and s.norm = g.norm), g.norm),
        'accepted', exists (select 1 from entries e where e.task_id = p_task and e.norm = g.norm and e.active),
        'mine', exists (select 1 from supports s where s.task_id = p_task and s.user_id = u and s.norm = g.norm),
        'confirmed', (select count(*) from confirmations c where c.task_id = p_task and c.norm = g.norm),
        'confirmedByMe', exists (select 1 from confirmations c where c.task_id = p_task and c.norm = g.norm and c.reviewer = u),
        'needsRecording', needs_recording(p_task, g.norm),
        'recordings', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'path', r.path, 'mine', r.speaker = u,
              'myVerdict', (select ok from voice_reviews v where v.recording_id = r.id and v.reviewer = u)) order by r.id), '[]')
            from recordings r where r.task_id = p_task and r.norm = g.norm and r.active)) order by g.people desc, g.norm), '[]')
      from agreed(p_task) g where open and t.state in ('cross_checking', 'accepted')));
end $$;

create function my_tasks() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(task_card(q.id) || jsonb_build_object('need', q.need, 'text', q.text)
      order by (q.need in ('compare', 'check', 'record')) desc, q.state_since desc), '[]')
  from (select t.id, t.state_since, s.text, task_need(t.id, s.author) as need
        from submissions s join tasks t on t.id = s.task_id
        where s.author = current_person() and s.active
        order by (t.state = 'accepted'), t.state_since desc limit 100) q
$$;

create function report_entry(p_entry bigint, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); e entries;
begin
  p_reason := clean(p_reason, 1000);
  if p_reason is null then raise exception 'Please say what is wrong.'; end if;
  select * into e from entries where id = p_entry and active;
  if e.id is null then raise exception 'That entry was not found.'; end if;
  perform 1 from tasks where id = e.task_id for update;
  if (select count(*) from reports where reporter = u and created_at > now() - interval '1 day') >= 10 then
    raise exception 'You have reached today''s limit of 10 reports.';
  end if;
  insert into reports (entry_id, reporter, reason) values (p_entry, u, p_reason) on conflict do nothing;
  perform reopen_if_reported(p_entry);
end $$;

-- Two reports send an entry back to the start. Its old version stays on record.
create function reopen_if_reported(p_entry bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if (select count(*) from reports where entry_id = p_entry) >= 2 then perform reopen_entry(p_entry); end if;
end $$;

create function reopen_entry(p_entry bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare e entries;
begin
  select * into e from entries where id = p_entry and active;
  if e.id is null then return; end if;
  update entries set active = false where id = p_entry;
  delete from supports where task_id = e.task_id;
  delete from confirmations where task_id = e.task_id;
  delete from final_queue where task_id = e.task_id;
  delete from assignments where task_id = e.task_id;
  delete from submissions where task_id = e.task_id;
  update recordings set active = false where task_id = e.task_id;
  update tasks set needed = 3, round = 0, rounds_used = 0 where id = e.task_id;
  perform set_state(e.task_id, 'answering');
end $$;

-- A language lead can give advice on a stuck word and invite two more people.
create function unstick(p_task bigint, p_advice text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); t tasks;
begin
  if not exists (select 1 from profiles p join profile_languages l on l.user_id = p.id join tasks k on k.lang = l.lang
                 where p.id = u and p.is_lead and k.id = p_task) then
    raise exception 'Only a language lead can do this.';
  end if;
  t := lock_task(p_task, 'stuck');
  p_advice := clean(p_advice, 1000);
  if p_advice is null then raise exception 'Please add your advice.'; end if;
  update submissions set note = concat_ws(' | ', note, 'Lead: ' || p_advice) where task_id = p_task and active;
  update tasks set needed = needed + 2, rounds_used = 0 where id = p_task;
  perform set_state(p_task, 'answering');
end $$;

create function progress() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_agg(jsonb_build_object('lang', l.code, 'name', l.name,
    'total', (select count(*) from tasks where lang = l.code),
    'accepted', (select count(distinct e.task_id) from entries e join tasks t on t.id = e.task_id where t.lang = l.code and e.active),
    'inProgress', (select count(*) from tasks t where t.lang = l.code and t.state <> 'accepted'
                   and exists (select 1 from submissions s where s.task_id = t.id and s.active)),
    'people', (select count(distinct s.author) from submissions s join tasks t on t.id = s.task_id where t.lang = l.code))
    order by l.name desc) from languages l
$$;

create function leaderboard(p_lang text default null, p_days int default null) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('nickname', nickname, 'points', pts, 'words', words, 'me', id = auth.uid())
    order by pts desc, nickname), '[]')
  from (select p.id, p.nickname, sum(x.amount) as pts, count(distinct x.entry_id) as words
        from points x join profiles p on p.id = x.user_id join entries e on e.id = x.entry_id join tasks t on t.id = e.task_id
        where p.show_on_board and p.kind = 'person' and not p.blocked and (p_lang is null or t.lang = p_lang)
          and (p_days is null or x.earned_at > now() - make_interval(days => p_days))
        group by p.id, p.nickname order by pts desc, p.nickname limit 50) q
$$;

create function accepted_entries(p_lang text, p_query text default '', p_limit int default 50) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (
    select e.id, c.id as concept, c.headword as en, c.pos, c.gloss, t.lang, e.text, e.dialect,
           e.noun_class as "nounClass", e.approvals, e.version
    from entries e join tasks t on t.id = e.task_id join concepts c on c.id = t.concept_id
    where e.active and t.lang = p_lang
      and (strpos(lower(c.headword), lower(trim(p_query))) > 0 or strpos(e.norm, norm_text(p_query)) > 0)
    order by c.headword, e.id limit least(greatest(p_limit, 1), 200)) q
$$;

-- Used by the storage rules: participants may hear recordings once answers are open.
create function may_hear(p_path text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from recordings r join tasks t on t.id = r.task_id
    where r.path = p_path and (r.speaker = auth.uid()
      or (r.active and t.state <> 'answering' and is_participant(t.id, auth.uid()))))
    or exists (select 1 from reviews v join recordings r on r.id = v.recording_id
      where r.path = p_path and v.user_id = auth.uid() and v.verdict is null)
$$;

-- ------------------------------------------------------------- permissions

do $$ declare r record; begin
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table %I enable row level security', r.tablename);
    execute format('revoke all on %I from anon, authenticated', r.tablename);
  end loop;
end $$;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function me(), join_project(text, text[], boolean, boolean), next_task(text), skip_task(bigint),
  submit_answer(bigint, text, text, text, text, text), respond(bigint, text, text[], text),
  add_recording(bigint, text, text, int, boolean), cross_check(bigint, text, boolean, jsonb, text),
  get_task(bigint), my_tasks(), report_entry(bigint, text), unstick(bigint, text), may_hear(text) to authenticated;
grant execute on function progress(), leaderboard(text, int), accepted_entries(text, text, int) to anon, authenticated;
