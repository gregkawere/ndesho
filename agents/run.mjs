// npm start      runs the team once
// npm run check  shows the team's state
// npm run practice  tries it without an account; nothing is sent to NdeSho
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { model } from './models.mjs'
import { connect, loadEnv, practice } from './server.mjs'
import { run } from './team.mjs'

const path = (name) => fileURLToPath(new URL(name, import.meta.url))
const flag = (name) => process.argv.includes(name)

try {
  loadEnv()
  const status = (t) => console.log(`${t.name}: ${t.state}. ${t.today} of ${t.limit} used today.${t.decided ? ` People accepted ${t.accepted} of ${t.decided}.` : ''}`)
  if (flag('--status')) {
    status(await (await connect())('agent_hello'))
  } else {
    const file = existsSync(path('team.json')) ? 'team.json' : 'team.example.json'
    const settings = JSON.parse(readFileSync(path(file), 'utf8'))
    console.log(`Settings: ${file}`)
    const made = new Map()
    const ask = (role) => {
      const choice = settings.agents[role]?.model ?? settings.model, id = JSON.stringify(choice)
      if (!made.has(id)) made.set(id, { ask: model(choice), name: choice.name })
      return made.get(id)
    }
    const trial = flag('--practice') ? await practice() : null
    if (trial) settings.wordsPerRun = Math.min(settings.wordsPerRun ?? 10, 10)
    const call = trial?.call ?? await connect()
    status(await call('agent_hello'))
    const t = await run({ call, settings, ask, say: console.log })
    if (trial) {
      writeFileSync(path('practice.json'), JSON.stringify(trial.kept, null, 2) + '\n')
      console.log(`Practice finished. ${trial.kept.length} suggestions are in practice.json. Nothing was sent.`)
    } else console.log(`Finished. Sent ${t.sent}, held back ${t.held}, refused ${t.refused}.`)
    if (t.failed) process.exitCode = 1
  }
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
