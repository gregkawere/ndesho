-- Everything a public release contains. Read in pages, in a fixed order.
create function release_entries(p_after bigint default 0, p_limit int default 1000) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(q) order by q.entry), '[]') from (
    select e.id as entry, c.id, c.headword as en, c.pos, c.gloss as meaning, c.topic, t.lang, e.text,
           e.dialect, e.noun_class, e.pronunciation, e.approvals, e.version, e.pack,
           to_char(e.accepted_at at time zone 'UTC', 'YYYY-MM-DD') as accepted
    from entries e join tasks t on t.id = e.task_id join concepts c on c.id = t.concept_id
    where e.active and e.id > p_after
    order by e.id limit least(greatest(p_limit, 1), 1000)) q
$$;
revoke execute on function release_entries(bigint, int) from public, anon, authenticated;
grant execute on function release_entries(bigint, int) to anon, authenticated;
