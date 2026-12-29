import { useState } from 'react'
import { type Lang, LANGS } from './api'
import { type Team, TeamFacts } from './Teams'
import { Problem, useAction, useApp, useLoad } from './ui'

type Person = {
  nickname: string; joined: string; held: string | null; lead: boolean; given: boolean; trusted: boolean
  words: number; missed: number; spotted: number
}
type Overview = {
  waiting: number; people: Person[]
  stuck: { id: number; headword: string; gloss: string; answers: string[] | null }[]
  pairs: { a: string; b: string; shared: number; same: number }[]
}

type Agents = {
  words: { id: number; headword: string; pos: string; gloss: string; topic: string; team: string }[]
  flags: { id: number; headword: string; gloss: string; text: string; reasons: string[] }[]
  teams: Team[]
}

/** One line of text and a button, for giving advice or a reason. */
function Ask({ label, button, onSend, onCancel }: { label: string; button: string; onSend: (text: string) => Promise<void>; onCancel: () => void }) {
  const [text, setText] = useState('')
  const { busy, error, run } = useAction()
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(() => onSend(text)) }}>
      <label className="field"><span>{label}</span><textarea value={text} onChange={(e) => setText(e.target.value)} required maxLength={300} /></label>
      <Problem>{error}</Problem>
      <div className="actions"><button className="main" disabled={busy}>{button}</button><button type="button" onClick={onCancel}>Cancel</button></div>
    </form>
  )
}

function AgentWork({ lang }: { lang: Lang }) {
  const { api } = useApp()
  const { data, error: loadError, reload } = useLoad(() => api.rpc<Agents>('lead_agents', { p_lang: lang }), [api, lang])
  const { busy, error, run } = useAction()
  const [open, setOpen] = useState(0)
  const decide = (kind: string, id: number, ok: boolean) => run(async () => {
    await api.rpc('lead_decide', { p_lang: lang, p_kind: kind, p_id: id, p_ok: ok }).finally(reload)
  })
  const team = async (id: number, action: string, reason: string | null = null) => {
    await api.rpc('lead_team', { p_lang: lang, p_team: id, p_action: action, p_reason: reason })
    setOpen(0)
    await reload()
  }
  if (!data) return <Problem>{loadError}</Problem>
  return (
    <>
      <h2>New words from AI agents</h2>
      <Problem>{error || loadError}</Problem>
      {!data.words.length && <p className="hint">None right now.</p>}
      <ul className="rows">
        {data.words.map((w) => (
          <li key={w.id}><p><b>{w.headword}</b> <small>{w.pos}, {w.gloss}</small></p>
            <div className="actions"><button disabled={busy} onClick={() => decide('word', w.id, true)} aria-label={`Add ${w.headword}`}>Add to the list</button>
              <button disabled={busy} onClick={() => decide('word', w.id, false)} aria-label={`Turn down ${w.headword}`}>No</button></div></li>
        ))}
      </ul>

      <h2>Mistakes AI agents may have found</h2>
      {!data.flags.length && <p className="hint">None right now.</p>}
      <ul className="rows">
        {data.flags.map((f) => (
          <li key={f.id}><p><b>{f.headword}</b> <small>{f.gloss}</small></p><p lang={lang}>{f.text}</p>
            {f.reasons.map((r, i) => <p key={i} className="hint">{r}</p>)}
            <div className="actions"><button disabled={busy} onClick={() => decide('flag', f.id, true)}>Send back for review</button>
              <button disabled={busy} onClick={() => decide('flag', f.id, false)}>The entry is right</button></div></li>
        ))}
      </ul>

      <h2>AI agent teams</h2>
      {!data.teams.length && <p className="hint">None yet.</p>}
      <ul className="rows">
        {data.teams.map((t) => (
          <li key={t.id}><TeamFacts t={t} /><p className="hint">Run by {t.owner}.</p>
            {open === t.id ? <Ask label={`Why pause ${t.name}? The owner will see this.`} button="Pause team" onCancel={() => setOpen(0)} onSend={(text) => team(t.id, 'pause', text)} />
              : <div className="actions">
                  {t.state === 'paused' || t.state === 'low score' ? <button disabled={busy} onClick={() => run(() => team(t.id, 'resume'))}>Give a fresh start</button>
                    : <button disabled={busy} onClick={() => setOpen(t.id)}>Pause team</button>}
                  {t.open > 0 && <button disabled={busy} onClick={() => run(() => team(t.id, 'remove'))}>Remove its {t.open} waiting suggestions</button>}
                </div>}</li>
        ))}
      </ul>
    </>
  )
}

export function Lead({ lang }: { lang: Lang }) {
  const { api } = useApp()
  const { data, error: loadError, reload } = useLoad(() => api.rpc<Overview>('lead_overview', { p_lang: lang }), [api, lang])
  const { busy, error, run } = useAction()
  const [open, setOpen] = useState('')
  const act = async (nickname: string, action: string, reason: string | null = null) => {
    await api.rpc('lead_action', { p_lang: lang, p_nickname: nickname, p_action: action, p_reason: reason })
    setOpen('')
    await reload()
  }
  if (!data) return loadError ? <Problem>{loadError}</Problem> : <p className="hint">Loading…</p>
  return (
    <section>
      <h1>{LANGS[lang]} lead</h1>
      <Problem>{error || loadError}</Problem>
      <p>{data.waiting === 0 ? 'No words are waiting for a trusted check.'
        : `${data.waiting} ${data.waiting === 1 ? 'word is' : 'words are'} waiting for a trusted check. You get them when you choose “Translate a new word”.`}</p>

      <h2>Words people cannot agree on</h2>
      {!data.stuck.length && <p className="hint">None right now.</p>}
      <ul className="rows">
        {data.stuck.map((t) => (
          <li key={t.id}>
            <p><b>{t.headword}</b> <small>{t.gloss}</small></p>
            <p lang={lang}>{t.answers?.join(', ')}</p>
            {open === `t${t.id}`
              ? <Ask label="Your advice to the translators" button="Send advice" onCancel={() => setOpen('')}
                  onSend={async (text) => { await api.rpc('unstick', { p_task: t.id, p_advice: text }); setOpen(''); await reload() }} />
              : <button onClick={() => setOpen(`t${t.id}`)}>Give advice</button>}
          </li>
        ))}
      </ul>

      <AgentWork lang={lang} />

      <h2>Pairs to look at</h2>
      <p className="hint">People who meet far more often than chance, or nearly always type the same thing. There may be a good reason, so ask before you pause anyone.</p>
      {!data.pairs.length && <p className="hint">None right now.</p>}
      <ul className="rows">
        {data.pairs.map((p) => <li key={`${p.a}|${p.b}`}><b>{p.a}</b> and <b>{p.b}</b>: {p.shared} words together, same first answer {p.same}% of the time</li>)}
      </ul>

      <h2>People</h2>
      <ul className="rows">
        {data.people.map((p) => (
          <li key={p.nickname}>
            <p><b>{p.nickname}</b> <small>{p.lead ? 'Lead' : p.held ? 'Paused' : p.trusted ? 'Trusted' : 'Not trusted yet'}</small></p>
            <p className="hint">Joined {p.joined}. {p.words} {p.words === 1 ? 'word' : 'words'} answered.{p.spotted > 0 && ` Missed ${p.missed} of ${p.spotted} known mistakes.`}{p.held && ` Paused: ${p.held}.`}</p>
            {!p.lead && (open === `p${p.nickname}`
              ? <Ask label={`Why pause ${p.nickname}? They will see this.`} button="Pause account" onCancel={() => setOpen('')} onSend={(text) => act(p.nickname, 'pause', text)} />
              : <div className="actions">
                  {p.held ? <button disabled={busy} onClick={() => run(() => act(p.nickname, 'resume'))}>Resume</button> : <>
                    <button disabled={busy} onClick={() => run(() => act(p.nickname, p.given ? 'untrust' : 'trust'))}>{p.given ? 'Remove trust' : 'Trust'}</button>
                    <button disabled={busy} onClick={() => setOpen(`p${p.nickname}`)}>Pause</button></>}
                </div>)}
          </li>
        ))}
      </ul>
    </section>
  )
}
