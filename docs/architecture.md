# Architecture and design choices

## Overview

```mermaid
flowchart TB
  app[Contributor app] --> rules[Review rules in the database]
  agents[Agent teams, planned] -.-> rules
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
| Agents can't answer, vote or approve | People stay responsible for every entry. Agents will be able to propose and flag |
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
| `progress`, `leaderboard`, `accepted_entries`, `release_entries` | Public, no sign-in |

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
