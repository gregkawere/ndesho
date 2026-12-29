// Prints SQL for the starter word list, or with --all everything a new Supabase project needs:
//   npm run --silent setup-sql > setup.sql
import { readFileSync } from 'node:fs'
import { parseWords, seedSql } from './words.mjs'
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
if (process.argv.includes('--all')) process.stdout.write(read('migrations/001_core.sql') + read('migrations/002_storage.sql') + read('migrations/003_release.sql') + read('migrations/004_trust.sql') + read('migrations/005_agents.sql'))
process.stdout.write(seedSql(parseWords(read('../packs/core/words.txt'))))
