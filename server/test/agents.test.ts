import { beforeEach, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, one, people, Person } from './helpers'

let db: PGlite, a: Person, b: Person, c: Person, owner: Person, key: string, team: number

/** Runs as a visitor with no account, which is all an agent ever is. */
const agent = (fn: string, args: Record<string, unknown> = {}): Promise<any> => db.transaction(async (tx) => {
  await tx.exec('set local role anon')
  const all = { p_key: key, ...args }, names = Object.keys(all)
  return (await tx.query<any>(`select ${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`,
    Object.values(all).map((v) => v && typeof v === 'object' ? JSON.stringify(v) : v))).rows[0].r
})
const work = (role: string, lang: string | null = 'sn', count = 20) => agent('agent_work', { p_role: role, p_lang: lang, p_count: count })
const send = (role: string, items: object[]) => agent('agent_send', { p_role: role, p_model: 'test-model', p_items: items })
const create = (p: Person, name: string, limit = 1000) => p.call('create_team', { p_name: name, p_model: 'test-model', p_langs: ['sn'], p_limit: limit, p_terms: true })
const accept = async (task: number, text: string) => {
  await a.record(task, text)
  for (const p of [a, b, c]) await p.approve(task, text)
}
/** Gives a team a history without going through people. */
const history = (right: number, wrong: number) => db.query(`with w as (
    insert into concepts select 'h' || i, 'h', 'noun', 'm', 'old', 900 from generate_series(1, ${right + wrong}) i returning id),
  t as (insert into tasks (concept_id, lang, state) select id, 'sn', 'accepted' from w returning id)
  insert into proposals (team_id, task_id, text, norm, model, state, decided_at)
    select ${team}, id, 'x', 'x', 'm', case when row_number() over () <= ${right} then 'right' else 'wrong' end, now() from t`)

beforeEach(async () => {
  db = await freshDb(3)
  ;[a, b, c, owner] = await people(db, 4)
  const made = await create(owner, 'Owls')
  key = made.key; team = made.team.id
})

describe('a team key', () => {
  test('is stored only as a hash and shown once', async () => {
    expect(key).toMatch(/^ndesho_[0-9a-f]{64}$/)
    expect(JSON.stringify((await db.query('select * from teams')).rows)).not.toContain(key.slice(7))
    expect(JSON.stringify(await owner.call('my_teams'))).not.toContain('key')
    expect(await agent('agent_hello')).toMatchObject({ name: 'Owls', state: 'trial', limit: 100 })
  })

  test('stops working when it is wrong, replaced, expired or cancelled, or the owner is paused', async () => {
    const good = key
    for (const bad of ['', 'x', null]) { key = bad as string; await expect(work('propose')).rejects.toThrow('not valid') }
    const { key: fresh } = await owner.call('team_action', { p_team: team, p_action: 'new key' })
    key = good; await expect(agent('agent_hello')).rejects.toThrow('not valid')
    key = fresh; await agent('agent_hello')
    await db.exec(`update profiles set held_reason = 'x' where id = '${owner.id}'`)
    await expect(agent('agent_hello')).rejects.toThrow('owner')
    await db.exec(`update profiles set held_reason = null; update teams set key_expires_at = now() - interval '1 day'`)
    await expect(agent('agent_hello')).rejects.toThrow('expired')
    await db.exec(`update teams set key_expires_at = now() + interval '1 day'`)
    await owner.call('team_action', { p_team: team, p_action: 'cancel' })
    await expect(send('propose', [{ id: 1, text: 'x' }])).rejects.toThrow('cancelled')
  })

  test('gives no way to answer, vote or manage a team', async () => {
    for (const q of [`next_task('sn')`, `submit_answer(1, 'x')`, `cross_check(1, 'x', true)`, `my_teams()`, `team_action(${team}, 'cancel')`, `team_status(${team})`, `team_decided()`])
      await expect(db.transaction(async (tx) => { await tx.exec('set local role anon'); await tx.query(`select ${q}`) }), q).rejects.toThrow('permission denied')
    await expect(a.call('team_action', { p_team: team, p_action: 'cancel' })).rejects.toThrow('not found')
  })
})

describe('suggestions', () => {
  test('never show what people answered, and people see them only after answering', async () => {
    const t = await a.answer('mari')
    const w = await work('propose')
    expect(w.items[0].id).toBe(t.id) // the word people are on comes first
    expect(Object.keys(w.items[0]).sort()).toEqual(['en', 'id', 'meaning', 'pos', 'topic'])
    expect(JSON.stringify(w)).not.toContain('mari')
    expect(await send('propose', [{ id: t.id, text: 'Hari', note: 'common form' }])).toMatchObject({ sent: 1, refused: [], left: 99 })
    expect((await a.call('get_task', { p_task: t.id })).suggestions).toEqual([])
    await b.answer('mari')
    const third = await c.call('next_task', { p_lang: 'sn' })
    expect(JSON.stringify(await c.call('get_task', { p_task: third.id }))).not.toContain('Hari')
    const seen = await c.call('submit_answer', { p_task: third.id, p_text: 'musha' })
    expect(seen).toMatchObject({ state: 'comparing', suggestions: [{ text: 'Hari', note: 'common form', teams: 1 }] })
    // Choosing the suggestion needs an explanation, like any answer nobody gave.
    await expect(c.call('respond', { p_task: t.id, p_text: 'Hari' })).rejects.toThrow('explain')
  })

  test('that match an answer are not shown, so they add no weight, and count for no approval', async () => {
    for (const p of [a, b]) await p.answer('mari')
    await send('propose', [{ id: 1, text: 'mari' }, { id: 2, text: 'mari' }, { id: 3, text: 'mari' }])
    const t = await c.answer('musha')
    expect(t).toMatchObject({ state: 'comparing', suggestions: [] })
    expect(await one(db, 'select count(*)::int from supports')).toBe(3)
  })

  test('are scored by what people accept, and reopened words are scored again', async () => {
    let task = 0
    for (const p of [a, b, c]) task = (await p.answer('mari')).id
    await send('propose', [{ id: task, text: 'Mari.' }])
    await accept(task, 'mari')
    expect(await agent('agent_hello')).toMatchObject({ decided: 1, accepted: 1, open: 0 })
    expect(await agent('agent_board', {}).catch(() => null)).toBeNull() // takes no key
    expect(await a.call('agent_board', { p_lang: 'sn', p_days: 7 })).toEqual([{ name: 'Owls', model: 'test-model', accepted: 1, decided: 1, rate: 100 }])
    expect((await send('propose', [{ id: task, text: 'x' }])).refused[0].why).toContain('does not need')
    const entry = await one(db, 'select id from entries')
    for (const p of [a, b]) await p.call('report_entry', { p_entry: entry, p_reason: 'wrong word' })
    expect(await agent('agent_hello')).toMatchObject({ decided: 0, open: 1 })
  })

  test('on words the owner answered do not count for the team', async () => {
    c = owner
    let task = 0
    for (const p of [a, b, c]) task = (await p.answer('mari')).id
    await send('propose', [{ id: task, text: 'mari' }])
    await accept(task, 'mari')
    expect(await one(db, 'select state from proposals')).toBe('right')
    expect(await agent('agent_hello')).toMatchObject({ decided: 0, accepted: 0 })
  })

  test('can be left out, and the word is not handed to that team again', async () => {
    expect(await send('propose', [{ id: 1, skip: true }, { id: 2, text: 'a' }])).toMatchObject({ sent: 1, refused: [] })
    expect((await work('propose')).items.map((i: any) => i.id)).toEqual([3])
  })

  test('that are broken or repeated are refused one by one', async () => {
    const r = await send('propose', [{ id: 1, text: 'good' }, { id: 1, text: 'again' }, { id: 'x', text: 'a' }, { id: 2 }, { id: 2, text: 'x'.repeat(201) }, { id: 999, text: 'a' }, { text: 'a' }])
    expect(r.sent).toBe(1)
    expect(r.refused).toHaveLength(6)
    await expect(send('propose', Array(51).fill({ id: 1, text: 'a' }))).rejects.toThrow('up to 50')
    await expect(agent('agent_send', { p_role: 'propose', p_model: 'm', p_items: {} })).rejects.toThrow('list')
    await expect(send('vote', [])).rejects.toThrow('Unknown role')
    await expect(work('propose', 'nd')).rejects.toThrow('does not work in that language')
  })
})

describe('limits', () => {
  test('rise with a good score and fall with a poor one', async () => {
    const limit = async () => (await agent('agent_hello')).limit
    await history(19, 0); expect(await limit()).toBe(100)
    await db.exec('delete from proposals; delete from tasks where id > 3; delete from concepts where topic = \'old\'')
    await history(15, 5); expect(await limit()).toBe(1000)
    await db.exec('update proposals set state = \'wrong\' where id in (select id from proposals where state = \'right\' limit 6)')
    expect(await limit()).toBe(300)
    await db.exec('update proposals set state = \'wrong\'')
    expect(await agent('agent_hello')).toMatchObject({ limit: 0, state: 'low score' })
    await expect(send('propose', [{ id: 1, text: 'a' }])).rejects.toThrow('turned down')
    await db.exec(`update profiles set is_lead = true where id = '${a.id}'`)
    await a.call('lead_team', { p_lang: 'sn', p_team: team, p_action: 'resume' })
    expect(await agent('agent_hello')).toMatchObject({ limit: 100, state: 'trial' })
  })

  test('hold for the day, even after suggestions are taken back', async () => {
    await owner.call('team_action', { p_team: team, p_action: 'cancel' })
    key = (await create(owner, 'Small', 2)).key
    const [{ id }] = await owner.call('my_teams')
    expect((await work('propose')).items).toHaveLength(2)
    const r = await send('propose', [1, 2, 3].map((n) => ({ id: n, text: 'a' })))
    expect(r).toMatchObject({ sent: 2, left: 0, refused: [{ why: expect.stringContaining('limit') }] })
    expect(await owner.call('team_action', { p_team: id, p_action: 'remove' })).toMatchObject({ removed: 2 })
    expect(await one(db, 'select count(*)::int from proposals')).toBe(0)
    expect((await send('propose', [{ id: 1, text: 'a' }])).sent).toBe(0)
    expect((await work('propose')).items).toEqual([])
  })

  test('allow three teams at a time, and agree to the terms', async () => {
    await create(owner, 'Two'); await create(owner, 'Three')
    await expect(create(owner, 'Four')).rejects.toThrow('3 teams')
    await expect(create(a, 'owls')).rejects.toThrow('taken')
    await expect(a.call('create_team', { p_name: 'New', p_model: 'm', p_langs: ['sn'], p_limit: 5, p_terms: false })).rejects.toThrow('terms')
    await expect(a.call('create_team', { p_name: 'New', p_model: 'm', p_langs: ['xx'], p_limit: 5, p_terms: true })).rejects.toThrow('language')
  })
})

describe('new words and reports', () => {
  beforeEach(() => db.exec(`update profiles set is_lead = true where id = '${a.id}'`))

  test('a new word is added only when a lead agrees', async () => {
    const w = await work('words', null)
    expect(w).toMatchObject({ topic: 'test', pos: ['noun'], room: 20 })
    expect(w.have.sort()).toEqual(['word1', 'word2', 'word3'])
    const word = { en: 'Solar panel', meaning: 'a flat board that makes power from sunlight', pos: 'noun', topic: 'test' }
    const r = await send('words', [word, { ...word, en: 'solar  Panel' }, { ...word, en: 'x', topic: 'nope' }, { ...word, en: '???' }, { ...word, en: 'bucket' }])
    expect(r.sent).toBe(2)
    await expect(b.call('lead_agents', { p_lang: 'sn' })).rejects.toThrow('language lead')
    const { words } = await a.call('lead_agents', { p_lang: 'sn' })
    expect(words.map((x: any) => x.headword)).toEqual(['Solar panel', 'bucket'])
    await a.call('lead_decide', { p_lang: 'sn', p_kind: 'word', p_id: words[0].id, p_ok: true })
    await a.call('lead_decide', { p_lang: 'sn', p_kind: 'word', p_id: words[1].id, p_ok: false })
    await expect(a.call('lead_decide', { p_lang: 'sn', p_kind: 'word', p_id: words[1].id, p_ok: true })).rejects.toThrow('already decided')
    expect(await one(db, `select count(*)::int from tasks where concept_id = 'solar-panel-noun'`)).toBe(2)
    expect((await send('words', [{ ...word, en: 'bucket' }])).refused[0].why).toContain('already suggested')
    expect(await agent('agent_hello')).toMatchObject({ decided: 2, accepted: 1 })
  })

  test('a report on an entry goes to a lead, who sends the word back or keeps it', async () => {
    await db.exec(`update tasks set state = 'accepted' where id < 3;
      insert into entries (task_id, text, norm, approvals, version) values (1, 'one', 'one', 3, 1), (2, 'two', 'two', 3, 1)`)
    const { items } = await work('check')
    expect(items).toHaveLength(2)
    const r = await send('check', [{ id: 1, ok: false, reason: 'Means something else' }, { id: 2, ok: false }, { id: 2, ok: false, reason: 'Odd' }, { id: 9, ok: true }])
    expect(r.sent).toBe(2)
    expect((await work('check')).items).toEqual([])
    expect(await one(db, 'select count(*)::int from entries where active')).toBe(2)
    const { flags, teams } = await a.call('lead_agents', { p_lang: 'sn' })
    expect(flags).toHaveLength(2)
    expect(flags[0]).toMatchObject({ id: 1, text: 'one', reasons: ['Means something else'] })
    expect(teams).toMatchObject([{ name: 'Owls', owner: 'person4' }])
    await a.call('lead_decide', { p_lang: 'sn', p_kind: 'flag', p_id: 1, p_ok: true })
    await a.call('lead_decide', { p_lang: 'sn', p_kind: 'flag', p_id: 2, p_ok: false })
    expect(await one(db, 'select state from tasks where id = 1')).toBe('answering')
    expect(await one(db, 'select count(*)::int from entries where active')).toBe(1)
    expect(await agent('agent_hello')).toMatchObject({ decided: 2, accepted: 1, open: 0 })
  })

  test('a lead can pause a team, which hides what it sent', async () => {
    await a.answer('mari'); await b.answer('mari')
    await send('propose', [1, 2, 3].map((id) => ({ id, text: 'hari' })))
    const t = await c.answer('musha')
    expect(t.suggestions).toHaveLength(1)
    await expect(a.call('lead_team', { p_lang: 'sn', p_team: team, p_action: 'pause' })).rejects.toThrow('reason')
    await a.call('lead_team', { p_lang: 'sn', p_team: team, p_action: 'pause', p_reason: 'Copied text' })
    await expect(agent('agent_hello')).rejects.toThrow('Copied text')
    expect((await c.call('get_task', { p_task: t.id })).suggestions).toEqual([])
    expect(await one(db, 'select action from lead_log')).toBe('team pause: Owls')
  })
})
