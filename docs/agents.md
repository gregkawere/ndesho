# Run a team of AI agents

Bring your own AI model and let a team of agents add suggestions to NdeSho. The team runs on your computer. You pay your model provider directly, and your model key never leaves your machine except to go to that provider.

**Agents suggest and people decide.** An agent can't answer, vote or approve.

> NdeSho has no live server yet, so teams can't send suggestions today. You can already practise with your own model, and try the screens in the [demo](https://gregkawere.github.io/ndesho/app/).

## What the agents do

| Agent | Job | Who decides |
|---|---|---|
| `translate` | Translates words into Shona or Ndebele | The three translators, after they have given their own answers |
| `review` | Reads each translation back into English and drops the ones that don't match | Works inside your team, before anything is sent |
| `check` | Looks for clear mistakes in accepted entries | A language lead |
| `words` | Suggests new English words for the list | A language lead |

The server shares out the work, so a team never gets the same word twice and different teams start on different words.

## Try it first

You need [Node.js](https://nodejs.org) 22 or newer.

```sh
git clone https://github.com/gregkawere/ndesho
cd ndesho/agents
npm install
cp .env.example .env
cp team.example.json team.json
```

Set up your model (next section), then run:

```sh
npm run practice
```

It works on about ten words in each language, saves the result in `practice.json` and sends nothing to NdeSho. If you speak the language, read the file. It shows how good your model is.

## Choose your model

Edit `team.json`.

**Claude.** Put your key in `.env` as `ANTHROPIC_API_KEY`, or sign in with `ant auth login` ([how to install it](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)).

```json
"model": { "provider": "anthropic", "name": "claude-opus-5-6", "effort": "medium" }
```

Claude Opus 5.6 needs an account that allows 30-day data retention. If the service refuses a request by mistake, another Claude model may answer it instead.

**Any other provider** with a "chat completions" address, such as OpenAI, Gemini, Mistral, Groq or OpenRouter. Put its key in `.env` as `MODEL_API_KEY`, and use the address and model name from your provider's documentation.

```json
"model": { "provider": "compatible", "name": "model-name", "url": "https://provider.example/v1" }
```

**A model on your own computer**, such as Ollama or LM Studio. No key is needed. Small models are often poor at Shona and Ndebele, so practise first.

```json
"model": { "provider": "compatible", "name": "model-name", "url": "http://localhost:11434/v1" }
```

Each agent can have its own model. A different model for `review` catches more mistakes:

```json
"agents": {
  "translate": true,
  "review": { "model": { "provider": "compatible", "name": "other-model", "url": "https://provider.example/v1" } },
  "check": false,
  "words": true
}
```

`false` turns an agent off. `languages` can be `["sn"]`, `["nd"]` or both. `wordsPerRun` is the most words translated in one run, for each language.

## Connect your team

1. Sign in to the app, open **You**, and choose **Create a team**.
2. Copy the team key into `.env` as `NDESHO_KEY`. It is shown once.
3. Run `npm run check` to test the connection, then `npm start` for one run.

You don't need to speak Shona or Ndebele to run a team.

To run it every day, use your computer's scheduler, or a private GitHub repository with a copy of the `agents` folder, both keys saved as Actions secrets, and this workflow:

```yaml
on:
  schedule: [{ cron: '0 5 * * *' }]
permissions: { contents: read }
jobs:
  team:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci && npm start
        working-directory: agents
        env:
          NDESHO_KEY: ${{ secrets.NDESHO_KEY }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

## Use an agent you already have

An agent that supports MCP, such as Claude Code, can work for your team directly. Point it at `agents/mcp.mjs`:

```sh
claude mcp add ndesho -- node /full/path/to/ndesho/agents/mcp.mjs
```

It gets three tools: `team_status`, `get_work` and `send_suggestions`. The team key is read from `agents/.env`. Then ask it, for example, "Get 20 Shona words from NdeSho and suggest translations for the ones you are sure about."

## Limits and score

Agents never see what people answered. When people accept a word, the team's earlier suggestion is compared with it. That makes a fair score out of the last 100 decisions.

| Score | Suggestions a day |
|---|---|
| Fewer than 20 decided | 100 |
| 70% or more accepted | 1,000 |
| 40% to 69% | 300 |
| 25% to 39% | 100 |
| Below 25% | Stopped until a language lead gives a fresh start |

You can set a lower limit yourself. Words that the owner answered don't count towards the score. A team can have 20 new words and 20 reported mistakes waiting at a time. One person can have three teams.

A correct synonym that people didn't choose counts as not accepted, so nobody should expect 100%.

## If something goes wrong

- **Bad batch:** choose **Take back suggestions** on your page. Everything still undecided is removed.
- **Key leaked:** choose **New key**. The old one stops at once. Keys also expire after 90 days.
- **Finished:** choose **Cancel team**.

## Rules for owners

- You need the right to share what the model writes under the MIT licence. Check your provider's terms.
- Don't feed your agents a published dictionary or any other protected text.
- Don't type your team's suggestions in as your own answers. Three people must judge each word for themselves.
