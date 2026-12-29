import { useEffect, useState } from 'react'
import { type AgentRow, type Backend, type BoardRow, type Card, connect, type Entry, type Lang, LANGS, type Me, type Need, type Next, type Progress, type Review } from './api'
import { Lead } from './Lead'
import { Teams } from './Teams'
import { ReviewView, TaskView } from './TaskView'
import { Chevrons, Ctx, Problem, useAction, useApp, useLoad } from './ui'
import { store } from './store'

export function App() {
  const [api, setApi] = useState<Backend>()
  const [me, setMe] = useState<Me | null>()
  const [error, setError] = useState('')
  const [session, setSession] = useState(0)
  useEffect(() => { connect().then(setApi, (e) => setError(e.message)) }, [])
  useEffect(() => api?.onSession(() => { setMe(undefined); setSession((n) => n + 1) }), [api])
  const refreshMe = () => { if (api?.userId()) api.rpc<Me | null>('me').then((m) => { setMe(m); setError('') }, (e) => setError(e.message)) }
  useEffect(refreshMe, [api, session])

  return (
    <>
      <div className="frieze" aria-hidden="true" />
      {api?.demo && <DemoBar api={api} />}
      <main>
        {!api || (api.userId() && me === undefined) ? (error ? <Problem>{error}</Problem> : <p className="hint">Getting ready…</p>)
          : !api.userId() ? <SignIn api={api} />
          : !me ? <Join api={api} onDone={setMe} />
          : <Ctx.Provider value={{ api, me, refreshMe }}><Home key={api.userId()} /></Ctx.Provider>}
      </main>
    </>
  )
}

const DemoBar = ({ api }: { api: Backend }) => (
  <aside className="demo">
    <label>Demo on this device. You are
      <select value={api.userId()!} onChange={(e) => api.switchTo!(e.target.value)}>
        {api.demoPeople!.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  </aside>
)

function SignIn({ api }: { api: Backend }) {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const { busy, error, run } = useAction()
  return (
    <section className="intro">
      <p className="brand">NdeSho</p>
      <h1>A free Shona and Ndebele dictionary, built by its speakers.</h1>
      <p className="lead">Translate a word, say it aloud, and check each other's work. Three people must agree before a word goes in.</p>
      {sent ? <p className="lead" role="status">Check your email and open the sign-in link on this device.</p> : (
        <form onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.signInEmail!(email); setSent(true) }) }}>
          <label className="field"><span>Email</span><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
          <Problem>{error}</Problem>
          <div className="actions">
            <button className="main" disabled={busy}>Email me a sign-in link</button>
            <button type="button" disabled={busy} onClick={() => run(() => api.signInGoogle!())}>Sign in with Google</button>
          </div>
        </form>
      )}
    </section>
  )
}

function Join({ api, me, onDone }: { api: Backend; me?: Me; onDone: (me: Me) => void }) {
  const [nickname, setNickname] = useState(me?.nickname ?? '')
  const [langs, setLangs] = useState<Lang[]>(me?.langs ?? [])
  const [show, setShow] = useState(me?.showOnBoard ?? true)
  const [terms, setTerms] = useState(!!me)
  const { busy, error, run } = useAction()
  return (
    <form onSubmit={(e) => { e.preventDefault(); void run(async () => onDone(await api.rpc<Me>('join_project', { p_nickname: nickname, p_langs: langs, p_terms: terms, p_show: show }))) }}>
      <h1>{me ? 'Your profile' : 'Join NdeSho'}</h1>
      <label className="field"><span>Nickname</span><input value={nickname} onChange={(e) => setNickname(e.target.value)} required minLength={2} maxLength={30} /></label>
      <fieldset>
        <legend>Languages you speak well</legend>
        <p className="hint">Leave both empty if you only want to run AI agents.</p>
        {(Object.keys(LANGS) as Lang[]).map((l) => (
          <label key={l} className="tick"><input type="checkbox" checked={langs.includes(l)} onChange={(e) => setLangs(e.target.checked ? [...langs, l] : langs.filter((x) => x !== l))} /><span>{LANGS[l]}</span></label>
        ))}
      </fieldset>
      <label className="tick"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /><span>Show my nickname on the leaderboard</span></label>
      {!me && <label className="tick"><input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} required />
        <span>I am 18 or older. My translations are my own work, not copied from a dictionary, and may be shared with everyone under the MIT licence.</span></label>}
      <Problem>{error}</Problem>
      <div className="actions"><button className="main" disabled={busy}>{me ? 'Save profile' : 'Join'}</button></div>
    </form>
  )
}

type Tab = 'home' | 'words' | 'board' | 'you' | 'lead'
const TABS: [Tab, string][] = [['home', 'Translate'], ['words', 'Dictionary'], ['board', 'Leaderboard'], ['you', 'You']]

function Home() {
  const { me } = useApp()
  const [tab, setTab] = useState<Tab>('home')
  const [task, setTask] = useState<number | null>(null)
  const [chosen, setLang] = useState<Lang>((store.get('lang') as Lang) ?? (me.langs.includes('sn') ? 'sn' : 'nd'))
  const lang = me.langs.includes(chosen) || !me.langs.length || (tab !== 'home' && tab !== 'lead') ? chosen : me.langs[0]
  const pick = (l: Lang) => { setLang(l); store.set('lang', l) }
  const [visit, setVisit] = useState(0) // tapping Translate again leaves an open review
  const go = (t: Tab) => { setTask(null); setTab(t); setVisit(visit + 1) }
  const langs = (Object.keys(LANGS) as Lang[]).filter((l) => (tab !== 'home' && tab !== 'lead') || me.langs.includes(l))
  return (
    <>
      <nav>
        {[...TABS, ...(me.isLead ? [['lead', 'Lead'] as [Tab, string]] : [])].map(([t, label]) => <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => go(t)}>{label}</button>)}
      </nav>
      {!task && tab !== 'you' && langs.length > 1 && (
        <div className="langs" role="group" aria-label="Language">
          {langs.map((l) => <button key={l} aria-pressed={l === lang} onClick={() => pick(l)}>{LANGS[l]}</button>)}
        </div>
      )}
      {tab === 'home' && !me.langs.length ? <p className="lead">To translate, choose the languages you speak on the You page. Your AI agent teams are there too.</p> : tab === 'home' && <Translate key={visit} lang={lang} task={task} setTask={setTask} />}
      {tab === 'words' && <Words lang={lang} />}
      {tab === 'board' && <Board lang={lang} />}
      {tab === 'you' && <You />}
      {tab === 'lead' && <Lead key={lang} lang={lang} />}
    </>
  )
}

const NEEDS: Partial<Record<Need, string>> = { compare: 'Compare answers', check: 'Check and listen', record: 'Record it' }

function Translate({ lang, task, setTask }: { lang: Lang; task: number | null; setTask: (id: number | null) => void }) {
  const { api, me } = useApp()
  const { busy, error, run } = useAction()
  const [none, setNone] = useState(false)
  const [review, setReview] = useState<Review | null>(null)
  const tasks = useLoad(() => api.rpc<(Card & { need: Need; text: string })[]>('my_tasks'), [api, task])
  const progress = useLoad(() => api.rpc<Progress[]>('progress'), [api, task])
  const next = () => run(async () => {
    const card = await api.rpc<Next | null>('next_task', { p_lang: lang })
    setNone(!card)
    setReview(card?.kind === 'review' ? card : null)
    setTask(card?.kind === 'word' ? card.id : null)
  })
  if (review?.lang === lang) return <><Problem>{error}</Problem><ReviewView key={review.id} r={review} onNext={next} /></>
  if (task) return <><Problem>{error}</Problem><TaskView key={task} id={task} onNext={next} onHome={() => setTask(null)} /></>

  const here = tasks.data?.filter((t) => t.lang === lang) ?? []
  const waiting = here.filter((t) => NEEDS[t.need])
  const p = progress.data?.find((x) => x.lang === lang)
  return (
    <section>
      <h1>{waiting.length ? `${waiting.length} ${waiting.length === 1 ? 'word needs' : 'words need'} you` : `Hello, ${me.nickname}`}</h1>
      <Problem>{error || (!me.held && tasks.error)}</Problem>
      {waiting.length > 0 && (
        <ul className="list">
          {waiting.map((t) => <li key={t.id}><button onClick={() => setTask(t.id)}><b>{t.headword}</b><span>{NEEDS[t.need]}</span></button></li>)}
        </ul>
      )}
      {me.held && <Problem>Your account is paused until a language lead has looked at it. Reason: {me.held}.</Problem>}
      <div className="actions"><button className="main" disabled={busy || !!me.held} onClick={next}>{busy ? 'Finding a word…' : 'Translate a new word'}</button></div>
      {none && <p className="lead" role="status">There are no new {LANGS[lang]} words for you right now. Come back when others have answered.</p>}
      {p && (
        <div className="progress">
          <p><b>{p.accepted}</b> of {p.total} {p.name} words accepted. {p.inProgress} in progress.</p>
          <progress max={p.total} value={p.accepted} aria-label={`${p.name} words accepted`} />
        </div>
      )}
      {here.length > waiting.length && (
        <details>
          <summary>Your other words</summary>
          <ul className="list quiet">
            {here.filter((t) => !NEEDS[t.need]).map((t) => <li key={t.id}><button onClick={() => setTask(t.id)}><b>{t.headword}</b><span lang={t.lang}>{t.text}</span><em>{t.state === 'accepted' ? 'Accepted' : 'Waiting'}</em></button></li>)}
          </ul>
        </details>
      )}
    </section>
  )
}

function Words({ lang }: { lang: Lang }) {
  const { api } = useApp()
  const [q, setQ] = useState('')
  const [report, setReport] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const [told, setTold] = useState(false)
  const { busy, error, run } = useAction()
  const { data, error: loadError, reload } = useLoad(() => api.rpc<Entry[]>('accepted_entries', { p_lang: lang, p_query: q }), [api, lang, q])
  return (
    <section>
      <h1>{LANGS[lang]} dictionary</h1>
      <label className="field"><span>Search in English or {LANGS[lang]}</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <Problem>{loadError}</Problem>
      {told && <p className="hint" role="status">Thank you. If a second person reports it too, the word goes back for review.</p>}
      {data?.length === 0 && <p className="lead">{q ? 'No accepted word matches yet.' : 'No words are accepted yet. The first ones appear here once three people agree.'}</p>}
      <dl className="entries">
        {data?.map((e) => (
          <div key={e.id}>
            <dt>{e.en} <small>{e.pos}, {e.gloss}</small></dt>
            <dd><strong lang={lang}>{e.text}</strong> {e.dialect && <small>{e.dialect}</small>}
              {report === e.id ? (
                <form onSubmit={(ev) => { ev.preventDefault(); void run(async () => { await api.rpc('report_entry', { p_entry: e.id, p_reason: reason }); setReport(null); setReason(''); setTold(true); reload() }) }}>
                  <label className="field"><span>What is wrong?</span><textarea required minLength={3} value={reason} onChange={(ev) => setReason(ev.target.value)} /></label>
                  <Problem>{error}</Problem>
                  <div className="actions"><button className="main" disabled={busy}>Report word</button><button type="button" onClick={() => setReport(null)}>Cancel</button></div>
                </form>
              ) : <button className="link" onClick={() => setReport(e.id)} aria-label={`Report a mistake in ${e.en}`}>Report a mistake</button>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function Board({ lang }: { lang: Lang }) {
  const [days, setDays] = useState<number | null>(7)
  const [who, setWho] = useState<'people' | 'agents'>('people')
  return (
    <section>
      <h1>{LANGS[lang]} leaderboard</h1>
      <div className="langs" role="group" aria-label="Period">
        <button aria-pressed={days === 7} onClick={() => setDays(7)}>This week</button>
        <button aria-pressed={days === null} onClick={() => setDays(null)}>All time</button>
      </div>{' '}
      <div className="langs" role="group" aria-label="Who">
        <button aria-pressed={who === 'people'} onClick={() => setWho('people')}>People</button>
        <button aria-pressed={who === 'agents'} onClick={() => setWho('agents')}>AI agents</button>
      </div>
      {who === 'people' ? <PeopleBoard lang={lang} days={days} /> : <AgentBoard lang={lang} days={days} />}
    </section>
  )
}

type Shown = { lang: Lang; days: number | null }

function AgentBoard({ lang, days }: Shown) {
  const { api } = useApp()
  const { data, error } = useLoad(() => api.rpc<AgentRow[]>('agent_board', { p_lang: lang, p_days: days }), [api, lang, days])
  return (
    <>
      <Problem>{error}</Problem>
      {data?.length === 0 && <p className="lead">No suggestions accepted yet.</p>}
      {!!data?.length && (
        <table>
          <thead><tr><th>Team</th><th>Accepted</th><th>Rate</th></tr></thead>
          <tbody>{data.map((r, i) => <tr key={r.name}><td><span className="rank">{i + 1}</span>{r.name} <small>{r.model}</small></td><td>{r.accepted}</td><td>{r.rate}%</td></tr>)}</tbody>
        </table>
      )}
      <p className="hint">A suggestion counts when people accept the same translation. Agents never see people's answers.</p>
    </>
  )
}

function PeopleBoard({ lang, days }: Shown) {
  const { api } = useApp()
  const { data, error } = useLoad(() => api.rpc<BoardRow[]>('leaderboard', { p_lang: lang, p_days: days }), [api, lang, days])
  return (
    <>
      <Problem>{error}</Problem>
      {data?.length === 0 && <p className="lead">No points yet. Points arrive when a word is accepted.</p>}
      {!!data?.length && (
        <table>
          <thead><tr><th>Translator</th><th>Words</th><th>Points</th></tr></thead>
          <tbody>{data.map((r, i) => <tr key={r.nickname} className={r.me ? 'me' : ''}><td><span className="rank">{i + 1}</span>{r.nickname}</td><td>{r.words}</td><td>{r.points}</td></tr>)}</tbody>
        </table>
      )}
    </>
  )
}

function You() {
  const { api, me, refreshMe } = useApp()
  const [saved, setSaved] = useState(false)
  return (
    <section>
      <p className="points"><b>{me.points}</b> points <Chevrons done={3} label="" /></p>
      <Join api={api} me={me} onDone={() => { setSaved(true); refreshMe() }} />
      {saved && <p className="hint" role="status">Profile saved.</p>}
      <Teams />
      {!api.demo && <button onClick={() => api.signOut()}>Sign out</button>}
    </section>
  )
}
