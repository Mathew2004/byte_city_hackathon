#!/usr/bin/env bash
# Pull-based continuous deployment of the `release` branch on the VPS.
#
# Run by byte-city-deploy.timer (every ~30 s). When origin/release has a new commit it:
#   1. checks it out in /opt/byte-city,
#   2. runs the unit tests in a throwaway node:24-alpine container (deploy only if green),
#   3. builds the production image byte-city:<sha>,
#   4. replaces the running container and waits for /health,
#   5. rolls back to the previous image if the new one is not healthy.
# Pull-based because the repository's GitHub secrets cannot be set from our account; the VPS
# already has read access to GitHub over SSH.
#
#   touch /var/lib/byte-city/freeze      stop deploying (e.g. after the contest deadline)
#   deploy.sh --force                    redeploy the current commit, even if it failed before
#   journalctl -u byte-city-deploy -f    deploy logs
#   docker logs -f byte-city             application logs (JSON lines)
set -euo pipefail

REPO=/opt/byte-city
BRANCH=release
NAME=byte-city
PORT=3100                       # host port, bound to 127.0.0.1 only; nginx proxies to it
STATE=/var/lib/byte-city
ENV_FILE=/etc/byte-city.env     # optional runtime secrets (e.g. an LLM API key), root-only

log() { echo "[deploy] $*"; }

run_container() {
  local image=$1 env_args=()
  [[ -f $ENV_FILE ]] && env_args=(--env-file "$ENV_FILE")
  # Let in-flight requests finish (the app shuts down gracefully within 10 s).
  docker stop -t 15 "$NAME" >/dev/null 2>&1 || true
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker run -d --name "$NAME" --restart unless-stopped \
    -p "127.0.0.1:$PORT:3000" \
    --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
    --memory 1g \
    --log-driver json-file --log-opt max-size=50m --log-opt max-file=10 \
    -e LOG_LEVEL=info "${env_args[@]}" \
    "$image" >/dev/null
}

wait_healthy() {
  for _ in $(seq 1 30); do
    curl -fsS --max-time 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

main() {
  mkdir -p "$STATE"
  exec 9>"$STATE/deploy.lock"
  flock -n 9 || { log "another deploy is running"; exit 0; }
  if [[ -e $STATE/freeze ]]; then exit 0; fi

  cd "$REPO"
  git fetch --quiet origin "$BRANCH"
  local target current failed
  target=$(git rev-parse "origin/$BRANCH")
  current=$(cat "$STATE/deployed" 2>/dev/null || true)
  failed=$(cat "$STATE/failed" 2>/dev/null || true)
  if [[ ${1:-} != --force ]]; then
    [[ $target == "$current" ]] && exit 0
    [[ $target == "$failed" ]] && exit 0   # do not rebuild a broken commit every 30 s
  fi
  log "deploying ${target:0:12} (running: ${current:0:12})"
  git checkout --quiet --force --detach "$target"

  log "running unit tests"
  if ! docker run --rm -v "$REPO":/src:ro -v byte-city-npm-cache:/root/.npm node:24-alpine \
      sh -euc 'cp -r /src /work && cd /work && npm ci --no-audit --no-fund --loglevel=error && npm test'; then
    echo "$target" >"$STATE/failed"
    log "tests failed, keeping the running version"
    exit 1
  fi

  local image="$NAME:${target:0:12}"
  log "building $image"
  docker build --quiet --label app="$NAME" --tag "$image" "$REPO" >/dev/null

  local previous
  previous=$(docker inspect --format '{{.Config.Image}}' "$NAME" 2>/dev/null || true)
  run_container "$image"
  if ! wait_healthy; then
    log "new version is not healthy; last log lines:"
    docker logs --tail 30 "$NAME" 2>&1 || true
    echo "$target" >"$STATE/failed"
    if [[ -n $previous ]]; then
      log "rolling back to $previous"
      run_container "$previous"
      wait_healthy || log "rollback is not healthy either"
    fi
    exit 1
  fi

  echo "$target" >"$STATE/deployed"
  rm -f "$STATE/failed"
  log "live: $image"
  # Keep the three newest images for manual rollback (docker image ls lists newest first).
  docker image ls "$NAME" --format '{{.Repository}}:{{.Tag}}' | tail -n +4 | xargs -r docker rmi >/dev/null 2>&1 || true
}

# Everything runs inside main, which bash parses completely before running: the script can then
# safely check out a new version of itself.
main "$@"
exit
