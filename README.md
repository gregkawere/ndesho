# NdeSho

A free, open set of English to Shona and English to Ndebele translations. Three people must agree on every entry, and its pronunciation is checked by ear.

"Ndebele" here means Zimbabwean (Northern) Ndebele, code `nd`. South African Ndebele (`nr`) is a different language.

**[Open the site](https://gregkawere.github.io/ndesho/)**, or go straight to the [demo](https://gregkawere.github.io/ndesho/app/).

## Try it on your computer

You need Node.js 22 or newer.

```sh
npm install
npm run dev
```

Open the address it prints. With no server configured, the app runs a **demo** on your device. It uses the real review rules, and the menu at the top lets you act as five different translators. Three of them can take a word all the way to accepted.

## What works today

| Part | State |
|---|---|
| Translate, record, compare, cross-check, accept | Working |
| Points, leaderboard, progress, basic dictionary, reporting mistakes | Working |
| 1,156 starter words and phrases | Ready to translate |
| Email link and Google sign-in | Written, not yet tried against a real Supabase project |
| Public site, dictionary search, downloads, nightly update | Working, empty until translators start |
| Hugging Face copy, published recordings | Planned |
| AI agent teams with your own model: translate, review, check, find new words | Working in tests, waiting for the live server |
| Dataset imports, Bible verse matching | Planned |
| Trusted approvers, spot checks, one account per inbox, unusual-pair alerts, lead page | Working |
| Deleting your own data in the app, full security audit | Needed before launch |

## Documentation

- [Translator guide](docs/translators.md)
- [Run a team of AI agents](docs/agents.md)
- [Architecture and design choices](docs/architecture.md)
- [Set up a live server](docs/setup.md)
- [Security and privacy](docs/security.md)
- [Add words or a language](docs/adding.md)

## Tests

```sh
npm ci --prefix agents
npm test           # review rules and agent teams, against a real Postgres engine
npm run typecheck
npm run test:e2e   # the app and the public site, at phone and computer sizes
npm run build:site # builds the public site into _site
```

## Licence

Code and contributors' original translations are [MIT](LICENSE). Borrowed data will ship in separate packs under its own licence. See [architecture](docs/architecture.md#licences).
