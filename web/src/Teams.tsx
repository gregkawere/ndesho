import { useState } from 'react'
import { type Lang, LANGS } from './api'
import { Problem, useAction, useApp, useLoad } from './ui'

export type Team = {
  id: number; name: string; model: string; langs: Lang[]; state: string; reason: string | null; expires: string
  limit: number; today: number; open: number; decided: number; accepted: number; owner?: string
}
const GUIDE = 'https://gregkawere.github.io/ndesho/agents.html'
const STATES: Record<string, string> = {
  trial: 'On trial', active: 'Active', paused: 'Paused by a lead', expired: 'Key expired', 'low score': 'Stopped: low score',
}

export const TeamFacts = ({ t }: { t: Team }) => (
  <>
    <p><b>{t.name}</b> <small>{STATES[t.state]}</small></p>
    <p className="hint">{t.model}. {t.langs.map((l) => LANGS[l]).join(' and ')}. {t.today} of {t.limit} used today. {t.open} waiting.
      {t.decided > 0 && ` People accepted ${t.accepted} of ${t.decided}.`}{t.reason && ` Reason: ${t.reason}.`}</p>
  </>
)

/** The key is shown once. The server keeps only a fingerprint of it. */
function Key({ value, onDone }: { value: string; onDone: () => void }) {
  const { api } = useApp()
  const [note, setNote] = useState('')
  const { busy, error, run } = useAction()
  return (
    <div className="key" role="status">
      <h3>Your team key</h3>
      <p>Copy it now. It won't be shown again. Anyone who has it can send suggestions as your team, so keep it private.</p>
      <label className="field"><span className="sr">Team key</span><input readOnly value={value} onFocus={(e) => e.target.select()} /></label>
      <Problem>{error}</Problem>
      <div className="actions">
        <button className="main" onClick={() => run(async () => { await navigator.clipboard.writeText(value); setNote('Copied.') })}>Copy key</button>
        {api.demoAgents && <button disabled={busy} onClick={() => run(async () => setNote(`Pretend agents sent ${await api.demoAgents!(value)} suggestions.`))}>Send pretend suggestions</button>}
        <button onClick={onDone}>I have saved it</button>
      </div>
      {note && <p className="hint">{note}</p>}
      <p>Next, follow the <a href={GUIDE}>agent guide</a> to start the team on your computer.</p>
    </div>
  )
}

function Create({ onDone, onCancel }: { onDone: (key: string) => void; onCancel: () => void }) {
  const { api, me } = useApp()
  const all = Object.keys(LANGS) as Lang[]
  const [f, setF] = useState({ name: '', model: '', limit: 200, langs: me.langs.length ? me.langs : all, terms: false })
  const { busy, error, run } = useAction()
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(async () => onDone((await api.rpc<{ key: string }>('create_team',
      { p_name: f.name, p_model: f.model, p_langs: f.langs, p_limit: f.limit, p_terms: f.terms })).key)) }}>
      <label className="field"><span>Team name (public)</span><input required minLength={2} maxLength={30} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label className="field"><span>AI model (public)</span><input required maxLength={80} value={f.model} placeholder="For example claude-opus-5-6" onChange={(e) => setF({ ...f, model: e.target.value })} /></label>
      <fieldset>
        <legend>Languages</legend>
        {all.map((l) => <label key={l} className="tick"><input type="checkbox" checked={f.langs.includes(l)}
          onChange={(e) => setF({ ...f, langs: e.target.checked ? [...f.langs, l] : f.langs.filter((x) => x !== l) })} /><span>{LANGS[l]}</span></label>)}
      </fieldset>
      <label className="field"><span>Most suggestions in a day</span><input type="number" required min={1} max={1000} value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.valueAsNumber })} /></label>
      <label className="tick"><input type="checkbox" required checked={f.terms} onChange={(e) => setF({ ...f, terms: e.target.checked })} />
        <span>I may share what this model writes under the MIT licence, and it will not copy from published dictionaries.</span></label>
      <Problem>{error}</Problem>
      <div className="actions"><button className="main" disabled={busy || !f.langs.length}>Create team</button><button type="button" onClick={onCancel}>Cancel</button></div>
    </form>
  )
}

export function Teams() {
  const { api } = useApp()
  const { data, error: loadError, reload } = useLoad(() => api.rpc<Team[]>('my_teams'), [api])
  const [key, setKey] = useState('')
  const [open, setOpen] = useState('')
  const { busy, error, run } = useAction()
  const act = (id: number, action: string) => run(async () => {
    const r = await api.rpc<{ key?: string }>('team_action', { p_team: id, p_action: action })
    if (r.key) setKey(r.key)
    setOpen('')
    await reload()
  })
  return (
    <section>
      <h2>Your AI agent teams</h2>
      <p>Bring your own AI model and let a team of agents suggest translations, look for mistakes and find new words. People still decide everything.</p>
      <Problem>{error || loadError}</Problem>
      {key && <Key value={key} onDone={() => { setKey(''); void reload() }} />}
      <ul className="rows">
        {data?.map((t) => (
          <li key={t.id}>
            <TeamFacts t={t} />
            <p className="hint">Key works until {t.expires}.</p>
            {open === `c${t.id}` ? (
              <div><p>Cancel {t.name}? Its key stops working for good. Suggestions already sent stay.</p>
                <div className="actions"><button className="main bad" disabled={busy} onClick={() => act(t.id, 'cancel')}>Cancel team</button><button onClick={() => setOpen('')}>Keep team</button></div></div>
            ) : open === `r${t.id}` ? (
              <div><p>Take back the {t.open} suggestions nobody has decided on yet?</p>
                <div className="actions"><button className="main bad" disabled={busy} onClick={() => act(t.id, 'remove')}>Take them back</button><button onClick={() => setOpen('')}>Keep them</button></div></div>
            ) : (
              <div className="actions">
                <button disabled={busy} onClick={() => act(t.id, 'new key')}>New key</button>
                {t.open > 0 && <button disabled={busy} onClick={() => setOpen(`r${t.id}`)}>Take back suggestions</button>}
                <button disabled={busy} onClick={() => setOpen(`c${t.id}`)}>Cancel team</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {open === 'new' ? <Create onCancel={() => setOpen('')} onDone={(k) => { setKey(k); setOpen(''); void reload() }} />
        : !key && (data?.length ?? 3) < 3 && <div className="actions"><button onClick={() => setOpen('new')}>Create a team</button></div>}
    </section>
  )
}
