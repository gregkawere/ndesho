const get = (f) => fetch(`data/${f}.json`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json() })
const q = document.getElementById('q'), list = document.getElementById('results'), count = document.getElementById('count')
const LANGS = { sn: 'Shona', nd: 'Ndebele' }
const fold = (s) => s.normalize('NFC').toLowerCase().replace(/[’‘ʼ`]/g, "'").trim()
const el = (tag, text, attrs = {}) => Object.assign(document.createElement(tag), { textContent: text ?? '' }, attrs)

try {
  const [words, sn, nd] = await Promise.all(['words', 'sn', 'nd'].map(get))
  const found = new Map(words.map((w) => [w.id, { ...w, sn: [], nd: [] }]))
  for (const e of [...sn, ...nd]) {
    if (!found.has(e.id)) found.set(e.id, { ...e, sn: [], nd: [] })
    found.get(e.id)[e.lang].push(e)
  }
  const all = [...found.values()].map((w) => ({ ...w, key: fold(w.en), keys: [...w.sn, ...w.nd].map((e) => fold(e.text)) }))

  const rank = (w, s) => [w.key, ...w.keys].reduce((best, k) => Math.min(best, k === s ? 0 : k.startsWith(s) ? 1 : k.includes(s) ? 2 : 9), 9)
  const show = () => {
    const s = fold(q.value)
    const hits = s
      ? all.map((w) => [rank(w, s), w]).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0] || a[1].en.localeCompare(b[1].en)).map(([, w]) => w)
      : all.filter((w) => w.sn.length && w.nd.length).slice(0, 5)
    const shown = hits.slice(0, 30)
    count.textContent = !s ? `Search ${all.length} English words and phrases, such as rain, grandmother or thank you.`
      : hits.length > 30 ? `First 30 of ${hits.length} matches`
      : hits.length ? `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}` : 'No match. Try a simpler or related word.'
    list.replaceChildren(...shown.map((w) => {
      const li = el('li'), head = el('div', '', { className: 'en' })
      head.append(el('b', w.en), ' ', el('span', `${w.pos}, ${w.meaning}`))
      li.append(head)
      for (const lang of Object.keys(LANGS)) {
        const row = el('p')
        row.append(el('span', LANGS[lang], { className: 'tag' }), ' ')
        if (w[lang].length) w[lang].forEach((e, i) => row.append(i ? ', ' : '', el('strong', e.text, { lang }), e.dialect ? ` (${e.dialect})` : ''))
        else row.append(el('span', 'waiting for translators', { className: 'quiet' }))
        li.append(row)
      }
      return li
    }))
  }
  q.addEventListener('input', show)
  document.getElementById('search').addEventListener('submit', (e) => e.preventDefault())
  show()
} catch {
  count.textContent = 'The word list did not load. Check your connection and reload the page.'
}
