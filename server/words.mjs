// Reads packs/core/words.txt. Each "# topic part-of-speech" line starts a
// section; each other line is "headword|meaning".
export function parseWords(text) {
  const seen = new Map(), topics = new Map(), out = []
  let topic = '', pos = ''
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('# ')) {
      ;[, topic, pos] = line.match(/^# (\S+) (.+)$/)
      continue
    }
    const [headword, gloss, extra] = line.split('|')
    if (!headword || !gloss || extra !== undefined) throw new Error(`Bad line: ${line}`)
    const base = `${headword.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${pos.split(' ')[0]}`
    const n = (seen.get(base) ?? 0) + 1
    if (n > 1) throw new Error(`"${headword}" (${pos}) appears twice. Add a hint in brackets.`)
    seen.set(base, n)
    // Position inside its topic, so people get a mix of topics, not one long list.
    const rank = (topics.get(topic) ?? 0) + 1
    topics.set(topic, rank)
    out.push({ id: base, headword, pos, gloss, topic, priority: rank })
  }
  return out
}

const q = (s) => `'${String(s).replace(/'/g, "''")}'`
export function seedSql(words) {
  return `insert into concepts (id, headword, pos, gloss, topic, priority) values
${words.map((w) => `(${[w.id, w.headword, w.pos, w.gloss, w.topic].map(q).join(', ')}, ${w.priority})`).join(',\n')}
on conflict (id) do update set headword = excluded.headword, gloss = excluded.gloss, topic = excluded.topic, priority = excluded.priority;
insert into tasks (concept_id, lang) select c.id, l.code from concepts c cross join languages l on conflict do nothing;
`
}
