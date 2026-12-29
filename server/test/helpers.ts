import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'

const sql = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

// Building the schema is slow, so do it once and start each test from a copy.
let template: Promise<Blob> | undefined
async function build() {
  const db = new PGlite()
  await db.exec(sql('shim/supabase.sql'))
  await db.exec(sql('migrations/001_core.sql'))
  await db.exec(sql('migrations/002_storage.sql'))
  await db.exec(sql('migrations/003_release.sql'))
  await db.exec(sql('migrations/004_trust.sql'))
  await db.exec(sql('migrations/005_agents.sql'))
  return db.dumpDataDir('none')
}

export async function freshDb(words = 1) {
  const db = new PGlite({ loadDataDir: await (template ??= build()) })
  for (let i = 1; i <= words; i++) {
    await db.query(`insert into concepts values ($1, $2, 'noun', 'a test meaning', 'test', $3)`, [`w${i}`, `word${i}`, i])
    await db.query(`insert into tasks (concept_id, lang) values ($1, 'sn')`, [`w${i}`])
  }
  return db
}

export class Person {
  constructor(readonly db: PGlite, readonly id: string) {}

  static async join(db: PGlite, nickname: string) {
    const { rows } = await db.query<{ id: string }>(`insert into auth.users (email) values ($1) returning id`, [`${nickname}@example.org`])
    const p = new Person(db, rows[0].id)
    await p.call('join_project', { p_nickname: nickname, p_langs: ['sn'], p_terms: true })
    return p
  }

  /** Runs as this signed-in person with the same rights the app has. */
  as<T>(query: string, params: unknown[] = []): Promise<T[]> {
    return this.db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [this.id])
      await tx.exec('set local role authenticated')
      return (await tx.query<T>(query, params)).rows
    })
  }

  async call(fn: string, args: Record<string, unknown> = {}): Promise<any> {
    const names = Object.keys(args)
    const rows = await this.as<{ r: any }>(
      `select ${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`, Object.values(args))
    return rows[0].r
  }

  async answer(text: string) {
    const t = await this.call('next_task', { p_lang: 'sn' })
    return this.call('submit_answer', { p_task: t.id, p_text: text })
  }

  record(task: number, text: string) {
    return this.call('add_recording', {
      p_task: task, p_text: text, p_path: `${this.id}/${task}-${Math.random()}.webm`, p_duration_ms: 1500, p_may_publish: true,
    })
  }

  /** Approves the text and every recording by someone else. */
  async approve(task: number, norm: string) {
    const t = await this.call('get_task', { p_task: task })
    const c = t.candidates.find((x: any) => x.norm === norm)
    const voice = Object.fromEntries(c.recordings.filter((r: any) => !r.mine).map((r: any) => [r.id, true]))
    return this.call('cross_check', { p_task: task, p_text: norm, p_ok: true, p_voice: voice })
  }
}

/** The first person is trusted, as a known member would be, unless told otherwise. */
export async function people(db: PGlite, n: number, trustFirst = true) {
  const all = await Promise.all(Array.from({ length: n }, (_, i) => Person.join(db, `person${i + 1}`)))
  if (trustFirst) await db.query(`insert into trusted_people values ($1, 'sn')`, [all[0].id])
  return all
}

export const one = async (db: PGlite, q: string) => Object.values((await db.query<any>(q)).rows[0])[0] as any
