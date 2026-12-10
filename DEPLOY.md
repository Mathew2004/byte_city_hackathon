# Deploying Night Watch

The service keeps every night in memory, so the hosting rules below are not optional.

## Must-haves

1. **Exactly one instance.** No autoscaling, no second replica, no multiple workers. Two
   instances would split a night's events between two memories.
2. **Never sleeps, never restarts.** Do not use a free tier that spins down when idle. A restart
   loses every night in progress.
3. **Public HTTPS URL** (not localhost, not a temporary tunnel).
4. **Online and unchanged from 10 Dec 10:00 PM until 14 Dec 10:00 PM** (Bangladesh time). Turn
   off auto-deploy from GitHub before the deadline; a redeploy after it scores zero.
5. Region close to Bangladesh if there is a choice (Singapore).

## Where it runs

The team VPS serves **https://byte-city.shirshen.me**. Pushing to the `release` branch deploys:
`deploy/deploy.sh` (run every 30 s by a systemd timer) runs `npm ci && npm test`, builds the
image, swaps the container and rolls back if `/health` fails. See
`docs/generated/0004-vps-deployment.md`.

Checklist for this setup:

- Put the LLM key in `/etc/byte-city.env` on the VPS (`ANTHROPIC_API_KEY=...`), then redeploy
  (`deploy.sh --force`) so the container picks it up.
- **Cloudflare:** set the DNS record to "DNS only" (grey cloud), or make sure Bot Fight Mode and
  WAF challenges are off. A challenge page answered to the grader fails every check.
- After the last deploy before 10:00 PM: `touch /var/lib/byte-city/freeze`, and do not push to
  `release` again. Every deploy restarts the process and wipes the nights in memory.
- The container must keep running until 14 Dec 10:00 PM: no reboots, no `docker restart`.

## Build and run

The Dockerfile needs nothing else:

```bash
docker build -t night-watch .
docker run -p 3000:3000 -e ANTHROPIC_API_KEY=... night-watch
```

Without Docker: Node 24 and `node src/server.js`. There is no `npm install` step.

## Environment variables

| Variable | Needed | Meaning |
|---|---|---|
| `PORT` | no (default 3000) | Port to listen on. Most hosts set it for you. |
| `ANTHROPIC_API_KEY` | one of these two | Translates rule texts with Claude (preferred). |
| `OPENROUTER_API_KEY` | one of these two | Same through OpenRouter. If both are set, this is the backup. |
| `LLM_MODEL_PRIMARY`, `LLM_MODEL_BACKUP` | no | Override the model names. Default: Claude Haiku 5.5 (low effort) for both. |
| `LLM_TIMEOUT_MS` | no | Per-call timeout for the LLM. |
| `LOG_LEVEL` | no (default `info`) | `debug`, `info`, `warn`, `error`. |

Set the key as a secret on the host. Never put it in the repository. Without any key the service
still runs, but rules are read by the weaker built-in parser and marks will be lost.

## Check after deploying

```bash
curl https://<host>/health            # {"status":"ok"}
node tools/replay.js https://<host> problem_set/Night_Watch_Night_0.json TEST-$(date +%s)
```

The replay must print every check as passed. Always pass a made-up session id (third argument)
when testing the deployed service, and restart the service once after the last test so the grader
starts with empty memory. The startup log line `listening` shows `"llm": true` when a key was found.
