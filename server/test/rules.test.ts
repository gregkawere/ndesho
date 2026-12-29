import { beforeEach, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, one, people, Person } from './helpers'

let db: PGlite, a: Person, b: Person, c: Person, d: Person, e: Person
beforeEach(async () => {
  db = await freshDb()
  ;[a, b, c, d, e] = await people(db, 5)
})
const state = () => one(db, 'select state from tasks where id = 1')
const entries = () => one(db, 'select count(*)::int from entries where active')

describe('agreement', () => {
  test('three matching answers, checked with voice, become an entry', async () => {
    await a.answer('Mari'); await b.answer(' mari. ')
    expect(await state()).toBe('answering')
    await c.answer('mari')
    expect(await state()).toBe('cross_checking')
    await a.record(1, 'mari')
    await a.approve(1, 'mari'); await b.approve(1, 'mari')
    expect(await entries()).toBe(0) // two approvals are never enough
    await c.approve(1, 'mari')
    expect(await state()).toBe('accepted')
    expect(await entries()).toBe(1)
    const { rows } = await db.query<any>(`select nickname, sum(amount)::int as n from points join profiles on id = user_id group by 1 order by 1`)
    expect(rows).toEqual([{ nickname: 'person1', n: 18 }, { nickname: 'person2', n: 13 }, { nickname: 'person3', n: 13 }])
  })

  test('the same person approving twice counts once', async () => {
    await a.answer('mari'); await b.answer('mari'); await c.answer('mari')
    await a.record(1, 'mari')
    await b.approve(1, 'mari'); await b.approve(1, 'mari'); await b.approve(1, 'mari')
    expect(await entries()).toBe(0)
    expect(await one(db, 'select count(*)::int from confirmations')).toBe(1)
  })

  test('nothing is accepted without a recording two others approve', async () => {
    await a.answer('mari'); await b.answer('mari'); await c.answer('mari')
    for (const p of [a, b, c]) await p.approve(1, 'mari')
    expect(await state()).toBe('cross_checking')
    expect((await a.call('get_task', { p_task: 1 })).need).toBe('record')
    const t = await a.record(1, 'mari')
    const rec = t.candidates[0].recordings[0].id
    await b.call('cross_check', { p_task: 1, p_text: 'mari', p_ok: true, p_voice: { [rec]: false } })
    await c.approve(1, 'mari')
    expect(await state()).toBe('cross_checking')
    expect((await a.call('get_task', { p_task: 1 })).need).toBe('record')
    await a.record(1, 'mari')
    await b.approve(1, 'mari'); await c.approve(1, 'mari')
    expect(await state()).toBe('accepted')
  })

  test('the apostrophe is part of the spelling', async () => {
    await a.answer("n'anga"); await b.answer('n’anga'); await c.answer('nanga')
    expect(await state()).toBe('comparing')
  })
})

describe('differences', () => {
  test('people can switch, and the switcher earns less', async () => {
    await a.answer('imba'); await b.answer('imba'); await c.answer('musha')
    await a.call('respond', { p_task: 1, p_text: 'imba' })
    await b.call('respond', { p_task: 1, p_text: 'imba' })
    await c.call('respond', { p_task: 1, p_text: 'imba' })
    expect(await state()).toBe('cross_checking')
    await a.record(1, 'imba')
    for (const p of [a, b, c]) await p.approve(1, 'imba')
    expect(await state()).toBe('accepted')
    expect(await one(db, `select amount from points where user_id = '${c.id}' and kind = 'translation'`)).toBe(5)
  })

  test('two correct answers are both kept, each with three approvals', async () => {
    await a.answer('imba'); await b.answer('imba'); await c.answer('musha')
    await a.call('respond', { p_task: 1, p_text: 'imba', p_also: ['musha'] })
    await b.call('respond', { p_task: 1, p_text: 'imba', p_also: ['musha'] })
    await c.call('respond', { p_task: 1, p_text: 'musha', p_also: ['imba'] })
    await a.record(1, 'imba'); await c.record(1, 'musha')
    for (const p of [a, b, c]) await p.approve(1, 'imba')
    expect(await entries()).toBe(1)
    expect(await state()).toBe('cross_checking')
    for (const p of [a, b, c]) await p.approve(1, 'musha')
    expect(await state()).toBe('accepted')
    const { rows } = await db.query<any>('select text, approvals from entries order by text')
    expect(rows).toEqual([{ text: 'imba', approvals: 3 }, { text: 'musha', approvals: 3 }])
  })

  test('standing alone needs a reason', async () => {
    await a.answer('imba'); await b.answer('imba'); await c.answer('musha')
    await expect(c.call('respond', { p_task: 1, p_text: 'musha' })).rejects.toThrow('explain why')
    await expect(a.call('respond', { p_task: 1, p_text: 'imba', p_also: ['made up'] })).rejects.toThrow('someone gave')
  })

  test('after two split rounds two more people join, then a lead is asked', async () => {
    const split = async (who: [Person, string][]) => {
      for (const [p, text] of who) await p.call('respond', { p_task: 1, p_text: text, p_comment: 'I am sure' })
    }
    const first: [Person, string][] = [[a, 'one'], [b, 'two'], [c, 'three']]
    for (const [p, text] of first) await p.answer(text)
    await split(first); expect(await state()).toBe('comparing')
    await split(first); expect(await state()).toBe('answering')
    expect(await one(db, 'select needed from tasks')).toBe(5)
    await d.answer('four'); await e.answer('five')
    const all: [Person, string][] = [...first, [d, 'four'], [e, 'five']]
    await split(all); await split(all)
    expect(await state()).toBe('stuck')
    await expect(a.call('unstick', { p_task: 1, p_advice: 'try' })).rejects.toThrow('language lead')
    await db.query('update profiles set is_lead = true where id = $1', [a.id])
    await a.call('unstick', { p_task: 1, p_advice: 'use the everyday word' })
    expect(await state()).toBe('answering')
  })

  test('a problem found in cross-check reopens the discussion', async () => {
    await a.answer('mari'); await b.answer('mari'); await c.answer('mari')
    await a.approve(1, 'mari')
    await expect(b.call('cross_check', { p_task: 1, p_text: 'mari', p_ok: false })).rejects.toThrow('what is wrong')
    const t = await b.call('cross_check', { p_task: 1, p_text: 'mari', p_ok: false, p_reason: 'Wrong meaning' })
    expect(t.state).toBe('comparing')
    expect(t.comments[0].body).toBe('Wrong meaning')
    expect(await one(db, 'select count(*)::int from confirmations')).toBe(0)
  })
})

describe('fairness and safety', () => {
  test('other answers are hidden until everyone has answered', async () => {
    await a.answer('imba')
    const card = await b.call('next_task', { p_lang: 'sn' })
    const seen = await b.call('get_task', { p_task: card.id })
    expect(seen.answers).toEqual([])
    expect(JSON.stringify(seen)).not.toContain('imba')
    await b.call('submit_answer', { p_task: 1, p_text: 'musha' })
    expect((await b.call('get_task', { p_task: 1 })).answers).toHaveLength(1)
  })

  test('outsiders cannot read a word in progress', async () => {
    await a.answer('imba'); await b.answer('imba'); await c.answer('imba')
    await expect(d.call('get_task', { p_task: 1 })).rejects.toThrow('not working on this word')
    await expect(d.call('cross_check', { p_task: 1, p_text: 'imba', p_ok: true })).rejects.toThrow('not checking')
  })

  test('an answer needs a word that was handed out, and only one each', async () => {
    await expect(a.call('submit_answer', { p_task: 1, p_text: 'x' })).rejects.toThrow('not given to you')
    await a.answer('imba')
    await expect(a.call('submit_answer', { p_task: 1, p_text: 'x' })).rejects.toThrow('already answered')
    expect(await a.call('next_task', { p_lang: 'sn' })).toBeNull()
  })

  test('only three people are given the same word at once', async () => {
    for (const p of [a, b, c]) expect(await p.call('next_task', { p_lang: 'sn' })).not.toBeNull()
    expect(await d.call('next_task', { p_lang: 'sn' })).toBeNull()
  })

  test('agents cannot answer, vote or approve', async () => {
    await a.answer('mari'); await b.answer('mari'); await c.answer('mari')
    await a.record(1, 'mari'); await a.approve(1, 'mari'); await b.approve(1, 'mari')
    await db.query(`update profiles set kind = 'agent' where id = any($1)`, [[c.id, d.id]])
    await expect(c.call('cross_check', { p_task: 1, p_text: 'mari', p_ok: true })).rejects.toThrow('Agents cannot')
    await expect(d.call('next_task', { p_lang: 'sn' })).rejects.toThrow('Agents cannot')
    expect(await entries()).toBe(0)
  })

  test('nobody approves their own voice or uploads for someone else', async () => {
    await a.answer('mari'); await b.answer('mari'); await c.answer('mari')
    const t = await a.record(1, 'mari')
    await expect(a.call('cross_check', { p_task: 1, p_text: 'mari', p_ok: true, p_voice: { [t.candidates[0].recordings[0].id]: true } }))
      .rejects.toThrow('own recording')
    await expect(a.call('add_recording', { p_task: 1, p_text: 'mari', p_path: `${b.id}/x.webm`, p_duration_ms: 900, p_may_publish: true }))
      .rejects.toThrow('not yours')
  })

  test('tables and inner functions are closed to signed-in users and visitors', async () => {
    const { rows } = await db.query<{ t: string }>(`select tablename as t from pg_tables where schemaname = 'public'`)
    expect(rows.length).toBeGreaterThan(10)
    for (const { t } of rows) await expect(a.as(`select * from ${t}`)).rejects.toThrow('permission denied')
    for (const f of [`accept_candidate(1, 'x', 1)`, `set_state(1, 'accepted')`, `advance_dispute(1)`, `evaluate_checks(1)`])
      await expect(a.as(`select ${f}`)).rejects.toThrow('permission denied')
    const open = await db.query<{ n: string }>(`select proname as n from pg_proc p where pronamespace = 'public'::regnamespace
      and has_function_privilege('anon', p.oid, 'execute') order by 1`)
    expect(open.rows.map((r) => r.n)).toEqual(['accepted_entries', 'agent_board', 'agent_hello', 'agent_send', 'agent_work', 'leaderboard', 'progress', 'release_entries'])
  })

  test('a recording file can be stored only in your folder and heard only by participants', async () => {
    const up = (p: Person, path: string) => p.as(`insert into storage.objects (bucket_id, name) values ('recordings', $1)`, [path])
    await expect(up(a, `${b.id}/x.webm`)).rejects.toThrow('row-level security')
    await a.answer('mari'); await b.answer('mari')
    const path = `${a.id}/x.webm`
    await up(a, path)
    await a.call('add_recording', { p_task: 1, p_text: 'mari', p_path: path, p_duration_ms: 900, p_may_publish: true })
    const heard = (p: Person) => p.as('select name from storage.objects')
    expect(await heard(b)).toHaveLength(0) // still answering
    await c.answer('mari')
    expect(await heard(b)).toHaveLength(1)
    expect(await heard(d)).toHaveLength(0)
  })

  test('two reports send an entry back, and the reporters earn points if it changes', async () => {
    const run = async (ps: Person[], text: string) => {
      for (const p of ps) await p.answer(text)
      await ps[0].record(1, text)
      for (const p of ps) await p.approve(1, text)
    }
    await run([a, b, c], 'wrong')
    await d.call('report_entry', { p_entry: 1, p_reason: 'Not this word' })
    await d.call('report_entry', { p_entry: 1, p_reason: 'Again' })
    expect(await entries()).toBe(1)
    await e.call('report_entry', { p_entry: 1, p_reason: 'I agree' })
    expect(await entries()).toBe(0)
    expect(await state()).toBe('answering')
    await run([a, b, c], 'right')
    expect(await one(db, 'select version from entries where active')).toBe(2)
    expect(await one(db, `select count(*)::int from points where kind = 'report'`)).toBe(2)
  })

  test('someone who disappears loses their seat after a week', async () => {
    await a.answer('imba'); await b.answer('imba'); await c.answer('musha')
    await a.call('respond', { p_task: 1, p_text: 'imba' }); await b.call('respond', { p_task: 1, p_text: 'imba' })
    await db.exec(`update tasks set state_since = now() - interval '8 days'`)
    await d.answer('imba')
    expect(await state()).toBe('cross_checking')
  })

  test('new accounts have a daily limit', async () => {
    await db.query(`insert into concepts select 'x' || i, 'x', 'noun', 'x', 'x', 999 from generate_series(1, 100) i`)
    await db.query(`insert into tasks (concept_id, lang) select id, 'nd' from concepts where headword = 'x'`)
    await db.query(`insert into submissions (task_id, author, text, norm, first_norm) select id, $1, 'x', 'x', 'x' from tasks where lang = 'nd'`, [a.id])
    await expect(a.call('next_task', { p_lang: 'sn' })).rejects.toThrow('limit of 100')
  })
})

test('public numbers', async () => {
  await a.answer('mari'); await b.answer('mari'); await c.answer('mari')
  await a.record(1, 'mari')
  for (const p of [a, b, c]) await p.approve(1, 'mari')
  const p = await one(db, 'select progress()')
  expect(p[0]).toMatchObject({ lang: 'sn', total: 1, accepted: 1, people: 3 })
  await b.call('join_project', { p_nickname: 'person2', p_langs: ['sn'], p_terms: true, p_show: false })
  const board = await one(db, `select leaderboard('sn')`)
  expect(board.map((r: any) => r.nickname)).toEqual(['person1', 'person3'])
  expect(await one(db, `select accepted_entries('sn', 'WORD')`)).toMatchObject([{ en: 'word1', text: 'mari', approvals: 3 }])
})
