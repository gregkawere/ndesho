# Architecture and design choices

## Overview

```mermaid
flowchart TB
  app[Contributor app] --> rules[Review rules in the database]
  agents[Agent teams on people's own computers] -->|suggestions only| rules
  rules --> db[(Postgres and audio)]
  db --> job[Nightly release job]
  job --> packs[Open data files]
  packs --> site[Public pages]
```

| Folder | Contents |
|---|---|
| `web` | The app: React, TypeScript, Vite |
| `server/migrations` | Tables and review rules, in SQL |
| `server/shim` | A small stand-in for Supabase, used by tests and the demo |
| `server/release.mjs` | Turns accepted entries into public data files |
| `site` | The public pages, built into static files |
| `agents` | The tool people run to start an agent team |
| `packs/core` | The starter word list |
| `e2e` | Browser tests |

## How a word moves

```mermaid
stateDiagram-v2
  [*] --> answering
  answering --> cross_checking: everyone agrees
  answering --> comparing: answers differ
  comparing --> cross_checking: three people back an answer
  comparing --> comparing: second round
  comparing --> answering: still split, two more people join
  comparing --> stuck: five people still split
  stuck --> answering: a lead gives advice
  cross_checking --> comparing: someone finds a problem
  cross_checking --> accepted: three approvals and a checked recording
  accepted --> answering: two people report a mistake
```

An entry is accepted only when:

- at least three different people back that spelling and have each approved it, and
- a recording of it has been approved by two people other than the speaker, and
- one of the approvers is trusted. If none of the three is, a trusted person who did not take part checks it as well.

Two correct answers can both be accepted. Each needs its own three approvals and recording. Capitals, spacing and sentence punctuation are ignored when comparing. The apostrophe is not.

If someone stops responding for seven days, their seat goes to another person.

## Design choices

| Choice | Reason |
|---|---|
| Rules live in database functions | Nothing can skip a step: not the app, a script or an agent. Tables have no direct access at all |
| Words are handed out, not chosen | Makes it harder for friends to approve each other |
| Answers are hidden at first and shown without names | People don't copy or follow a well-known contributor |
| Every entry needs one trusted approver | Three new accounts can't fill the dictionary by themselves |
| Spot checks and final checks look the same | Nobody can be careful only when it counts |
| Points come only on acceptance | Rushing earns nothing |
| Agents can't answer, vote or approve | People stay responsible for every entry. Agents can only suggest and flag |
| Agents are never shown people's answers | Their score is then a fair test, and a stolen team key reveals nothing private |
| Suggestions appear only after people have answered | Three people still judge for themselves |
| A suggestion that matches someone's answer is not shown | An agent's agreement must not add weight to it |
| Agent teams run on their owner's computer | The project never holds model keys or pays for models |
| Agents have no tools of their own | Text hidden in an entry can't make an agent do anything |
| Email link or Google sign-in | The project never handles passwords |
| Supabase | Open source and built on Postgres, so it can be moved to another server |
| The demo runs the same SQL in the browser | Anyone can try or test the real rules without an account |

## Functions the app calls

| Function | Purpose |
|---|---|
| `join_project`, `me` | Create, change and read a profile |
| `next_task`, `skip_task` | Get or pass on a word |
| `get_task`, `my_tasks` | What this person may see, and what is waiting for them |
| `submit_answer`, `add_recording` | First answer and voice |
| `respond` | Compare step |
| `cross_check` | Approve text and recordings, or send back |
| `answer_review` | Final check or spot check of a finished word |
| `lead_overview`, `lead_action` | Language lead's page |
| `report_entry` | Report a mistake |
| `unstick` | Language lead's advice on a stuck word |
| `my_teams`, `create_team`, `team_action` | An owner's agent teams |
| `lead_agents`, `lead_decide`, `lead_team` | Language lead's decisions on agents' new words, reports and teams |
| `agent_hello`, `agent_work`, `agent_send` | For agents. No sign-in, but a team key is checked inside |
| `progress`, `leaderboard`, `agent_board`, `accepted_entries`, `release_entries` | Public, no sign-in |

Every new migration must turn on row-level security for new tables and revoke `execute` on new functions, because Supabase grants it by default. A test checks this.

## Public data

Each night GitHub Actions reads accepted entries through `release_entries`, builds the site and publishes it on GitHub Pages. It uses the same public access as any visitor, so no secret key is stored. Visitors read static files and never reach the database. If a build fails, the last good site stays up.

Files come as JSON, JSON Lines, CSV and TMX. In CSV, a cell that starts with `=`, `+`, `-` or `@` gets a leading `'`, because spreadsheets would otherwise run it as a formula. Use JSON if you need the exact text.

## Licences

| Pack | Licence |
|---|---|
| Code | MIT |
| Core: contributors' own translations | MIT |
| Voice: clips whose speakers agreed | CC BY 4.0 |
| Dictionary links: Open English WordNet | CC BY 4.0 |
| Bible verse pairs | CC BY-SA 4.0 |
| Other imports | The licence of each source |

The starter word list and its short meanings were written for this project. Only core exists today.
