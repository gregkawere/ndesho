import { spawn } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { copyFileSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, one, people } from '../../server/test/helpers'

// Runs the real command against the real database rules and two pretend model servers.
let db: PGlite, web: Server, base: string, dir: string, key: string, asked: any[], opened: boolean, noSchema: boolean, broken: boolean

const listen = (s: Server) => new Promise<string>((done) => s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)))

/** Answers as a model would. It is unsure of word2, and its reviewer rejects word3. */
function pretend(system: string, prompt: string) {
  const blocks = [...prompt.matchAll(/<data>\n([\s\S]*?)\n<\/data>/g)].map((m) => JSON.parse(m[1]))
  const items = blocks.at(-1)
  if (system.includes('You are the reviewer')) return { items: items.map((i: any) => ({ id: i.id, means: 'x', ok: !i.intended.startsWith('word3') })) }
  if (system.includes('look for mistakes')) return { items: items.map((i: any) => ({ id: i.id, ok: false, reason: 'Wrong word' })) }
  if (system.includes('suggest English words')) return { items: [{ en: 'word1', meaning: 'again', pos: 'noun', topic: 'test' }, { en: 'bucket', meaning: 'a round pail', pos: 'noun', topic: 'test' }, { en: 'cup', meaning: 'x', pos: 'spell', topic: 'test' }] }
  return { items: [...items.filter((i: any) => i.en !== 'word2').map((i: any) => ({ id: i.id, text: `t${i.id}`, note: '' })), { id: 9999, text: 'never asked', note: '' }] }
}

beforeEach(async () => {
  asked = []; opened = true; noSchema = false; broken = false
  db = await freshDb(3)
  const [owner] = await people(db, 1)
  key = (await owner.call('create_team', { p_name: 'Owls', p_model: 'm', p_langs: ['sn'], p_limit: 1000, p_terms: true })).key
  await db.exec(`insert into concepts values ('done', 'done', 'noun', 'finished', 'test', 9);
    insert into tasks (concept_id, lang, state) values ('done', 'sn', 'accepted');
    insert into entries (task_id, text, norm, approvals, version) select id, 'old', 'old', 3, 1 from tasks where concept_id = 'done'`)
  web = createServer(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    const body = raw ? JSON.parse(raw) : null
    const reply = (status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
    if (req.url === '/site/data/connect.json') return reply(200, opened ? { url: base, key: 'public' } : { url: null, key: null })
    if (req.url === '/site/data/words.json') return reply(200, [1, 2, 3].map((n) => ({ id: `w${n}`, en: `word${n}`, pos: 'noun', meaning: 'm', topic: 'test' })))
    const fn = req.url!.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1]
    if (fn) {
      const names = Object.keys(body)
      try {
        const r = await db.transaction(async (tx) => {
          await tx.exec('set local role anon')
          return (await tx.query<any>(`select ${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`,
            Object.values(body).map((v) => v && typeof v === 'object' ? JSON.stringify(v) : v))).rows[0].r
        })
        return reply(200, r)
      } catch (e) { return reply(400, { message: (e as Error).message }) }
    }
    asked.push({ url: req.url, headers: req.headers, body })
    if (broken) return reply(200, { choices: [{ finish_reason: 'stop', message: { content: 'Sorry, no.' } }] })
    if (req.url!.startsWith('/v1/messages')) return reply(200, {
      id: 'm', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: JSON.stringify(pretend(body.system, body.messages[0].content)) }],
    })
    if (noSchema && body.response_format) return reply(400, { error: 'unsupported' })
    const answer = JSON.stringify(pretend(body.messages[0].content, body.messages[1].content))
    reply(200, { choices: [{ finish_reason: 'stop', message: { content: '```json\n' + answer + '\n```' } }] })
  })
  base = await listen(web)
  // A copy of the tool, as a person would have after downloading it.
  dir = mkdtempSync(join(tmpdir(), 'team-'))
  const from = fileURLToPath(new URL('..', import.meta.url))
  for (const f of ['run.mjs', 'mcp.mjs', 'team.mjs', 'models.mjs', 'server.mjs', 'package.json', 'team.example.json']) copyFileSync(join(from, f), join(dir, f))
  symlinkSync(join(from, 'node_modules'), join(dir, 'node_modules'))
})
afterEach(() => { web.closeAllConnections(); web.close() })

const settle = (model: object, extra: object = {}) =>
  writeFileSync(join(dir, 'team.json'), JSON.stringify({ languages: ['sn'], model, agents: { translate: true, review: true, check: true, words: true }, wordsPerRun: 40, ...extra }))
const env = () => ({ PATH: process.env.PATH, HOME: dir, NDESHO_SITE: `${base}/site`, NDESHO_KEY: key, ANTHROPIC_API_KEY: 'secret-a', ANTHROPIC_BASE_URL: base, MODEL_API_KEY: 'secret-m' })
const start = (...args: string[]) => new Promise<{ out: string; code: number | null }>((done) => {
  const p = spawn(process.execPath, ['run.mjs', ...args], { cwd: dir, env: env() as any })
  let out = ''
  p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { out += d })
  p.on('close', (code) => done({ out, code }))
})

test.each(['anthropic', 'compatible'])('a team using a %s model translates, reviews, checks and finds words', async (provider) => {
  settle(provider === 'anthropic' ? { provider, name: 'claude-opus-5-6', effort: 'medium' } : { provider, name: 'local', url: `${base}/v1` })
  const { out, code } = await start()
  expect(out).toContain('Sent 3, held back 2, refused 0')
  expect(code).toBe(0)
  const model = provider === 'anthropic' ? 'claude-opus-5-6' : 'local'
  expect((await db.query('select text, model from proposals')).rows).toEqual([{ text: 't1', model }])
  expect((await db.query('select headword from new_words')).rows).toEqual([{ headword: 'bucket' }])
  expect(await one(db, 'select reason from entry_checks')).toBe('Wrong word')
  // The team key never reaches the model, and the model key never reaches NdeSho.
  expect(JSON.stringify(asked)).not.toContain(key)
  const first = asked[0]
  if (provider === 'anthropic') {
    expect(first.headers.authorization).toBe('Bearer secret-a')
    expect(first.body).toMatchObject({ fallbacks: 'default', output_config: { effort: 'medium', format: { type: 'json_schema' } } })
  } else expect(first.headers.authorization).toBe('Bearer secret-m')

  // Words left out are not paid for again.
  asked = []
  await start()
  expect(asked.filter((a) => JSON.stringify(a.body).includes('You translate English'))).toHaveLength(0)
})

test('a server that can not enforce a shape still works, and a bad answer loses only that batch', async () => {
  settle({ provider: 'compatible', name: 'local', url: `${base}/v1` })
  noSchema = true
  expect((await start()).out).toContain('Sent 3')
  await db.exec('delete from proposals; delete from passes')
  broken = true
  const { out, code } = await start()
  expect(out).toContain('did not answer with JSON')
  expect(code).toBe(1)
  expect(await one(db, 'select count(*)::int from proposals')).toBe(0)
})

test('practice writes a file and sends nothing', async () => {
  opened = false; key = ''
  settle({ provider: 'compatible', name: 'local', url: `${base}/v1` })
  const { out } = await start('--practice')
  expect(out).toContain('Nothing was sent')
  expect(JSON.parse(readFileSync(join(dir, 'practice.json'), 'utf8'))).toContainEqual({ language: 'sn', word: 'word1', meaning: 'm', suggestion: 't1', note: '' })
  expect(await one(db, 'select count(*)::int from team_usage')).toBe(0)
  expect((await start()).out).toContain('Add your team key')
  key = 'x'
  expect((await start()).out).toContain('has not opened')
})

test('a clear message explains a wrong key', async () => {
  settle({ provider: 'compatible', name: 'local', url: `${base}/v1` })
  key = 'wrong'
  expect(await start('--status')).toMatchObject({ code: 1, out: expect.stringContaining('This team key is not valid') })
})

test('an agent can work through MCP', async () => {
  const p = spawn(process.execPath, ['mcp.mjs'], { cwd: dir, env: env() as any })
  let buffer = ''
  const waiting = new Map<number, (v: any) => void>()
  p.stdout.on('data', (d) => {
    buffer += d
    for (let end; (end = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(end + 1)) {
      const m = JSON.parse(buffer.slice(0, end))
      waiting.get(m.id)?.(m.result ?? m)
    }
  })
  let n = 0
  const ask = (method: string, params: object) => new Promise<any>((done) => {
    waiting.set(++n, done)
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n')
  })
  const tool = async (name: string, args: object) => { const r = await ask('tools/call', { name, arguments: args }); return r.isError ? r : JSON.parse(r.content[0].text) }
  await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  expect((await ask('tools/list', {})).tools.map((t: any) => t.name)).toEqual(['team_status', 'get_work', 'send_suggestions'])
  const { items } = await tool('get_work', { role: 'propose', lang: 'sn' })
  expect(items).toHaveLength(3)
  expect(await tool('send_suggestions', { role: 'propose', model: 'my-agent', items: [{ id: items[0].id, text: 'moja' }] })).toMatchObject({ sent: 1 })
  expect(await tool('team_status', {})).toMatchObject({ name: 'Owls', open: 1 })
  expect(await tool('get_work', { role: 'propose', lang: 'nd' })).toMatchObject({ isError: true })
  p.kill()
})
