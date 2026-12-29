-- Protection against fake accounts and careless approval.
--
-- 1. Every entry needs at least one trusted approver. If the three people who
--    agreed are all new, a trusted person who did not take part checks it too.
-- 2. Everyone sometimes gets a spot check: an accepted word, or a word paired
--    with a translation that is known to be wrong. They look the same.
--    Approving too many wrong ones pauses the account.
-- 3. Two people who share far more words than chance would give stop being
--    given the same words.
-- Tables for these rules are in 001_core.sql.

-- Leads are trusted. A lead can trust someone they know. Others earn it.
create function is_trusted(p_user uuid, p_lang text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from profiles p join profile_languages l on l.user_id = p.id and l.lang = p_lang
    where p.id = p_user and p.kind = 'person' and not p.blocked and p.held_reason is null and (
      p.is_lead
      or exists (select 1 from trusted_people t where t.user_id = p.id and t.lang = p_lang)
      or (p.created_at < now() - interval '14 days'
        and (select count(distinct x.entry_id) from points x join entries e on e.id = x.entry_id and e.active
             join tasks k on k.id = e.task_id and k.lang = p_lang where x.user_id = p.id) >= 50
        and (select count(*) >= 5 and avg((verdict = expected)::int) >= 0.8 from reviews r
             where r.user_id = p.id and r.lang = p_lang and r.expected = false and r.verdict is not null))))
$$;

-- Takes someone off a word that is still open, so another person can step in.
create function vacate(p_task bigint, p_user uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update submissions set active = false where task_id = p_task and author = p_user;
  delete from supports where task_id = p_task and user_id = p_user;
  delete from confirmations where task_id = p_task and reviewer = p_user;
  delete from assignments where task_id = p_task and user_id = p_user;
  delete from final_queue where task_id = p_task;
  perform set_state(p_task, 'answering') from tasks where id = p_task and state in ('comparing', 'cross_checking');
end $$;

create function hold_person(p_user uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare t bigint;
begin
  update profiles set held_reason = p_reason where id = p_user and not is_lead;
  if not found then return; end if;
  for t in select k.id from tasks k join submissions s on s.task_id = k.id
           where s.author = p_user and s.active and k.state <> 'accepted' order by k.id for update of k loop
    perform vacate(t, p_user);
  end loop;
  delete from assignments where user_id = p_user;
  delete from reviews where user_id = p_user and verdict is null;
end $$;

-- People this person already shares too many words with this week. The limit is
-- three times what chance gives, so small groups are never blocked.
create function overshared(p_user uuid, p_lang text) returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  with recent as (
    select s.author, s.task_id from submissions s join tasks t on t.id = s.task_id
    where t.lang = p_lang and s.created_at > now() - interval '7 days'
  ), mine as (select task_id from recent where author = p_user),
  size as (select (select count(*) from mine) as words, (select count(distinct author) from recent) as people)
  select coalesce(array_agg(o.author), '{}') from (
    select r.author from recent r join mine m on m.task_id = r.task_id
    where r.author <> p_user group by r.author
    having count(*) > (select greatest(20, 6.0 * words / greatest(people - 1, 1)) from size)) o
$$;

create function review_card(p_review bigint) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  -- Must never say whether this is a spot check or what the right reply is.
  select jsonb_build_object('kind', 'review', 'id', r.id, 'lang', r.lang, 'headword', c.headword, 'pos', c.pos,
    'gloss', c.gloss, 'topic', c.topic, 'text', r.text, 'path', a.path)
  from reviews r join concepts c on c.id = r.concept_id left join recordings a on a.id = r.recording_id
  where r.id = p_review
$$;

create function next_review(p_user uuid, p_lang text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare rid bigint; q record; e record; wrong entries; since int; every int;
begin
  -- Drop final checks that were settled or changed while waiting.
  delete from reviews r where r.user_id = p_user and r.verdict is null and r.expected is null and not exists
    (select 1 from final_queue f where f.task_id = r.task_id and f.norm = r.norm and f.recording_id = r.recording_id);
  select id into rid from reviews where user_id = p_user and lang = p_lang and verdict is null order by id limit 1;
  if rid is not null then return review_card(rid); end if;

  if is_trusted(p_user, p_lang) then
    select f.*, t.concept_id into q from final_queue f join tasks t on t.id = f.task_id
      where t.lang = p_lang
        and not exists (select 1 from submissions s where s.task_id = f.task_id and s.author = p_user)
        and not exists (select 1 from reviews r where r.task_id = f.task_id and r.norm = f.norm and r.verdict is null
                        and r.created_at > now() - interval '1 day')
      order by f.added_at limit 1 for update of f skip locked;
    if q.task_id is not null then
      insert into reviews (user_id, lang, task_id, concept_id, norm, text, recording_id)
        select p_user, p_lang, q.task_id, q.concept_id, q.norm,
          coalesce((select mode() within group (order by s.text) from submissions s where s.task_id = q.task_id and s.active and s.norm = q.norm), q.norm),
          q.recording_id returning id into rid;
      return review_card(rid);
    end if;
  end if;

  -- A spot check after every 8 to 16 answers, once there are words to draw on.
  if (select count(*) from entries x join tasks t on t.id = x.task_id where t.lang = p_lang and x.active) < 20 then return null; end if;
  select count(*) into since from submissions s join tasks t on t.id = s.task_id
    where s.author = p_user and t.lang = p_lang and s.created_at > coalesce(
      (select max(created_at) from reviews where user_id = p_user and lang = p_lang and expected is not null), '-infinity');
  every := 8 + floor(random() * 9);
  if since < every then return null; end if;

  select x.*, t.concept_id, c.pos, c.topic into e from entries x join tasks t on t.id = x.task_id join concepts c on c.id = t.concept_id
    where t.lang = p_lang and x.active
      and not exists (select 1 from submissions s where s.task_id = t.id and s.author = p_user)
      and not exists (select 1 from reviews r where r.user_id = p_user and r.concept_id = t.concept_id and r.lang = p_lang)
    order by random() limit 1;
  if e.id is null then return null; end if;
  if random() < 0.5 then
    select x.* into wrong from entries x join tasks t on t.id = x.task_id join concepts c on c.id = t.concept_id
      where t.lang = p_lang and x.active and c.pos = e.pos and c.topic <> e.topic
        and not exists (select 1 from entries z join tasks y on y.id = z.task_id
                        where y.concept_id = e.concept_id and y.lang = p_lang and z.norm = x.norm)
      order by random() limit 1;
  end if;
  insert into reviews (user_id, lang, concept_id, entry_id, norm, text, recording_id, expected)
    select p_user, p_lang, e.concept_id, case when wrong.id is null then e.id end,
      coalesce(wrong.norm, e.norm), coalesce(wrong.text, e.text),
      (select id from recordings where id = case when wrong.id is null then e.recording_id else wrong.recording_id end and may_publish),
      wrong.id is null
    returning id into rid;
  return review_card(rid);
end $$;

create function answer_review(p_review bigint, p_ok boolean, p_voice_ok boolean default true, p_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_person(); r reviews;
begin
  if p_ok is null then raise exception 'Say whether the translation is correct.'; end if;
  p_reason := clean(p_reason, 1000);
  if not p_ok and p_reason is null then raise exception 'Please say what is wrong.'; end if;
  select * into r from reviews where id = p_review and user_id = u and verdict is null for update;
  if r.id is null then raise exception 'This check has moved on. Take another word.' using errcode = 'P0002'; end if;

  if r.expected is not null then
    update reviews set verdict = p_ok, reason = p_reason, answered_at = now() where id = r.id;
    if r.expected and not p_ok then
      insert into reports (entry_id, reporter, reason) values (r.entry_id, u, p_reason) on conflict do nothing;
      perform reopen_if_reported(r.entry_id);
    elsif not r.expected and p_ok and (
        select count(*) filter (where verdict) from (
          select verdict from reviews where user_id = u and expected = false and verdict is not null
            and answered_at > coalesce((select resumed_at from profiles where id = u), '-infinity')
          order by answered_at desc limit 10) x) >= 3 then
      perform hold_person(u, 'Approved several translations that were known to be wrong');
    end if;
    return;
  end if;

  perform 1 from tasks where id = r.task_id for update;
  if not is_trusted(u, r.lang) or not exists (select 1 from final_queue
      where task_id = r.task_id and norm = r.norm and recording_id = r.recording_id) then
    delete from reviews where id = r.id;
    raise exception 'This check has moved on. Take another word.' using errcode = 'P0002';
  end if;
  update reviews set verdict = p_ok and p_voice_ok, reason = p_reason, answered_at = now() where id = r.id;
  if not p_ok then
    insert into comments (task_id, author, round, body) select id, u, round + 1, p_reason from tasks where id = r.task_id;
    perform advance_dispute(r.task_id);
  elsif not coalesce(p_voice_ok, false) then
    update recordings set active = false where id = r.recording_id;
    delete from final_queue where task_id = r.task_id and norm = r.norm;
    perform evaluate_checks(r.task_id); -- another approved recording may already exist
  else
    insert into confirmations values (r.task_id, r.norm, u) on conflict do nothing;
    delete from final_queue where task_id = r.task_id and norm = r.norm;
    perform accept_candidate(r.task_id, r.norm, r.recording_id);
    if not exists (select 1 from open_candidates(r.task_id)) then perform set_state(r.task_id, 'accepted'); end if;
  end if;
end $$;

-- ------------------------------------------------------------ language leads

create function current_lead(p_lang text) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u uuid := current_person();
begin
  if not exists (select 1 from profiles p join profile_languages l on l.user_id = p.id
                 where p.id = u and p.is_lead and l.lang = p_lang) then
    raise exception 'Only a language lead can do this.';
  end if;
  return u;
end $$;

create function lead_overview(p_lang text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform current_lead(p_lang);
  return jsonb_build_object(
    'waiting', (select count(*) from final_queue f join tasks t on t.id = f.task_id where t.lang = p_lang),
    'stuck', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'headword', c.headword, 'gloss', c.gloss,
        'answers', (select jsonb_agg(distinct s.text) from submissions s where s.task_id = t.id and s.active)) order by t.state_since), '[]')
      from tasks t join concepts c on c.id = t.concept_id where t.lang = p_lang and t.state = 'stuck'),
    'people', (select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (
      select p.nickname, to_char(p.created_at, 'YYYY-MM-DD') as joined, p.held_reason as held, p.is_lead as lead,
        exists (select 1 from trusted_people t where t.user_id = p.id and t.lang = p_lang) as given,
        is_trusted(p.id, p_lang) as trusted,
        (select count(*) from submissions s join tasks t on t.id = s.task_id where s.author = p.id and t.lang = p_lang) as words,
        (select count(*) from reviews r where r.user_id = p.id and r.lang = p_lang and r.expected = false and r.verdict) as missed,
        (select count(*) from reviews r where r.user_id = p.id and r.lang = p_lang and r.expected = false and r.verdict is not null) as spotted
      from profiles p join profile_languages l on l.user_id = p.id and l.lang = p_lang
      where p.kind = 'person' order by (p.held_reason is not null) desc, p.created_at desc limit 200) q),
    -- Pairs who meet far more often than chance, or nearly always type the same thing first.
    'pairs', (select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (
      with s as (select s.* from submissions s join tasks t on t.id = s.task_id
                 where t.lang = p_lang and s.created_at > now() - interval '30 days'),
      n as (select author, count(*) as words from s group by author),
      size as (select greatest(count(*) - 1, 1) as others from n)
      select pa.nickname as a, pb.nickname as b, count(*) as shared,
        round(100 * avg((x.first_norm = y.first_norm)::int))::int as same
      from s x join s y on y.task_id = x.task_id and y.author > x.author
        join profiles pa on pa.id = x.author join profiles pb on pb.id = y.author
        join n na on na.author = x.author join n nb on nb.author = y.author
      group by pa.nickname, pb.nickname, na.words, nb.words
      having count(*) >= 20 and (avg((x.first_norm = y.first_norm)::int) >= 0.95
        or count(*) > (select 6.0 * least(na.words, nb.words) / others from size))
      order by count(*) desc limit 20) q));
end $$;

create function lead_action(p_lang text, p_nickname text, p_action text, p_reason text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare u uuid := current_lead(p_lang); target profiles;
begin
  select p.* into target from profiles p join profile_languages l on l.user_id = p.id and l.lang = p_lang
    where lower(p.nickname) = lower(trim(p_nickname)) and p.kind = 'person';
  if target.id is null then raise exception 'Nobody with that nickname works in this language.'; end if;
  if target.id = u or target.is_lead then raise exception 'You cannot change yourself or another lead.'; end if;
  p_reason := clean(p_reason, 300);
  if p_action = 'pause' then
    if p_reason is null then raise exception 'Please give a reason.'; end if;
    delete from trusted_people where user_id = target.id;
    perform hold_person(target.id, p_reason);
  elsif p_action = 'resume' then
    update profiles set held_reason = null, resumed_at = now() where id = target.id;
  elsif p_action = 'trust' then
    if target.held_reason is not null then raise exception 'This account is paused.'; end if;
    insert into trusted_people values (target.id, p_lang, u) on conflict do nothing;
  elsif p_action = 'untrust' then
    delete from trusted_people where user_id = target.id and lang = p_lang;
  else raise exception 'Unknown action.';
  end if;
  insert into lead_log (lead, target, lang, action, reason) values (u, target.id, p_lang, p_action, p_reason);
end $$;

-- One inbox, one account: ignores +tags, and dots in Gmail addresses.
create function email_key(p_email text) returns text language sql immutable as $$
  select case when p_email is null then null else encode(sha256(convert_to(
    case when d in ('gmail.com', 'googlemail.com') then replace(l, '.', '') || '@gmail.com' else l || '@' || d end, 'UTF8')), 'hex') end
  from (select split_part(split_part(lower(trim(p_email)), '@', 1), '+', 1) as l, split_part(lower(trim(p_email)), '@', 2) as d) x
$$;

do $$ declare f text; begin
  foreach f in array array['is_trusted(uuid, text)', 'vacate(bigint, uuid)', 'hold_person(uuid, text)', 'overshared(uuid, text)',
    'review_card(bigint)', 'next_review(uuid, text)', 'answer_review(bigint, boolean, boolean, text)', 'current_lead(text)',
    'lead_overview(text)', 'lead_action(text, text, text, text)', 'email_key(text)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function answer_review(bigint, boolean, boolean, text), lead_overview(text),
  lead_action(text, text, text, text) to authenticated;
