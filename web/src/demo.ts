// Runs the real database rules inside the browser, so anyone can try the whole
// flow, as several people, without an account or a server.
import { PGlite } from '@electric-sql/pglite'
import shim from '../../server/shim/supabase.sql?raw'
import core from '../../server/migrations/001_core.sql?raw'
import trust from '../../server/migrations/004_trust.sql?raw'
import agents from '../../server/migrations/005_agents.sql?raw'
import words from '../../packs/core/words.txt?raw'
import { parseWords, seedSql } from '../../server/words.mjs'
import type { Backend, Lang } from './api'
import { store } from './store'

const PEOPLE = ['Tariro', 'Themba', 'Rudo', 'Sipho', 'Chipo'].map((name, i) => ({ name, id: `00000000-0000-4000-8000-00000000000${i + 1}` }))

export async function demo(): Promise<Backend> {
  // Progress stays on this device. Where storage is blocked it lasts until the page closes.
  const db = await PGlite.create('idb://ndesho-demo-3').catch(() => PGlite.create())
  const ready = await db.query<{ t: string | null }>(`select to_regclass('public.demo_clips')::text as t`)
  if (!ready.rows[0].t) {
    await db.transaction(async (tx) => {
      await tx.exec(shim)
      await tx.exec(core)
      await tx.exec(trust)
      await tx.exec(agents)
      await tx.exec(seedSql(parseWords(words)))
      for (const p of PEOPLE) {
        await tx.query('insert into auth.users (id) values ($1)', [p.id])
        await tx.query('insert into profiles (id, nickname) values ($1, $2)', [p.id, p.name])
        await tx.query(`insert into profile_languages values ($1, 'sn'), ($1, 'nd')`, [p.id])
      }
      await tx.query('update profiles set is_lead = true where id = $1', [PEOPLE[0].id])
      await tx.exec('create table demo_clips (path text primary key, data text not null)')
    })
  }
  let user = store.get('demo-person') ?? PEOPLE[0].id
  let changed = () => {}
  const backend: Backend = {
    demo: true,
    async rpc<T>(fn: string, args: Record<string, unknown> = {}) {
      const names = Object.keys(args)
      return db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user])
        await tx.exec('set local role authenticated')
        const { rows } = await tx.query<{ r: T }>(
          `select ${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`, Object.values(args))
        return rows[0].r
      })
    },
    async uploadClip(blob) {
      const data = await new Promise<string>((done) => {
        const reader = new FileReader()
        reader.onload = () => done(reader.result as string)
        reader.readAsDataURL(blob)
      })
      const path = `${user}/${crypto.randomUUID()}`
      await db.query('insert into demo_clips values ($1, $2)', [path, data])
      return path
    },
    async clipUrl(path) {
      return (await db.query<{ data: string }>('select data from demo_clips where path = $1', [path])).rows[0].data
    },
    userId: () => user,
    onSession(cb) { changed = cb; return () => { changed = () => {} } },
    async signOut() {},
    demoPeople: PEOPLE,
    async switchTo(id) { user = id; store.set('demo-person', id); changed() },
    async demoAgents(key) {
      const send = (p_role: string, items: object[]) =>
        backend.rpc<{ sent: number }>('agent_send', { p_key: key, p_role, p_model: 'pretend', p_items: JSON.stringify(items) }).then((r) => r.sent)
      let sent = 0
      for (const lang of (await backend.rpc<{ langs: Lang[] }>('agent_hello', { p_key: key })).langs) {
        const { items } = await backend.rpc<{ items: { id: number; en: string }[] }>('agent_work', { p_key: key, p_role: 'propose', p_lang: lang, p_count: 20 })
        sent += await send('propose', items.map((i) => ({ id: i.id, text: `pretend word for ${i.en}`, note: 'Made up for this demo' })))
      }
      return sent + await send('words', [{ en: 'solar panel', meaning: 'a flat board that makes electricity from sunlight', pos: 'noun', topic: 'home' }])
    },
  }
  return backend
}
