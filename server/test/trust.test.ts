import { beforeEach, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, one, people, Person } from './helpers'

let db: PGlite, a: Person, b: Person, c: Person, d: Person
const next = (p: Person) => p.call('next_task', { p_lang: 'sn' })
const entries = () => one(db, 'select count(*)::int from entries where active')
const trust = (p: Person) => db.query(`insert into trusted_people values ($1, 'sn')`, [p.id])

describe('a word agreed only by untrusted people', () => {
  beforeEach(async () => {
    db = await freshDb()
    ;[a, b, c, d] = await people(db, 4, false)
    for (const p of [a, b, c]) await p.answer('mari')
    await a.record(1, 'mari')
    for (const p of [a, b, c]) await p.approve(1, 'mari')
  })

  test('waits for a trusted person, who can accept it', async () => {
    expect(await entries()).toBe(0)
    expect(await a.call('get_task', { p_task: 1 })).toMatchObject({ need: 'wait', awaitingTrusted: true })
    expect(await next(d)).toBeNull() // not trusted, so not offered
    await trust(d)
    const r = await next(d)
    expect(r).toMatchObject({ kind: 'review', text: 'mari', headword: 'word1' })
    expect(await d.as('select may_hear($1) as ok', [r.path])).toEqual([{ ok: true }])
    await d.call('answer_review', { p_review: r.id, p_ok: true })
    expect(await one(db, 'select approvals from entries')).toBe(4)
    expect(await one(db, 'select state from tasks')).toBe('accepted')
    expect(await one(db, `select amount from points where user_id = '${d.id}'`)).toBe(3)
    expect(await d.as('select may_hear($1) as ok', [r.path])).toEqual([{ ok: false }])
  })

  test('goes back for discussion when the trusted person finds a problem', async () => {
    await trust(d)
    const r = await next(d)
    await expect(d.call('answer_review', { p_review: r.id, p_ok: false })).rejects.toThrow('what is wrong')
    await d.call('answer_review', { p_review: r.id, p_ok: false, p_reason: 'Not a real word' })
    const t = await a.call('get_task', { p_task: 1 })
    expect(t).toMatchObject({ state: 'comparing', need: 'compare', awaitingTrusted: false })
    expect(t.comments).toMatchObject([{ who: null, body: 'Not a real word' }])
  })

  test('needs a new recording when only the voice is wrong', async () => {
    await trust(d)
    await d.call('answer_review', { p_review: (await next(d)).id, p_ok: true, p_voice_ok: false })
    expect((await b.call('get_task', { p_task: 1 })).need).toBe('record')
    await b.record(1, 'mari')
    await a.approve(1, 'mari'); await c.approve(1, 'mari')
    expect(await entries()).toBe(0)
    await d.call('answer_review', { p_review: (await next(d)).id, p_ok: true })
    expect(await entries()).toBe(1)
  })

  test('cannot be approved with a review that belongs to someone else, or twice', async () => {
    await trust(d)
    const r = await next(d)
    await expect(a.call('answer_review', { p_review: r.id, p_ok: true })).rejects.toThrow('moved on')
    await db.exec('delete from trusted_people')
    await expect(d.call('answer_review', { p_review: r.id, p_ok: true })).rejects.toThrow('moved on')
    expect(await entries()).toBe(0)
  })
})

describe('spot checks', () => {
  beforeEach(async () => {
    db = await freshDb(0)
    ;[a, b, c] = await people(db, 3, false)
    await db.exec(`
      insert into concepts select 'k' || i, 'known' || i, 'noun', 'meaning', 'topic' || i % 5, i from generate_series(1, 40) i;
      insert into tasks (concept_id, lang, state) select id, 'sn', 'accepted' from concepts;
      insert into entries (task_id, text, norm, approvals, version)
        select t.id, 'right-' || t.concept_id, 'right ' || t.concept_id, 3, 1 from tasks t;
      insert into concepts select 'p' || i, 'past' || i, 'noun', 'meaning', 'x', i from generate_series(1, 30) i;
      insert into tasks (concept_id, lang) select id, 'nd' from concepts where id like 'p%';
      update tasks set lang = 'sn', state = 'stuck' where lang = 'nd';`)
  })
  // Stands in for having answered enough words since the last check.
  const spot = async (p: Person) => {
    await db.query('update submissions set created_at = now() + interval \'1 minute\' where author = $1', [p.id])
    await db.query(`insert into submissions (task_id, author, text, norm, first_norm, active, created_at)
      select id, $1, 'x', 'x', 'x', false, now() + interval '1 minute' from tasks where state = 'stuck' on conflict do nothing`, [p.id])
    return next(p)
  }
  const isWrong = (r: any) => r.text !== `right-${r.headword.replace('known', 'k')}`

  test('approving several wrong translations pauses the account until a lead resumes it', async () => {
    let wrong = 0
    for (let i = 0; i < 35 && wrong < 3; i++) {
      const r = await spot(a)
      expect(Object.keys(r).sort()).toEqual(['gloss', 'headword', 'id', 'kind', 'lang', 'path', 'pos', 'text', 'topic'])
      if (isWrong(r)) wrong++
      await a.call('answer_review', { p_review: r.id, p_ok: true })
    }
    expect(wrong).toBe(3)
    await expect(next(a)).rejects.toThrow('paused')
    expect((await a.call('me')).held).toContain('known to be wrong')

    await db.query('update profiles set is_lead = true where id = $1', [b.id])
    const seen = await b.call('lead_overview', { p_lang: 'sn' })
    expect(seen.people[0]).toMatchObject({ nickname: 'person1', missed: 3 })
    await b.call('lead_action', { p_lang: 'sn', p_nickname: 'person1', p_action: 'resume' })
    expect((await a.call('me')).held).toBeNull()
  })

  test('careful people pass, and the same check returns until answered', async () => {
    for (let i = 0; i < 12; i++) {
      const r = await spot(a)
      expect((await next(a)).id).toBe(r.id)
      await a.call('answer_review', { p_review: r.id, p_ok: !isWrong(r), p_reason: isWrong(r) ? 'Wrong word' : null })
    }
    expect((await a.call('me')).held).toBeNull()
    expect(await one(db, 'select count(*)::int from reports')).toBe(0)
  })

  test('two people doubting a real entry sends it back', async () => {
    await db.exec(`insert into reviews (user_id, lang, concept_id, entry_id, norm, text, expected)
      select p.id, 'sn', 'k1', 1, 'x', 'x', true from profiles p where nickname in ('person1', 'person2')`)
    await a.call('answer_review', { p_review: 1, p_ok: false, p_reason: 'Old spelling' })
    expect(await entries()).toBe(40)
    await b.call('answer_review', { p_review: 2, p_ok: false, p_reason: 'Old spelling' })
    expect(await entries()).toBe(39)
  })
})

describe('accounts', () => {
  beforeEach(async () => { db = await freshDb(30) })

  test('one inbox gets one account', async () => {
    const join = async (email: string, nick: string) => {
      const { rows } = await db.query<{ id: string }>('insert into auth.users (email) values ($1) returning id', [email])
      return new Person(db, rows[0].id).call('join_project', { p_nickname: nick, p_langs: ['sn'], p_terms: true })
    }
    await join('some.one@gmail.com', 'first')
    await expect(join('SomeOne+2@googlemail.com', 'second')).rejects.toThrow('already has an account')
    await join('some.one@example.org', 'third')
    await expect(join('some.one+x@example.org', 'fourth')).rejects.toThrow('already has an account')
    await join('someone@example.org', 'fifth')
    await expect(join('new@example.org', 'first')).rejects.toThrow('nickname is taken')
    expect(await one(db, `select string_agg(email_key, '') from profiles`)).not.toContain('@')
  })

  test('pausing someone frees their open words and removes their approvals', async () => {
    ;[a, b, c, d] = await people(db, 4)
    await db.exec(`delete from tasks where id > 1`)
    for (const p of [a, b, c]) await p.answer('mari')
    await a.record(1, 'mari')
    await b.approve(1, 'mari')
    await db.query('update profiles set is_lead = true where id = $1', [a.id])
    await expect(b.call('lead_action', { p_lang: 'sn', p_nickname: 'person3', p_action: 'pause', p_reason: 'x' })).rejects.toThrow('language lead')
    await a.call('lead_action', { p_lang: 'sn', p_nickname: 'person2', p_action: 'pause', p_reason: 'Copied answers' })
    expect(await one(db, 'select state from tasks')).toBe('answering')
    expect(await one(db, 'select count(*)::int from confirmations')).toBe(0)
    await expect(next(b)).rejects.toThrow('Copied answers')
    await d.answer('mari')
    await a.record(1, 'mari')
    for (const p of [a, c, d]) await p.approve(1, 'mari')
    expect(await entries()).toBe(1)
    expect(await one(db, 'select count(*)::int from lead_log')).toBe(1)
  })

  test('people who share far too many words are kept apart, but small groups are not', async () => {
    const all = await people(db, 12)
    ;[a, b, c] = all
    const answered = (task: number, p: Person) => db.query(
      `insert into submissions (task_id, author, text, norm, first_norm) values ($1, $2, 'x', 'x', 'x')`, [task, p.id])
    for (let i = 1; i <= 25; i++) { await answered(i, a); await answered(i, b) }
    // Only two people so far: sharing everything is normal.
    expect(await one(db, `select cardinality(overshared('${a.id}', 'sn'))`)).toBe(0)
    for (const p of all.slice(2)) await answered(26, p)
    expect(await one(db, `select overshared('${a.id}', 'sn')::text`)).toBe(`{${b.id}}`)
    await db.exec('delete from tasks where id > 27; update tasks set state = \'stuck\' where id = 26')
    await answered(27, b)
    expect(await next(a)).toBeNull()
    expect((await next(c)).id).toBeLessThanOrEqual(27)
    await db.query('update profiles set is_lead = true where id = $1', [c.id])
    expect((await c.call('lead_overview', { p_lang: 'sn' })).pairs).toMatchObject([{ shared: 25, same: 100 }])
  })

  test('trust is earned with time, accepted words and passed spot checks', async () => {
    ;[a] = await people(db, 1, false)
    const trusted = () => one(db, `select is_trusted('${a.id}', 'sn')`)
    await db.exec(`insert into concepts select 'e' || i, 'e', 'noun', 'm', 't', i from generate_series(1, 50) i;
      insert into tasks (concept_id, lang, state) select id, 'sn', 'accepted' from concepts where id like 'e%';
      insert into entries (task_id, text, norm, approvals, version) select id, 'x', 'x', 3, 1 from tasks where concept_id like 'e%';
      insert into points select '${a.id}', id, 'translation', 10 from entries`)
    expect(await trusted()).toBe(false)
    await db.exec(`update profiles set created_at = now() - interval '15 days'`)
    expect(await trusted()).toBe(false)
    await db.exec(`insert into reviews (user_id, lang, concept_id, norm, text, expected, verdict)
      select '${a.id}', 'sn', 'w1', 'x', 'x', false, i = 1 from generate_series(1, 5) i`)
    expect(await trusted()).toBe(true) // four of five wrong ones caught
    await db.exec(`update profiles set held_reason = 'x'`)
    expect(await trusted()).toBe(false)
  })
})
