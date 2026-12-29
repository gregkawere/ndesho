// Asks a model for JSON. Two kinds are supported: Claude, through Anthropic's
// own library, and anything that offers the common "chat completions" address,
// which includes OpenAI, Gemini, Mistral, Groq, OpenRouter, Ollama and LM Studio.
import Anthropic from '@anthropic-ai/sdk'

const tokens = 16_000
// These can hand a wrongly refused request to another Claude model.
const FALLBACK = /^claude-(fable-5-[12]|opus-5(-[56])?|sonnet-5-[56])$/

const parse = (text) => {
  const from = text.indexOf('{'), to = text.lastIndexOf('}')
  if (from < 0 || to < from) throw new Error('The model did not answer with JSON.')
  try { return JSON.parse(text.slice(from, to + 1)) } catch { throw new Error('The model answered with broken JSON.') }
}

function claude({ name, effort }) {
  const client = new Anthropic() // finds ANTHROPIC_API_KEY, or an `ant auth login` sign-in
  return async (system, prompt, schema) => {
    const r = await client.beta.messages.create({
      model: name, max_tokens: tokens, system, messages: [{ role: 'user', content: prompt }],
      output_config: { format: { type: 'json_schema', schema }, ...(effort && { effort }) },
      ...(FALLBACK.test(name) && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
    })
    if (r.stop_reason !== 'end_turn') throw new Error(`The model stopped early (${r.stop_reason}).`)
    return parse(r.content.filter((b) => b.type === 'text').map((b) => b.text).join(''))
  }
}

function compatible({ name, url }) {
  if (!url) throw new Error('Add "url" to the model in team.json, for example http://localhost:11434/v1 for Ollama.')
  const key = process.env.MODEL_API_KEY
  let strict = true // some servers can't enforce a schema; the prompt asks for JSON anyway
  const ask = async (system, prompt, schema, tries = 3) => {
    const r = await fetch(`${url.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(600_000),
      headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) },
      body: JSON.stringify({
        model: name, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
        ...(strict && { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } } }),
      }),
    })
    if (r.status === 400 && strict) { strict = false; return ask(system, prompt, schema, tries) }
    if ((r.status === 429 || r.status >= 500) && tries > 1) {
      await new Promise((done) => setTimeout(done, Math.min(Number(r.headers.get('retry-after')) || 5, 60) * 1000))
      return ask(system, prompt, schema, tries - 1)
    }
    if (!r.ok) throw new Error(`The model server answered with status ${r.status}: ${(await r.text()).slice(0, 300)}`)
    const choice = (await r.json()).choices?.[0]
    if (choice?.finish_reason === 'length') throw new Error('The model stopped early (length).')
    return parse(choice?.message?.content ?? '')
  }
  return ask
}

export function model(settings) {
  if (!settings?.name) throw new Error('Add the model\'s "name" to team.json.')
  if (settings.provider === 'anthropic') return claude(settings)
  if (settings.provider === 'compatible') return compatible(settings)
  throw new Error('The model\'s "provider" in team.json must be "anthropic" or "compatible".')
}
