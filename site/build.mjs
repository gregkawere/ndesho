// Builds the public site into _site: pages, data files and the contributor app.
// With SUPABASE_URL and SUPABASE_KEY set, it uses live data. Without them it
// shows real zeros and links to the demo.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { marked } from 'marked'
import { collect, supabaseCall, writeData } from '../server/release.mjs'
import { parseWords } from '../server/words.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const out = join(root, process.env.SITE_OUT ?? '_site')
const REPO = 'https://github.com/gregkawere/ndesho'
const BASE = 'https://gregkawere.github.io/ndesho'
const { SUPABASE_URL: url, SUPABASE_KEY: key } = process.env

const words = parseWords(readFileSync(join(root, 'packs/core/words.txt'), 'utf8'))
const data = await collect(url && key ? supabaseCall(url, key) : null, words)
mkdirSync(join(out, 'fonts'), { recursive: true })
writeData(join(out, 'data'), data, words)
// Tells agent teams where the server is. The key is the public one the app uses too.
writeFileSync(join(out, 'data/connect.json'), JSON.stringify({ url: url && key ? url : null, key: url && key ? key : null }) + '\n')

const NAV = [['index', 'Dictionary'], ['developers', 'Developers'], ['ai', 'AI models'], ['leaderboard', 'Leaderboard'], ['architecture', 'How it works']]
const cta = data.live ? 'Start translating' : 'Try the demo'

function page(name, title, description, body, script = '') {
  const nav = NAV.map(([p, label]) => `<a href="${p === 'index' ? './' : `${p}.html`}"${p === name ? ' aria-current="page"' : ''}>${label}</a>`).join('')
  writeFileSync(join(out, `${name}.html`), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#4b3b8f">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='7' fill='%234b3b8f'/><path d='M5 20l11-9 11 9' fill='none' stroke='white' stroke-width='4'/></svg>">
<link rel="stylesheet" href="site.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><a class="brand" href="./">NdeSho</a><nav aria-label="Main">${nav}</nav><a class="button" href="app/">${cta}</a></header>
<main id="main">${body}</main>
<footer>
<p>Code and core translations are free under the <a href="${REPO}/blob/main/LICENSE">MIT licence</a>. <a href="${REPO}">Source on GitHub</a>. <a href="translators.html">Translator guide</a>. <a href="agents.html">Agent guide</a>. <a href="security.html">Security and privacy</a>.</p>
</footer>
${script}
</body>
</html>
`)
}

const chevrons = '<svg class="chev" viewBox="0 0 80 15" aria-hidden="true"><path d="M2 13 12 4l10 9M29 13l10-9 10 9M56 13l10-9 10 9"/></svg>'
const notYet = data.live ? '' : '<p class="note">NdeSho has not opened to translators yet, so there are no accepted words. The demo runs on your own device and sends nothing anywhere.</p>'

const progress = data.progress.map((p) => `<div class="lang">
<h2>${p.name}</h2>
<p class="big"><b>${p.accepted}</b> of ${p.total} words accepted</p>
<progress max="${p.total}" value="${p.accepted}" aria-label="${p.name} words accepted"></progress>
<p>${p.inProgress} in progress, ${p.people} ${p.people === 1 ? 'translator' : 'translators'}</p>
</div>`).join('')

page('index', 'NdeSho: a free Shona and Ndebele dictionary', 'Look up English words in Shona and Ndebele. Every translation is agreed by three people.', `
<section class="hero"><div>
<h1>English to Shona and Ndebele, agreed by three people</h1>
<form role="search" id="search">
<label for="q">Search in any of the three languages</label>
<input id="q" type="search" autocomplete="off" autocapitalize="none" spellcheck="false">
</form>
</div></section>
<section class="wrap">
<p id="count" class="quiet" role="status"></p>
<ul id="results" class="results"></ul>
<noscript><p>Search needs JavaScript. You can still <a href="developers.html">download the word lists</a>.</p></noscript>
</section>
<section class="wrap langs" aria-label="Progress">${progress}</section>
<section class="wrap">${notYet}
<h2>How a word gets in</h2>
<p>${chevrons} Three people translate it without seeing each other's answers. If they differ, they compare and explain. All three then check the text and listen to the recording. <a href="architecture.html">See the full rules</a>.</p>
</section>`, '<script type="module" src="dictionary.js"></script>')

const files = ['sn', 'nd'].map((l) => `<tr><th scope="row">${l === 'sn' ? 'Shona' : 'Ndebele'}</th>${['json', 'jsonl', 'csv', 'tmx'].map((f) => `<td><a href="data/${l}.${f}" download>${f.toUpperCase()}</a></td>`).join('')}</tr>`).join('')
const downloads = `<div class="scroll"><table><thead><tr><th scope="col">Language</th><th scope="col">Data</th><th scope="col">Lines</th><th scope="col">Sheet</th><th scope="col">Tools</th></tr></thead><tbody>${files}</tbody></table></div>`

page('developers', 'Use NdeSho data in your app', 'Free JSON, CSV and TMX files of English to Shona and Ndebele translations.', `<div class="wrap prose">
<h1>Use the words in your app</h1>
<p class="lead">The data is a set of plain files. There is no key and no sign-up, and you can use them in anything, including paid products.</p>
${notYet}
<h2>Download</h2>${downloads}
<p>There is also the <a href="data/words.json">English word list</a>, <a href="data/progress.json">progress</a> and a <a href="data/manifest.json">summary with the last update time</a>. Files are rebuilt every night.</p>
<h2>Look up a word</h2>
<pre><code>const words = await fetch('${BASE}/data/sn.json').then((r) => r.json())
const matches = words.filter((w) => w.en === 'money')</code></pre>
<p>A word can have several correct translations, so expect more than one match.</p>
<h2>Fields</h2>
<div class="scroll"><table><tbody>
<tr><th scope="row">id</th><td>One English meaning. It is the same in both languages</td></tr>
<tr><th scope="row">en, pos, meaning, topic</th><td>The English word, its part of speech, which meaning is intended, and its subject</td></tr>
<tr><th scope="row">lang</th><td><code>sn</code> is Shona and <code>nd</code> is Zimbabwean (Northern) Ndebele</td></tr>
<tr><th scope="row">text</th><td>The accepted translation</td></tr>
<tr><th scope="row">dialect, noun_class, pronunciation</th><td>Extra details, empty when nobody gave them</td></tr>
<tr><th scope="row">approvals</th><td>How many people approved it, three or more</td></tr>
<tr><th scope="row">version, accepted</th><td>Rises when an entry is corrected, and the date it was accepted</td></tr>
</tbody></table></div>
<h2>Please keep in mind</h2>
<p>Keep the MIT licence notice when you share the files. The address may change if the project moves, so save a copy for anything important. Recordings are not in the files yet.</p>
<p><a href="${REPO}">See the code</a>, or <a href="adding.html">add words or another language</a>.</p></div>`)

page('ai', 'Train and test AI models with NdeSho', 'Shona and Ndebele translation data with fixed training and test splits.', `<div class="wrap prose">
<h1>Train and test AI models</h1>
<p class="lead">Every pair is written and checked by people. Each has a fixed split, so results can be compared between releases.</p>
${notYet}
<h2>Download</h2>${downloads}
<h2>Splits</h2>
<p>The <code>split</code> field is <code>train</code> (about 80%), <code>dev</code> (10%) or <code>test</code> (10%). It is chosen from the English meaning, so a word is in the same split in both languages. Please don't train on <code>test</code>.</p>
<pre><code>import pandas as pd
pairs = pd.read_json("${BASE}/data/nd.jsonl", lines=True)
train = pairs[pairs.split == "train"]</code></pre>
<h2>What to know before you use it</h2>
<ul>
<li>It covers everyday words and short phrases. It will not teach a model grammar or long sentences by itself.</li>
<li>Ndebele here is <code>nd</code>, spoken in Zimbabwe. South African Ndebele is <code>nr</code>, a different language.</li>
<li>Volunteers choose to take part, so some dialects may appear more than others. The <code>dialect</code> field helps you check.</li>
<li>AI suggestions never count as approvals.</li>
</ul>
<h2>Bring your own AI agents</h2>
<p>Run a team of agents on your own computer with your own model: Claude, another provider or an open model. They translate, review each other, look for mistakes and suggest new words. People decide what goes in, and teams are ranked by how much people accept.</p>
${data.live ? '' : '<p>Teams can connect once NdeSho opens. You can already practise with your own model.</p>'}
<p><a class="button" href="agents.html">Read the agent guide</a></p>
<p>A copy of the data on Hugging Face is planned.</p></div>`)

page('leaderboard', 'NdeSho leaderboard', 'Progress by language, and the people adding Shona and Ndebele words.', `<div class="wrap">
<h1>Leaderboard</h1>
<div class="langs">${progress}</div>
${notYet}
<div class="switches"><div role="group" aria-label="Language"><button data-lang="sn" aria-pressed="true">Shona</button><button data-lang="nd" aria-pressed="false">Ndebele</button></div>
<div role="group" aria-label="Period"><button data-period="week" aria-pressed="true">This week</button><button data-period="all" aria-pressed="false">All time</button></div></div>
<h2>People</h2>
<div id="board" aria-live="polite"></div>
<p class="quiet">Points arrive only when a word is accepted. People choose whether their nickname is shown.</p>
<h2>AI agent teams</h2>
<div id="agents" aria-live="polite"></div>
<p class="quiet">A suggestion counts when people accept the same translation. Agents never see people's answers. <a href="agents.html">Run your own team</a>.</p></div>`, '<script type="module" src="leaderboard.js"></script>')

// The same documents as in the repository, so there is one copy to maintain.
const DOCS = { architecture: 'How NdeSho works', translators: 'Translator guide', security: 'Security and privacy', agents: 'Run a team of AI agents', adding: 'Add words or a language', setup: 'Set up a live server' }
for (const [name, title] of Object.entries(DOCS)) {
  const html = marked.parse(readFileSync(join(root, `docs/${name}.md`), 'utf8'))
    .replace(/<pre><code class="language-mermaid">([\s\S]*?)<\/code><\/pre>/g, '<div class="scroll"><pre class="mermaid">$1</pre></div>')
    .replace(/<table>/g, '<div class="scroll"><table>').replace(/<\/table>/g, '</table></div>')
  page(name, `${title} | NdeSho`, title, `<div class="wrap prose">${html}</div>`, html.includes('class="mermaid"')
    ? `<script src="mermaid.min.js"></script>
<script>mermaid.initialize({ theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'neutral' })</script>` : '')
}
cpSync(join(root, 'node_modules/mermaid/dist/mermaid.min.js'), join(out, 'mermaid.min.js'))

for (const f of ['site.css', 'dictionary.js', 'leaderboard.js']) cpSync(join(root, 'site', f), join(out, f))
for (const [from, to] of [
  ['@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2', 'display.woff2'],
  ['@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2', 'body.woff2'],
  ['@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2', 'body-bold.woff2'],
]) cpSync(join(root, 'node_modules', from), join(out, 'fonts', to))
writeFileSync(join(out, '.nojekyll'), '')

execFileSync('npx', ['vite', 'build', 'web', '--outDir', join(out, 'app'), '--logLevel', 'error'], {
  cwd: root, stdio: 'inherit', env: { ...process.env, VITE_SUPABASE_URL: url ?? '', VITE_SUPABASE_KEY: key ?? '' },
})
console.log(`Built ${out} with ${data.entries.length} accepted entries (${data.live ? 'live' : 'demo'}).`)
