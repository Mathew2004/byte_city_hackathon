# 0004 VPS deployment: release branch, nginx, Let's Encrypt

Date: 2026-12-10

## Goal

Continuous deployment of the `release` branch to the team VPS, served at
https://byte-city.shirshen.me with nginx and a Let's Encrypt certificate. Code lives in `/opt/byte-city`.

## What changed

- `deploy/deploy.sh`: pull-based deployer (fetch `origin/release`, unit tests in
  `node:24-alpine`, `docker build`, container swap, `/health` check, rollback, keep 3 images,
  freeze file, `--force`).
- `deploy/byte-city-deploy.service` + `.timer`: run the deployer 30 s after each run finishes.
- `deploy/nginx-byte-city.conf`: HTTP to HTTPS redirect, ACME webroot, TLS, proxy to
  `127.0.0.1:3100`, `X-Request-Id: $request_id`, 30 s read timeout, `proxy_next_upstream off`,
  1 MB body limit, own access/error logs.
- `.github/workflows/ci.yml`: also runs on pushes to `release`.
- Branch `release` created from `main`. `AGENTS.md`: "Deployment (live)" section.

## On the VPS (Ubuntu 24.04, shared with other services)

- `/opt/byte-city`: clone of the repo over SSH (the server's existing GitHub key), detached at the
  deployed commit.
- `/var/lib/byte-city/`: `deployed`, `failed`, `deploy.lock`, optional `freeze`.
- `/etc/byte-city.env` (root, 600, empty): runtime secrets passed to the container.
- `/etc/systemd/system/byte-city-deploy.{service,timer}`, timer enabled.
- `/etc/nginx/sites-available/byte-city`, symlinked in `sites-enabled`.
- Certificate `byte-city.shirshen.me` (webroot `/var/www/letsencrypt`, like the other sites),
  renewed by the existing `certbot.timer`; the existing deploy hook reloads nginx.
- Container `byte-city`: `--restart unless-stopped`, `127.0.0.1:3100`, read-only, no
  capabilities, 1 GB memory limit, json-file logs capped at 10 × 50 MB.

## Decisions and trade-offs

- **Pull-based instead of GitHub Actions over SSH**: our GitHub account has push but not admin
  rights on the repository, so it cannot add Actions secrets or a self-hosted runner. The VPS
  already authenticates to GitHub. Cost: up to ~30 s delay, and the deploy gate is the VPS's own
  test run, not the Actions result.
- **Stop-then-start swap** (1-2 s gap) rather than blue/green: state is in memory, so any
  restart loses open nights anyway; simpler is safer.
- **Cloudflare** proxies the domain. HTTP reaches the origin (HTTP-01 works); HTTPS from
  Cloudflare to the origin works with the real certificate, so the SSL mode is not "Flexible".
- IPv6 listeners were not added; the server's other sites do not use them either.

## Tests

- First manual deploy: 136 unit tests passed in the container, image built, `/health` OK.
- `https://byte-city.shirshen.me/health` returns 200 `{"status":"ok"}` via Cloudflare with an
  `X-Request-Id`; `POST /decide` with bad JSON returns 400 `MALFORMED_JSON`; HTTP redirects to
  HTTPS; `certbot renew --dry-run` succeeds; `nginx -t` passes; other sites still respond.
- Automatic deploy verified by pushing this note to `release` (see the deploy journal).

## Follow-ups / known limits

- After the 22:00 deadline: `touch /var/lib/byte-city/freeze` (rules forbid redeploys; a
  redeploy also wipes in-memory nights).
- Cloudflare bot protection (Bot Fight Mode, WAF challenges) could block the grader's automated
  requests. Check it, or switch the DNS record to "DNS only".
- The server's GitHub key belongs to a personal account; a read-only deploy key needs repo admin.
- Disk on the VPS is about 80% used; the deployer keeps only the 3 newest `byte-city` images.
