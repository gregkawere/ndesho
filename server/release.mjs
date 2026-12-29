// Turns accepted entries into the public data files. It uses only the public
// functions any visitor may call, so it never needs a secret key.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const LANGS = { sn: 'Shona', nd: 'Ndebele' }
const FIELDS = ['id', 'en', 'pos', 'meaning', 'topic', 'lang', 'text', 'dialect', 'noun_class', 'pronunciation', 'approvals', 'version', 'pack', 'accepted', 'split']

/** The same English word always lands in the same split, in both languages and every release. */
export function split(id) {
  const n = createHash('sha256').update(id).digest().readUInt32BE(0) % 10
  return n === 0 ? 'test' : n === 1 ? 'dev' : 'train'
}

const csvCell = (v) => {
  let s = v == null ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}` // a spreadsheet would run it as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const ENTITIES = { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }
const xml = (s) => String(s).replace(/\p{Cc}/gu, ' ').replace(/[<>&"]/g, (c) => ENTITIES[c])

export const toCsv = (rows) => [FIELDS, ...rows.map((r) => FIELDS.map((f) => csvCell(r[f])))].map((r) => r.join(',') + '\r\n').join('')
export const toJsonl = (rows) => rows.map((r) => JSON.stringify(r) + '\n').join('')
export const toTmx = (rows, lang) => `<?xml version="1.0" encoding="UTF-8"?>
<tmx version="1.4">
<header creationtool="NdeSho" creationtoolversion="1" segtype="phrase" o-tmf="NdeSho" adminlang="en" srclang="en" datatype="plaintext"/>
<body>
${rows.map((r) => `<tu tuid="${xml(r.id)}-${r.entry}"><note>${xml(r.pos)}: ${xml(r.meaning)}</note><tuv xml:lang="en"><seg>${xml(r.en)}</seg></tuv><tuv xml:lang="${lang}"><seg>${xml(r.text)}</seg></tuv></tu>`).join('\n')}
</body>
</tmx>
`

/** call(fn, args) runs one public database function. Pass null when there is no server yet. */
export async function collect(call, words) {
  const langs = Object.keys(LANGS)
  if (!call) {
    return {
      live: false, entries: [],
      boards: Object.fromEntries(langs.map((l) => [l, { week: [], all: [] }])),
      agents: Object.fromEntries(langs.map((l) => [l, { week: [], all: [] }])),
      progress: langs.map((lang) => ({ lang, name: LANGS[lang], total: words.length, accepted: 0, inProgress: 0, people: 0 })),
    }
  }
  const entries = []
  let page
  do {
    page = await call('release_entries', { p_after: entries.at(-1)?.entry ?? 0, p_limit: 1000 })
    entries.push(...page)
  } while (page.length === 1000)
  const board = async (p_lang, p_days) =>
    (await call('leaderboard', { p_lang, p_days })).map(({ nickname, points, words }) => ({ nickname, points, words }))
  const boards = {}, agents = {}
  for (const l of langs) {
    boards[l] = { week: await board(l, 7), all: await board(l, null) }
    agents[l] = { week: await call('agent_board', { p_lang: l, p_days: 7 }), all: await call('agent_board', { p_lang: l, p_days: null }) }
  }
  return { live: true, entries, boards, agents, progress: await call('progress', {}) }
}

export function writeData(dir, data, words, now = new Date()) {
  mkdirSync(dir, { recursive: true })
  const put = (name, body) => writeFileSync(join(dir, name), typeof body === 'string' ? body : JSON.stringify(body, null, 1) + '\n')
  const counts = {}
  for (const lang of Object.keys(LANGS)) {
    const rows = data.entries.filter((e) => e.lang === lang && e.pack === 'core').map((e) => ({ ...e, split: split(e.id) }))
    counts[lang] = rows.length
    put(`${lang}.json`, rows)
    put(`${lang}.jsonl`, toJsonl(rows))
    put(`${lang}.csv`, toCsv(rows))
    put(`${lang}.tmx`, toTmx(rows, lang))
  }
  put('words.json', words.map(({ id, headword, pos, gloss, topic }) => ({ id, en: headword, pos, meaning: gloss, topic })))
  put('progress.json', data.progress)
  put('leaderboard.json', { people: data.boards, agents: data.agents })
  put('manifest.json', { name: 'NdeSho core', format: 1, licence: 'MIT', updated: now.toISOString(), live: data.live, entries: counts, words: words.length })
}

export function supabaseCall(url, key) {
  return async (fn, args) => {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
    })
    if (!r.ok) throw new Error(`${fn} failed with status ${r.status}`)
    return r.json()
  }
}
