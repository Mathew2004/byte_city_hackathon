# What we used

Everything the service depends on, every tool we used to build it, and where it runs.

## Runtime

| What | Why |
|---|---|
| **Node.js 24**, standard library only | `node:http` for the server, `node:test` for tests, built-in `fetch` for the LLM calls. No npm packages at all, so nothing to audit, nothing to break on install. |
| **In-memory state** | A night lives only as long as the grader is sending it events. No database. |
| **Docker** (`node:24-alpine`) | The same image is tested and run on the server. |

`package-lock.json` is committed even though it lists no dependencies, because the deploy runs
`npm ci`, which needs it.

## The LLM that compiles rule texts

The running service calls a model only to translate English rule texts into compiled rules.
Nothing else goes to the model: no events, no customer data.

| Setting | In production |
|---|---|
| Provider | OpenRouter (an Anthropic API key is also supported) |
| Primary model | Claude Haiku 5.5, low effort |
| Backup model | Claude Haiku 5.5, low effort (a second, independent call) |
| Fallback | our own deterministic parser, no model |

The API key lives only in `/etc/byte-city.env` on the server. It is never in the repository and
never written to a log. We confirmed from the production logs that the compiler starts with the
LLM enabled (`"llm":true`) and that no model call failed or was rejected during our test runs.

## AI tools we used while building

- **Claude Code** (Anthropic): reading the problem documents, planning, writing code and tests,
  setting up the deployment, and writing these documents.
- **ChatGPT** (OpenAI): an early summary of the problem and the first agent instructions.
- **Claude models through OpenRouter / the Anthropic API**: inside the running service, to
  translate rule texts (see above).

Every change was reviewed by a team member, and the code is kept small and commented so that we
can explain any line of it.

## Where it runs

- **URL:** https://byte-city.shirshen.me (`GET /health`, `POST /decide`).
- **Server:** our team VPS (Ubuntu 24.04). nginx terminates HTTPS with a Let's Encrypt certificate
  and forwards to one container on `127.0.0.1:3100`.
- **Deploying:** pushing to the `release` branch is the deploy. A systemd timer on the VPS checks
  `origin/release` every 30 seconds using the server's own GitHub key, runs `npm ci && npm test`
  in a clean container, builds the image, swaps the container and rolls back automatically if
  `/health` fails. No secrets or server addresses are stored on GitHub.
- **Freezing:** after the last deploy before the deadline we create
  `/var/lib/byte-city/freeze` on the VPS, which stops all further deploys. The container then
  runs untouched until the evaluation is over.

Why not a cloud platform: most free tiers sleep when idle or restart on their own, and many scale
to several instances. Any of those would lose or split the nights held in memory.

## Credits

- [Node.js](https://nodejs.org/) (MIT) and the official `node:24-alpine` image.
- [nginx](https://nginx.org/) and [Let's Encrypt](https://letsencrypt.org/) / certbot on the server.
- [OpenRouter](https://openrouter.ai/) and the [Anthropic API](https://docs.anthropic.com/) for
  model access.
- The problem statement, the rule language and the Night 0 data: Department of CSE, RUET
  (BYTE CITY AI Hackathon, CSE Fest 2K27).
