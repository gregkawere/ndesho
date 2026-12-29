import { expect, test } from 'vitest'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collect, split, toCsv, toTmx, writeData } from '../release.mjs'
import { freshDb, people } from './helpers'

const read = (dir: string, f: string) => readFileSync(join(dir, f), 'utf8')

test('a release holds accepted core entries and nothing private', async () => {
  const db = await freshDb(2)
  const [a, b, c] = await people(db, 3)
  for (const p of [a, b, c]) await p.answer('mari')
  const id = (await a.call('my_tasks'))[0].id
  await a.record(id, 'mari')
  for (const p of [a, b, c]) await p.approve(id, 'mari')
  await a.answer('unfinished')
  // An entry from another pack must stay out of the core files.
  await db.exec(`insert into tasks (concept_id, lang) values ('w1', 'nd');
    insert into entries (task_id, text, norm, approvals, pack, version)
    select id, 'verse', 'verse', 3, 'bible', 1 from tasks where lang = 'nd'`)

  // Runs as a visitor on purpose: a release must not need a secret key.
  const visitor = (fn: string, args: Record<string, unknown>) => db.transaction(async (tx) => {
    await tx.exec('set local role anon')
    const names = Object.keys(args).map((n, i) => `${n} => $${i + 1}`).join(', ')
    return (await tx.query<any>(`select ${fn}(${names}) as r`, Object.values(args))).rows[0].r
  })
  const dir = mkdtempSync(join(tmpdir(), 'release-'))
  writeData(dir, await collect(visitor, []), [], new Date(0))

  const rows = JSON.parse(read(dir, 'sn.json'))
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ en: expect.stringMatching(/^word/), text: 'mari', approvals: 3, pack: 'core' })
  expect(JSON.parse(read(dir, 'nd.json'))).toEqual([])
  const all = ['sn.json', 'sn.jsonl', 'sn.csv', 'sn.tmx', 'nd.csv', 'leaderboard.json', 'progress.json'].map((f) => read(dir, f)).join()
  for (const hidden of ['unfinished', 'verse', a.id, 'example.org', '.webm']) expect(all).not.toContain(hidden)
  expect(JSON.parse(read(dir, 'leaderboard.json')).people.sn.all[0]).toEqual({ nickname: 'person1', points: 18, words: 1 })
})

test('files stay valid with awkward text', () => {
  const row = { id: 'x', entry: 1, en: 'a "b", c', pos: 'noun', meaning: 'm & <n>', text: '=1+1' }
  expect(toCsv([row])).toContain(`x,"a ""b"", c",noun,m & <n>,,,'=1+1`)
  expect(toTmx([row], 'sn')).toContain('<note>noun: m &amp; &lt;n&gt;</note>')
})

test('splits are stable, at about 80, 10 and 10 percent', () => {
  expect(split('money-noun')).toBe(split('money-noun'))
  const all = Array.from({ length: 5000 }, (_, i) => split(`w${i}`))
  const share = (s: string) => all.filter((x) => x === s).length / all.length
  expect(share('train')).toBeCloseTo(0.8, 1)
  expect(share('test')).toBeCloseTo(0.1, 1)
})
