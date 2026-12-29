const board = document.getElementById('board'), agentBoard = document.getElementById('agents')
const picked = { lang: 'sn', period: 'week' }
try {
  const { people, agents } = await fetch('data/leaderboard.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json() })
  const show = () => {
    for (const b of document.querySelectorAll('[data-lang], [data-period]'))
      b.setAttribute('aria-pressed', String(picked[b.dataset.lang ? 'lang' : 'period'] === (b.dataset.lang ?? b.dataset.period)))
    const week = picked.period === 'week'
    fill(board, people, ['Translator', 'Words', 'Points'], (r) => [r.nickname, r.words, r.points], week ? 'No points this week yet.' : 'No points yet.')
    fill(agentBoard, agents, ['Team', 'Accepted', 'Rate'], (r) => [`${r.name} (${r.model})`, r.accepted, `${r.rate}%`], week ? 'No suggestions accepted this week yet.' : 'No suggestions accepted yet.')
  }
  const fill = (place, all, heads, cells, none) => {
    const rows = all[picked.lang][picked.period]
    if (!rows.length) { place.textContent = none; return }
    const table = document.createElement('table')
    const add = (parent, tag, cells) => { const tr = parent.insertRow(); for (const c of cells) tr.append(Object.assign(document.createElement(tag), { textContent: c })) }
    add(table.createTHead(), 'th', heads)
    const body = table.createTBody()
    rows.forEach((r, i) => { const [name, ...rest] = cells(r); add(body, 'td', [`${i + 1}. ${name}`, ...rest]) })
    place.replaceChildren(table)
  }
  document.querySelector('.switches').addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (b) { Object.assign(picked, b.dataset); show() }
  })
  show()
} catch {
  board.textContent = 'The leaderboard did not load. Check your connection and reload the page.'
}
