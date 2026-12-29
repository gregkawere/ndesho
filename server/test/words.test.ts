import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { parseWords, seedSql } from '../words.mjs'
import { freshDb, one } from './helpers'

test('the starter list loads, and loading it twice changes nothing', async () => {
  const words = parseWords(readFileSync(new URL('../../packs/core/words.txt', import.meta.url), 'utf8'))
  expect(words.length).toBeGreaterThan(1000)
  const db = await freshDb(0)
  await db.exec(seedSql(words))
  await db.exec(seedSql(words))
  expect(await one(db, 'select count(*)::int from tasks')).toBe(words.length * 2)
})

test('a repeated word needs a hint', () => {
  expect(() => parseWords('# a noun\nbank|money\nbank|river')).toThrow('appears twice')
})
