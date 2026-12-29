import { useEffect, useState } from 'react'
import { type Answer, type Candidate, type Card, type Clip, LANGS, type Review, type Task } from './api'
import { Recorder, type Take } from './Recorder'
import { Chevrons, Problem, useAction, useApp, useLoad } from './ui'
import { store } from './store'

const DIALECTS = { sn: ['Zezuru', 'Karanga', 'Manyika', 'Korekore'], nd: [] as string[] }

const Word = ({ t }: { t: Pick<Card, 'pos' | 'lang' | 'headword' | 'gloss'> }) => (
  <header className="word">
    <p className="kind">{t.pos}, English to {LANGS[t.lang]}</p>
    <h1>{t.headword}</h1>
    <p className="gloss">{t.gloss}</p>
  </header>
)

export function TaskView({ id, onNext, onHome }: { id: number; onNext: () => void; onHome: () => void }) {
  const { api, refreshMe } = useApp()
  const { data: t, error, setData, reload } = useLoad(() => api.rpc<Task>('get_task', { p_task: id }), [api, id])
  // Keeps the answer form open while a clip is unsent, even if the word moves on.
  const [clipPending, setClipPending] = useState<Task | null>(null)
  const update = (next: Task) => { setClipPending(null); setData(next); refreshMe() }
  if (!t) return error ? <><Problem>{error}</Problem><button onClick={onHome}>Back to home</button></> : <p className="hint">Opening the word…</p>
  const props = { t, update, reload }
  return (
    <article>
      <Word t={t} />
      {(t.need === 'answer' || clipPending) && <AnswerForm {...props} sent={clipPending} onSaved={setClipPending} onNext={onNext} />}
      {!clipPending && t.need === 'compare' && <Compare {...props} />}
      {!clipPending && t.need === 'check' && <Check {...props} />}
      {!clipPending && t.need === 'record' && <RecordMissing {...props} />}
      {!clipPending && (t.need === 'wait' || t.need === 'done') && <Status t={t} update={update} onNext={onNext} onHome={onHome} />}
    </article>
  )
}

type Step = { t: Task; update: (t: Task) => void; reload: () => void }

function useSendClip() {
  const { api } = useApp()
  return async (task: number, text: string, take: Take, publish: boolean) => {
    const path = await api.uploadClip(take.blob)
    return api.rpc<Task>('add_recording', { p_task: task, p_text: text, p_path: path, p_duration_ms: take.ms, p_may_publish: publish })
  }
}

function AnswerForm({ t, update, onNext, sent, onSaved }: Step & {
  onNext: () => void; sent: Task | null; onSaved: (t: Task) => void
}) {
  const { api } = useApp()
  const sendClip = useSendClip()
  const key = `draft:${api.userId()}:${t.id}`
  const [d, setD] = useState(() => ({ text: '', pronunciation: '', dialect: '', nounClass: '', note: '', ...JSON.parse(store.get(key) ?? '{}') }))
  const [take, setTake] = useState<Take | null>(null)
  const [publish, setPublish] = useState(false)
  const { busy, error, run } = useAction()
  const set = (k: string) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value })
  useEffect(() => { if (d.text || d.note) store.set(key, JSON.stringify(d)) }, [d, key])

  const send = () => run(async () => {
    let next = sent
    if (!next) {
      next = await api.rpc<Task>('submit_answer', {
        p_task: t.id, p_text: d.text, p_pronunciation: d.pronunciation || null, p_dialect: d.dialect || null,
        p_noun_class: d.nounClass || null, p_note: d.note || null,
      }).catch((e: Error) => {
        // The first try arrived but its reply was lost with the connection.
        if (/already answered/.test(e.message)) return api.rpc<Task>('get_task', { p_task: t.id })
        throw e
      })
      store.remove(key)
      if (take) onSaved(next)
    }
    if (take) next = await sendClip(t.id, d.text, take, publish)
    update(next)
  })

  return (
    <form onSubmit={(e) => { e.preventDefault(); void send() }}>
      <label className="field big">
        <span>In {LANGS[t.lang]}</span>
        <input lang={t.lang} value={d.text} onChange={set('text')} required maxLength={200} disabled={!!sent}
          autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </label>
      <div className="field">
        <span>Say it</span>
        <Recorder take={take} onTake={setTake} publish={publish} onPublish={setPublish} />
      </div>
      <details>
        <summary>Add details</summary>
        <label className="field"><span>Written pronunciation</span><input value={d.pronunciation} onChange={set('pronunciation')} maxLength={200} /></label>
        <label className="field"><span>Dialect or region</span><input list="dialects" value={d.dialect} onChange={set('dialect')} maxLength={60} /></label>
        <datalist id="dialects">{DIALECTS[t.lang].map((x) => <option key={x} value={x} />)}</datalist>
        {t.pos === 'noun' && <label className="field"><span>Noun class</span><input value={d.nounClass} onChange={set('nounClass')} maxLength={20} placeholder="For example 9 or 1/2" /></label>}
        <label className="field"><span>Note for the other translators</span><textarea value={d.note} onChange={set('note')} maxLength={1000} /></label>
      </details>
      {sent && error && <p className="hint">Your translation is saved. Only the recording still has to be sent.</p>}
      <Problem>{error}</Problem>
      <div className="actions">
        <button className="main" disabled={busy || !d.text.trim()}>{busy ? 'Sending…' : sent ? 'Send recording' : 'Send answer'}</button>
        {!sent && <button type="button" disabled={busy} onClick={() => run(async () => { await api.rpc('skip_task', { p_task: t.id }); store.remove(key); onNext() })}>Skip this word</button>}
      </div>
    </form>
  )
}

const Details = ({ a }: { a: Answer }) => {
  const bits = [a.dialect, a.nounClass && `class ${a.nounClass}`, a.pronunciation && `said “${a.pronunciation}”`, a.note].filter(Boolean)
  return bits.length ? <p className="hint">{bits.join('. ')}</p> : null
}

const Talk = ({ t }: { t: Task }) => t.comments.length ? (
  <section className="talk">
    <h2>What people said</h2>
    {t.comments.map((c, i) => <p key={i}><b>{c.mine ? 'You' : c.who ? `Translator ${c.who}` : 'Checker'}</b> {c.body}</p>)}
  </section>
) : null

/** Agents' ideas, kept apart from people's answers and never counted with them. */
function Suggestions({ t, onUse }: { t: Task; onUse?: (text: string) => void }) {
  if (!t.suggestions.length) return null
  return (
    <section className="ai">
      <h2>{onUse ? 'AI suggestions' : 'AI agents suggested something different'}</h2>
      <p className="hint">Written by a machine and often wrong. They don't count as an answer.</p>
      <ul className="rows">
        {t.suggestions.map((s) => (
          <li key={s.text}><p><b lang={t.lang}>{s.text}</b>{s.note && <> <small>{s.note}</small></>}</p>
            {onUse && <button type="button" onClick={() => onUse(s.text)} aria-label={`Use ${s.text}`}>Use this</button>}</li>
        ))}
      </ul>
    </section>
  )
}

function Compare({ t, update, reload }: Step) {
  const { api } = useApp()
  const { busy, error, run } = useAction()
  const mine = t.answers.find((a) => a.mine)!
  const groups = [...new Set(t.answers.flatMap((a) => a.supports))].map((norm) => ({
    norm, answers: t.answers.filter((a) => a.norm === norm), people: t.answers.filter((a) => a.supports.includes(norm)).length,
  })).sort((a, b) => b.people - a.people)
  const [main, setMain] = useState(mine.norm)
  const [other, setOther] = useState('')
  const [also, setAlso] = useState<string[]>(mine.supports.filter((s) => s !== mine.norm))
  const [comment, setComment] = useState('')
  const group = groups.find((g) => g.norm === main)
  const alone = main === '' || (group?.answers.every((a) => a.mine) && !t.answers.some((a) => !a.mine && a.supports.includes(main)))

  return (
    <form onSubmit={(e) => {
      e.preventDefault()
      void run(async () => {
        try {
          update(await api.rpc<Task>('respond', {
            p_task: t.id, p_text: main ? (group!.answers[0]?.text ?? main) : other, p_also: also.filter((x) => x !== main), p_comment: comment || null,
          }))
        } catch (err) { if (/moved on/.test((err as Error).message)) reload(); throw err }
      })
    }}>
      <p className="lead">The answers differ. Pick the one you now think is best, and tick any others that are also correct.</p>
      <fieldset className="choices">
        <legend className="sr">Best answer</legend>
        {groups.map((g) => (
          <div key={g.norm} className={`choice ${main === g.norm ? 'picked' : ''}`}>
            <label>
              <input type="radio" name="main" checked={main === g.norm} onChange={() => setMain(g.norm)} />
              <strong lang={t.lang}>{g.answers[0]?.text ?? g.norm}</strong>
              <Chevrons done={g.people} of={Math.max(3, g.people)} label={`${g.people} ${g.people === 1 ? 'person says' : 'people say'} this is correct`} />
            </label>
            {g.answers.map((a) => <Details key={a.who} a={a} />)}
            {main !== g.norm && (
              <label className="tick">
                <input type="checkbox" checked={also.includes(g.norm)} onChange={(e) => setAlso(e.target.checked ? [...also, g.norm] : also.filter((x) => x !== g.norm))} />
                <span>Also correct</span>
              </label>
            )}
          </div>
        ))}
        <div className={`choice ${main === '' ? 'picked' : ''}`}>
          <label><input type="radio" name="main" checked={main === ''} onChange={() => setMain('')} /> <span>Something else</span></label>
          {main === '' && <input aria-label="Your new answer" lang={t.lang} value={other} onChange={(e) => setOther(e.target.value)} maxLength={200} required />}
        </div>
      </fieldset>
      <Suggestions t={t} onUse={(text) => { setMain(''); setOther(text) }} />
      <Talk t={t} />
      <label className="field">
        <span>{alone ? 'Why is this right?' : 'Add an explanation (optional)'}</span>
        <textarea value={comment} onChange={(e) => setComment(e.target.value)} required={alone} maxLength={1000} />
      </label>
      <Problem>{error}</Problem>
      <div className="actions"><button className="main" disabled={busy}>{busy ? 'Sending…' : 'Send my choice'}</button></div>
    </form>
  )
}

/** Looks over a word this person did not work on. */
export function ReviewView({ r, onNext }: { r: Review; onNext: () => void }) {
  const { api, refreshMe } = useApp()
  const { busy, error, run } = useAction()
  const [voice, setVoice] = useState<boolean | null>(null)
  const [wrong, setWrong] = useState(false)
  const [reason, setReason] = useState('')
  const send = (ok: boolean) => run(async () => {
    await api.rpc('answer_review', { p_review: r.id, p_ok: ok, p_voice_ok: voice ?? true, p_reason: ok ? null : reason })
    refreshMe()
    onNext()
  })
  return (
    <article>
      <Word t={r} />
      <p className="lead">Is this translation correct?</p>
      <p className="result" lang={r.lang}>{r.text}</p>
      {r.path && <Listen clip={{ path: r.path }} n={1} verdict={voice} onVerdict={setVoice} />}
      <p className="hint">Read it carefully. Some of these checks contain mistakes we already know about.</p>
      {wrong ? (
        <form onSubmit={(e) => { e.preventDefault(); void send(false) }}>
          <label className="field"><span>What is wrong?</span><textarea value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={1000} /></label>
          <Problem>{error}</Problem>
          <div className="actions"><button className="main bad" disabled={busy}>Send</button><button type="button" onClick={() => setWrong(false)}>Cancel</button></div>
        </form>
      ) : (
        <>
          <Problem>{error}</Problem>
          <div className="actions">
            <button className="main" disabled={busy || (!!r.path && voice === null)} onClick={() => send(true)}>Translation is correct</button>
            <button disabled={busy} onClick={() => setWrong(true)}>Something is wrong</button>
          </div>
        </>
      )}
    </article>
  )
}

function Listen({ clip, n, verdict, onVerdict }: { clip: Pick<Clip, 'path'>; n: number; verdict: boolean | null; onVerdict: (v: boolean) => void }) {
  const { api } = useApp()
  const { data: url, error } = useLoad(() => api.clipUrl(clip.path), [api, clip.path])
  const [heard, setHeard] = useState(verdict !== null)
  return (
    <div className="listen">
      <audio controls src={url} onPlay={() => setHeard(true)} aria-label={`Recording ${n}`} />
      <Problem>{error}</Problem>
      <div className="pair" role="group" aria-label={`Recording ${n}`}>
        <button type="button" disabled={!heard} aria-pressed={verdict === true} onClick={() => onVerdict(true)}>Clear and correct</button>
        <button type="button" disabled={!heard} aria-pressed={verdict === false} onClick={() => onVerdict(false)}>Not right</button>
      </div>
      {!heard && <p className="hint">Listen first, then choose.</p>}
    </div>
  )
}

function Check(props: Step) {
  const todo = props.t.candidates.find((c) => c.mine && !c.accepted && (!c.confirmedByMe || c.recordings.some((r) => !r.mine && r.myVerdict === null)))
  return todo ? <CheckOne key={todo.norm} c={todo} {...props} /> : null
}

function CheckOne({ t, c, update, reload }: Step & { c: Candidate }) {
  const { api } = useApp()
  const { busy, error, run } = useAction()
  const clips = c.recordings.filter((r) => !r.mine)
  const [voice, setVoice] = useState<Record<number, boolean>>(() => Object.fromEntries(clips.filter((r) => r.myVerdict !== null).map((r) => [r.id, r.myVerdict!])))
  const [wrong, setWrong] = useState(false)
  const [reason, setReason] = useState('')
  const send = (ok: boolean) => run(async () => {
    try {
      update(await api.rpc<Task>('cross_check', { p_task: t.id, p_text: c.text, p_ok: ok, p_voice: ok ? voice : {}, p_reason: ok ? null : reason }))
    } catch (err) { if (/moved on|replaced|settled/.test((err as Error).message)) reload(); throw err }
  })
  return (
    <section>
      <p className="lead">{c.people} people agree on this. Check it once more before it goes into the dictionary.</p>
      <p className="result" lang={t.lang}>{c.text}</p>
      <Chevrons done={c.confirmed} label={`${c.confirmed} of 3 people have approved it`} />
      {t.answers.filter((a) => a.norm === c.norm).map((a) => <Details key={a.who} a={a} />)}
      {clips.map((r, i) => <Listen key={r.id} clip={r} n={i + 1} verdict={voice[r.id] ?? null} onVerdict={(v) => setVoice({ ...voice, [r.id]: v })} />)}
      {!clips.length && <p className="hint">Nobody else has recorded this yet. You can approve the text now.</p>}
      <Suggestions t={t} />
      <Talk t={t} />
      {wrong ? (
        <form onSubmit={(e) => { e.preventDefault(); void send(false) }}>
          <label className="field"><span>What is wrong?</span><textarea value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={1000} /></label>
          <Problem>{error}</Problem>
          <div className="actions"><button className="main bad" disabled={busy}>Send back for discussion</button><button type="button" onClick={() => setWrong(false)}>Cancel</button></div>
        </form>
      ) : (
        <>
          <Problem>{error}</Problem>
          <div className="actions">
            <button className="main" disabled={busy || clips.some((r) => voice[r.id] === undefined)} onClick={() => send(true)}>{busy ? 'Sending…' : 'Approve translation'}</button>
            {!c.confirmedByMe && <button disabled={busy} onClick={() => setWrong(true)}>Something is wrong</button>}
          </div>
        </>
      )}
    </section>
  )
}

function RecordMissing({ t, update }: Step) {
  const sendClip = useSendClip()
  const { busy, error, run } = useAction()
  const [take, setTake] = useState<Take | null>(null)
  const [publish, setPublish] = useState(false)
  const c = t.candidates.find((x) => x.mine && !x.accepted && x.needsRecording)
  if (!c) return null
  return (
    <section>
      <p className="lead">The text is agreed. It still needs a clear recording.</p>
      <p className="result" lang={t.lang}>{c.text}</p>
      <Recorder take={take} onTake={setTake} publish={publish} onPublish={setPublish} />
      <Problem>{error}</Problem>
      <div className="actions"><button className="main" disabled={!take || busy} onClick={() => run(async () => { update(await sendClip(t.id, c.text, take!, publish)); setTake(null) })}>{busy ? 'Sending…' : 'Send recording'}</button></div>
    </section>
  )
}

function Status({ t, onNext, onHome }: { t: Task; update: (t: Task) => void; onNext: () => void; onHome: () => void }) {
  const accepted = t.candidates.filter((c) => c.accepted)
  const mine = t.answers.find((a) => a.mine)
  return (
    <section>
      {t.state === 'accepted' ? (
        <>{accepted.map((c) => <p key={c.norm} className="result ok" lang={t.lang}>{c.text}</p>)}
          <Chevrons done={3} label="Approved by 3 people" />
          <p className="lead">Accepted. It is now in the dictionary.</p></>
      ) : (
        <><p className="result" lang={t.lang}>{mine?.text}</p>
          {t.state === 'answering' && <Chevrons done={t.answered} of={t.needed} label={`${t.answered} of ${t.needed} people have answered`} />}
          <p className="lead">{{
            answering: 'Sent. Other answers stay hidden until enough people have replied.',
            comparing: 'Sent. Waiting for the others to compare the answers.',
            cross_checking: t.awaitingTrusted ? 'All three of you agree. A trusted translator will take a last look.' : 'Done for now. Waiting for the others to check it.',
            stuck: 'People could not agree, so a language lead will give advice.',
          }[t.state]}</p></>
      )}
      <Talk t={t} />
      <div className="actions"><button className="main" onClick={onNext}>Next word</button><button onClick={onHome}>Home</button></div>
    </section>
  )
}
