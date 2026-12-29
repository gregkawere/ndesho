const board = document.getElementById('board')
const picked = { lang: 'sn', period: 'week' }
try {
  const { people } = await fetch('data/leaderboard.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json() })
  const show = () => {
    for (const b of document.querySelectorAll('[data-lang], [data-period]'))
      b.setAttribute('aria-pressed', String(picked[b.dataset.lang ? 'lang' : 'period'] === (b.dataset.lang ?? b.dataset.period)))
    const rows = people[picked.lang][picked.period]
    if (!rows.length) {
      board.textContent = picked.period === 'week' ? 'No points this week yet.' : 'No points yet.'
      return
    }
    const table = document.createElement('table')
    const add = (parent, tag, cells) => { const tr = parent.insertRow(); for (const c of cells) tr.append(Object.assign(document.createElement(tag), { textContent: c })) }
    add(table.createTHead(), 'th', ['Translator', 'Words', 'Points'])
    const body = table.createTBody()
    rows.forEach((r, i) => add(body, 'td', [`${i + 1}. ${r.nickname}`, r.words, r.points]))
    board.replaceChildren(table)
  }
  document.querySelector('.switches').addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (b) { Object.assign(picked, b.dataset); show() }
  })
  show()
} catch {
  board.textContent = 'The leaderboard did not load. Check your connection and reload the page.'
}
