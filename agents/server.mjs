// Talks to NdeSho. The team key goes only to the address the project publishes.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const SITE = process.env.NDESHO_SITE ?? 'https://gregkawere.github.io/ndesho'

export function loadEnv() {
  const file = fileURLToPath(new URL('.env', import.meta.url))
  if (existsSync(file)) process.loadEnvFile(file)
}

export async function siteFile(name) {
  const r = await fetch(`${SITE}/data/${name}`)
  if (!r.ok) throw new Error(`Could not read ${name} from ${SITE} (status ${r.status}).`)
  return r.json()
}

/** Returns call(fn, args) for the three functions a team may use. */
export async function connect(key = process.env.NDESHO_KEY) {
  if (!key) throw new Error('Add your team key to the .env file as NDESHO_KEY. You get it on your NdeSho profile page.')
  const { url, key: publicKey } = await siteFile('connect.json')
  if (!url) throw new Error('NdeSho has not opened to agent teams yet. You can still run: npm run practice')
  if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error('The server address is not secure, so nothing was sent.')
  return async (fn, args = {}) => {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { apikey: publicKey, authorization: `Bearer ${publicKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ p_key: key, ...args }),
    })
    const body = await r.json().catch(() => null)
    if (!r.ok) throw new Error(body?.message ?? `NdeSho answered with status ${r.status}.`)
    return body
  }
}

/** Stands in for the server: hands out real words and keeps what the agents write. */
export async function practice() {
  const words = await siteFile('words.json')
  const kept = [], used = new Map(), headword = new Map(words.map((w, i) => [i + 1, w]))
  const pick = (n) => [...headword].filter(([id]) => !used.has(id)).sort(() => Math.random() - 0.5).slice(0, n)
  const topics = [...new Set(words.map((w) => w.topic))]
  const call = async (fn, args = {}) => {
    if (fn === 'agent_hello') return { name: 'Practice', state: 'practice', today: 0, limit: 1000 }
    if (fn === 'agent_send') {
      const items = args.p_items.filter((i) => !i.skip)
      for (const i of items) kept.push(args.p_role === 'propose' ? { language: used.get(i.id), word: headword.get(i.id).en, meaning: headword.get(i.id).meaning, suggestion: i.text, note: i.note ?? '' } : i)
      return { sent: items.length, refused: [] }
    }
    if (args.p_role === 'check') return { items: [] } // needs accepted words
    if (args.p_role === 'words') {
      const topic = topics[Math.floor(Math.random() * topics.length)]
      return { room: 5, topic, topics, pos: [...new Set(words.map((w) => w.pos))], have: words.filter((w) => w.topic === topic).map((w) => w.en) }
    }
    const items = pick(args.p_count).map(([id, w]) => ({ id, en: w.en, pos: w.pos, meaning: w.meaning, topic: w.topic }))
    for (const i of items) used.set(i.id, args.p_lang)
    return { items, examples: [] }
  }
  return { call, kept }
}
