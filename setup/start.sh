#!/usr/bin/env bash
# One setup for the Mockgram test kit. The same command on a Mac and in a cloud session:
#
#   bash setup/start.sh               start everything (safe to run again: it skips what already runs)
#   bash setup/start.sh status        show where it runs, its ports, and what answers
#   bash setup/start.sh ports         show the ports it would use now (changes nothing)
#   bash setup/start.sh stop          stop only what this script started (data is kept)
#   bash setup/start.sh stop --wipe   stop, and also delete the kit's Docker boxes and data
#
# Usually you do not type it: it starts by itself when Claude opens the kit folder (Mac or cloud,
# see .claude/settings.json and setup/auto-start.mjs), or with a double-click on "Start Kit.command"
# on a Mac.
#
# It sees by itself where it runs:
#   Mac    uses Docker Desktop or OrbStack (opens it when it is closed). It never installs anything.
#   Cloud  (Linux) starts Docker by itself, and adds Node 24 when the machine has an older Node.
#
# Ports: it starts from the normal ones: Mockgram 4010, fake files 4011, server 3100, worker 9190,
# website 5174, Postgres 5432, Redis 6379. When something else already uses a port (for example your
# own test copy, or your normal Postgres on a Mac), that port moves up by 20 (4010 → 4030 → 4050 …).
# So it never touches what already runs on the machine. The ports are saved in setup/kit.env and
# used again next time. To pick ports yourself, set them:  API_PORT=3300 WEB_PORT=5184 bash setup/start.sh
#
# What "start" does:
#   1. Clones (first time) or pulls the newest magnozy-be and magnozy-fe into APPS_DIR (default: a
#      qa-apps folder NEXT TO the kit). Branch: BE_BRANCH / FE_BRANCH (default main).
#   2. Node, pnpm, and pnpm install in both copies (HUSKY=0: no git hooks are installed there).
#   3. Docker on, ports chosen, the kit's own Postgres + Redis (setup/docker-compose.yml).
#   4. Settings for the kit's copies only (setup/be.env.example → qa-apps/magnozy-be/.env.local).
#   5. Starts: fake files, Mockgram, magnozy-be test copy server + worker (Sentry off), website.
#   6. Checks that every part answers.
#   7. Mockgram setup: connects the Mockgram account and makes the base automations (skips what is
#      there). Then it prints READY. KIT_SKIP_SETUP=1 leaves this step out.
#
# Other settings (environment variables, all optional):
#   APPS_DIR (../qa-apps)  BE_BRANCH / FE_BRANCH (main)  BE_REPO / FE_REPO (from the kit's own git remote)
#   KIT_NAME magnozy-kit (Docker project + box names)
set -euo pipefail

KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPS_DIR="${APPS_DIR:-$(dirname "$KIT")/qa-apps}"
BE_BRANCH="${BE_BRANCH:-main}"
FE_BRANCH="${FE_BRANCH:-main}"
KIT_NAME="${KIT_NAME:-magnozy-kit}"
KIT_ENV="$KIT/setup/kit.env"  # ports + places, made at start (not saved in git)
RUN="$KIT/.run"               # logs, process ids and the start state (not saved in git)
MARK="$APPS_DIR/.made-by-mockgram-test-kit"
OLD_MARK="$APPS_DIR/.made-by-magnozy-test-kit" # made by the kit's first branch: still accepted
export PATH="$HOME/.local/bin:$PATH"

# Colours only on a screen (the auto-start writes to a log file).
if [[ -t 1 ]]; then B=$'\033[1m' G=$'\033[32m' R=$'\033[31m' N=$'\033[0m'; else B='' G='' R='' N=''; fi
say() { printf '%s%s%s\n' "$B" "$*" "$N"; }
ok() { printf '  %s✓%s %s\n' "$G" "$N" "$*"; }
note() { printf '  · %s\n' "$*"; }
bad() { printf '  %s✗%s %s\n' "$R" "$N" "$*" >&2; }
die() { bad "$*"; exit 1; }
plain() { if [[ -t 1 ]]; then cat; else sed $'s/\033\\[[0-9;]*m//g'; fi; } # no colour codes in log files

# ---- Where it runs -----------------------------------------------------------------------------
case "$(uname -s)" in
  Darwin) PLACE=mac; PLACE_NAME="Mac" ;;
  Linux) PLACE=cloud; PLACE_NAME="cloud session (Linux)" ;;
  *) die "This kit runs on a Mac or in a cloud session (Linux)." ;;
esac
[[ "$PLACE" == cloud && -d /opt/node24/bin ]] && export PATH="/opt/node24/bin:$PATH"

# ---- Ports: what you set > what the last start saved > the normal ones --------------------------
PORT_KEYS="FAKE_PORT S3_PORT API_PORT WORKER_PORT WEB_PORT PG_PORT REDIS_PORT"
normal_port() {
  case "$1" in
    FAKE_PORT) echo 4010 ;; S3_PORT) echo 4011 ;; API_PORT) echo 3100 ;; WORKER_PORT) echo 9190 ;;
    WEB_PORT) echo 5174 ;; PG_PORT) echo 5432 ;; REDIS_PORT) echo 6379 ;;
  esac
}
GIVEN=" "
for k in $PORT_KEYS; do [[ -n "${!k:-}" ]] && GIVEN="$GIVEN$k "; done
for k in $PORT_KEYS; do
  if [[ "$GIVEN" != *" $k "* && -f "$KIT_ENV" ]]; then
    v="$(sed -n "s/^export $k=\([0-9][0-9]*\)$/\1/p" "$KIT_ENV" | tail -n 1)"
    [[ -n "$v" ]] && printf -v "$k" '%s' "$v"
  fi
  [[ -n "${!k:-}" ]] || printf -v "$k" '%s' "$(normal_port "$k")"
done

# The kit's own git remote decides how to reach GitHub (https in a cloud session, ssh or https on a Mac).
origin="$(git -C "$KIT" remote get-url origin 2>/dev/null || echo 'https://github.com/albetrios/magnozy-be.git')"
case "$origin" in
  *magnozy-be*) fe_guess="${origin%magnozy-be*}magnozy-fe${origin##*magnozy-be}" ;;
  *) origin='https://github.com/albetrios/magnozy-be.git'; fe_guess='https://github.com/albetrios/magnozy-fe.git' ;;
esac
BE_REPO="${BE_REPO:-$origin}"
FE_REPO="${FE_REPO:-$fe_guess}"
BE_DIR="$APPS_DIR/magnozy-be"
FE_DIR="$APPS_DIR/magnozy-fe"

host_network() { [[ "$(cat "${DOCKERD_AGENT_MODE_FILE:-/tmp/dockerd-agent-mode}" 2>/dev/null || true)" == restricted* ]]; }

compose() {
  local files=(-f "$KIT/setup/docker-compose.yml")
  host_network && files+=(-f "$KIT/setup/docker-compose.host-network.yml")
  KIT_NAME="$KIT_NAME" PG_PORT="$PG_PORT" REDIS_PORT="$REDIS_PORT" docker compose -p "$KIT_NAME" "${files[@]}" "$@"
}

# True when something listens on the port (IPv4 or IPv6).
# Mac: lsof. Linux: ss when it is there (some Linux machines have a small lsof that ignores the
# port and always "finds" something). Both: a test connection as the last check.
port_busy() {
  if [[ "$PLACE" == mac ]] && command -v lsof >/dev/null; then
    lsof -nP -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1 && return 0
  elif [[ "$PLACE" == cloud ]] && command -v ss >/dev/null; then
    [[ -n "$(ss -Hltn "( sport = :$1 )" 2>/dev/null)" ]] && return 0
  fi
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null || (exec 3<>"/dev/tcp/::1/$1") 2>/dev/null
}
pid_alive() { [[ -f "$RUN/$1.pid" ]] && kill -0 "$(cat "$RUN/$1.pid")" 2>/dev/null; }
box_running() { command -v docker >/dev/null && [[ -n "$(docker ps -q --filter "name=^${KIT_NAME}-$1$" 2>/dev/null)" ]]; }

# True when the kit itself holds this port (so it is not "busy by something else").
port_is_ours() { # $1 key
  case "$1" in
    FAKE_PORT) pid_alive fake ;; S3_PORT) pid_alive files ;; API_PORT | WORKER_PORT) pid_alive testcopy ;;
    WEB_PORT) pid_alive website ;; PG_PORT) box_running postgres ;; REDIS_PORT) box_running redis ;;
  esac
}

choose_ports() {
  local k p tries
  if host_network; then # this cloud Docker shares the machine's network: the boxes use 5432 / 6379
    PG_PORT=5432; REDIS_PORT=6379
    GIVEN="$GIVEN PG_PORT REDIS_PORT "
  fi
  for k in $PORT_KEYS; do
    p="${!k}"
    port_is_ours "$k" && continue
    port_busy "$p" || continue
    [[ "$GIVEN" == *" $k "* ]] && die "$k $p is busy (something else uses it). Pick another one, or leave it out and the script picks one."
    tries=0
    while port_busy "$p"; do
      p=$((p + 20)); tries=$((tries + 1))
      ((tries <= 10)) || die "no free port found for $k (tried up to $p)"
    done
    note "$k ${!k} is busy (something else uses it) → $p"
    printf -v "$k" '%s' "$p"
  done
}

write_kit_env() {
  cat >"$KIT_ENV" <<EOF
# Made by setup/start.sh on this machine ($PLACE_NAME). Not saved in git.
# Load it before running kit tools by hand:  source setup/kit.env
export PATH="/opt/node24/bin:\$HOME/.local/bin:\$PATH"
export FAKE_PORT=$FAKE_PORT
export S3_PORT=$S3_PORT
export API_PORT=$API_PORT
export WORKER_PORT=$WORKER_PORT
export WEB_PORT=$WEB_PORT
export PG_PORT=$PG_PORT
export REDIS_PORT=$REDIS_PORT
export MEEPZO_DIR="$BE_DIR"
export MAGNOZY_FE_DIR="$FE_DIR"
export MEEPZO_PG_CONTAINER="$KIT_NAME-postgres"
export MEEPZO_REDIS_CONTAINER="$KIT_NAME-redis"
export QA_BASE="http://localhost:$API_PORT"
export KIT_WEB_URL="http://localhost:$WEB_PORT"
export FAKE_URL="http://localhost:$FAKE_PORT"
export TI_PROOF_BASE="http://localhost:$FAKE_PORT/tests"
EOF
}

# Answers with any HTTP status (curl), within $2 seconds.
wait_http() { # $1 url, $2 seconds, $3 name, $4 log name
  local i
  for ((i = 0; i < $2; i++)); do
    if curl -s -o /dev/null -m 3 "$1"; then ok "$3 answers ($1)"; return 0; fi
    if [[ -n "${4:-}" ]] && ! pid_alive "$4"; then bad "$3 stopped. Last lines of $RUN/logs/$4.log:"; tail -n 25 "$RUN/logs/$4.log" >&2 || true; return 1; fi
    sleep 1
  done
  bad "$3 did not answer in $2 s ($1). Log: $RUN/logs/${4:-?}.log"
  return 1
}

# Starts a command in the background in its own process group, so "stop" can end it and its children.
start_bg() { # $1 name, $2 port, $3 folder, rest: command
  local name="$1" port="$2" dir="$3"
  shift 3
  if pid_alive "$name"; then ok "$name already runs (pid $(cat "$RUN/$name.pid"))"; return 0; fi
  if port_busy "$port"; then die "port $port is busy (something else uses it). Run again: the script then picks a free one."; fi
  mkdir -p "$RUN/logs"
  set -m
  (cd "$dir" && exec nohup "$@" >"$RUN/logs/$name.log" 2>&1 </dev/null) &
  echo $! >"$RUN/$name.pid"
  set +m
  ok "$name started (pid $(cat "$RUN/$name.pid"), log $RUN/logs/$name.log)"
}

stop_one() { # $1 name
  local pid
  if pid_alive "$1"; then
    pid="$(cat "$RUN/$1.pid")"
    kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
    for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
    kill -KILL -- "-$pid" 2>/dev/null || true
    ok "$1 stopped (pid $pid)"
  fi
  rm -f "$RUN/$1.pid"
}

# One start at a time: .run/start.lock holds the pid of the start that runs now.
# .run/state says how the last start ended: starting / ready / failed (status shows it).
start_pid() { # prints the pid of a start that runs now (nothing when none)
  local p
  p="$(cat "$RUN/start.lock/pid" 2>/dev/null || true)"
  [[ -n "$p" ]] && kill -0 "$p" 2>/dev/null && echo "$p"
  return 0
}
set_state() { mkdir -p "$RUN" && echo "$1 $(date '+%Y-%m-%d %H:%M:%S')" >"$RUN/state"; }
take_lock() {
  local p
  mkdir -p "$RUN"
  p="$(start_pid)"
  [[ -z "$p" ]] || die "Another start runs already (pid $p). Its log: .run/logs/start.log. Check: bash setup/start.sh status"
  rm -rf "$RUN/start.lock"
  mkdir "$RUN/start.lock" || die "could not take the start lock ($RUN/start.lock)"
  echo $$ >"$RUN/start.lock/pid"
  set_state starting
  trap 'rc=$?; rm -rf "$RUN/start.lock"; ((rc == 0)) || set_state failed' EXIT
}

node_ok() { # Node 24.15 or newer
  command -v node >/dev/null || return 1
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>24||(a===24&&b>=15)?0:1)'
}

docker_on() {
  command -v docker >/dev/null || die "docker is missing. $([[ $PLACE == mac ]] && echo 'Install Docker Desktop or OrbStack, then run again.')"
  docker info >/dev/null 2>&1 && return 0
  if [[ "$PLACE" == mac ]]; then
    local app=""
    [[ -d /Applications/OrbStack.app ]] && app=OrbStack
    [[ -z "$app" && -d /Applications/Docker.app ]] && app=Docker
    [[ -n "$app" ]] || die "Docker is not running. Start Docker Desktop or OrbStack, then run again."
    note "Docker is closed: opening $app …"
    open -ga "$app"
    for _ in $(seq 1 90); do docker info >/dev/null 2>&1 && return 0; sleep 2; done
    die "Docker did not start in 3 minutes. Open $app yourself, then run again."
  fi
  bash "$BE_DIR/tooling/setup/agent/ensure-docker-daemon.sh" || die "Docker is not running and could not be started."
}

do_status() {
  local name url
  local p state
  say "Mockgram test kit on this $PLACE_NAME"
  [[ -f "$KIT_ENV" ]] || note "not started on this machine yet (no setup/kit.env): showing the normal ports"
  p="$(start_pid)"
  state="$(cat "$RUN/state" 2>/dev/null || true)"
  if [[ -n "$p" ]]; then note "a start runs now (pid $p): see .run/logs/start.log"
  elif [[ -n "$state" ]]; then note "last start: $state"; fi
  for pair in "fake files|http://127.0.0.1:$S3_PORT/" "Mockgram|http://localhost:$FAKE_PORT/test/state" \
    "server|http://localhost:$API_PORT/livez" "worker|http://127.0.0.1:$WORKER_PORT/livez" "website|http://localhost:$WEB_PORT/"; do
    name="${pair%%|*}"; url="${pair#*|}"
    if curl -s -o /dev/null -m 3 "$url"; then ok "$name answers ($url)"; else bad "$name does not answer ($url)"; fi
  done
  if box_running postgres; then ok "Postgres box $KIT_NAME-postgres runs (port $PG_PORT)"; else bad "Postgres box $KIT_NAME-postgres does not run"; fi
  if box_running redis; then ok "Redis box $KIT_NAME-redis runs (port $REDIS_PORT)"; else bad "Redis box $KIT_NAME-redis does not run"; fi
}

do_ports() {
  say "Ports for this $PLACE_NAME (nothing is started or changed)"
  choose_ports
  for k in $PORT_KEYS; do note "$k ${!k}"; done
}

do_stop() {
  local p
  say "Stopping what setup/start.sh started"
  p="$(start_pid)"
  if [[ -n "$p" ]]; then # a start still runs (for example the auto-start): end it first
    kill -TERM -- "-$p" 2>/dev/null || kill -TERM "$p" 2>/dev/null || true
    for _ in $(seq 1 20); do kill -0 "$p" 2>/dev/null || break; sleep 0.5; done
    rm -rf "$RUN/start.lock"
    set_state stopped
    ok "the start that was running stopped (pid $p)"
  fi
  for n in website testcopy fake files; do stop_one "$n"; done
  if [[ -f "$RUN/state" ]]; then set_state stopped; fi
  if command -v docker >/dev/null && docker info >/dev/null 2>&1; then
    if [[ "${1:-}" == "--wipe" ]]; then compose down -v >/dev/null 2>&1 && ok "Docker boxes $KIT_NAME-* and their data removed"
    else compose stop >/dev/null 2>&1 && ok "Docker boxes $KIT_NAME-* stopped (data kept)"; fi
  fi
}

get_copy() { # $1 repo, $2 branch, $3 folder
  if [[ -d "$3/.git" ]]; then
    if [[ -n "$(git -C "$3" status --porcelain --untracked-files=no)" ]]; then
      bad "$3 has changed files: not updating it (start with what is there)."
      return 0
    fi
    git -C "$3" fetch --depth 1 -q origin "$2" || die "could not get $2 of $(basename "$3")"
    git -C "$3" checkout -q -B "$2" FETCH_HEAD || die "could not switch $(basename "$3") to the newest $2"
    ok "$(basename "$3"): newest $2 ($(git -C "$3" rev-parse --short=8 HEAD))"
  else
    git clone -q --depth 1 --branch "$2" "$1" "$3" || die "could not clone $1 ($2)"
    ok "$(basename "$3"): cloned $2 ($(git -C "$3" rev-parse --short=8 HEAD))"
  fi
}

do_start() {
  take_lock
  say "Mockgram test kit — starting on this $PLACE_NAME ($(date '+%Y-%m-%d %H:%M:%S'))"

  say "1. App code (newest $BE_BRANCH / $FE_BRANCH)"
  command -v git >/dev/null || die "git is missing"
  command -v curl >/dev/null || die "curl is missing"
  if [[ -d "$APPS_DIR" && ! -f "$MARK" && ! -f "$OLD_MARK" && -n "$(ls -A "$APPS_DIR" 2>/dev/null)" ]]; then
    die "$APPS_DIR is not empty and was not made by the kit. Not touching it. Set APPS_DIR to a new folder."
  fi
  mkdir -p "$APPS_DIR" && touch "$MARK"
  get_copy "$BE_REPO" "$BE_BRANCH" "$BE_DIR"
  get_copy "$FE_REPO" "$FE_BRANCH" "$FE_DIR"

  say "2. Node, pnpm, packages"
  if ! node_ok; then
    if [[ "$PLACE" == cloud ]]; then
      # Cloud machines often have an older Node: magnozy-be's own installer puts 24 in /opt/node24
      # (needs nodejs.org in the cloud network list).
      NODE_INSTALL_PREFIX=/opt bash "$BE_DIR/tooling/setup/agent/install-node.sh" || true
      export PATH="/opt/node24/bin:$PATH"
    fi
    node_ok || die "Node $(node -v 2>/dev/null || echo 'none') is too old: magnozy-be needs 24.15 or newer.$([[ $PLACE == mac ]] && echo ' Update Node on your Mac, then run again.')"
  fi
  if ! command -v pnpm >/dev/null; then
    [[ "$PLACE" == mac ]] && die "pnpm is missing. Add it (corepack enable pnpm), then run again."
    corepack enable pnpm >/dev/null 2>&1 || npm install -g pnpm@12 >/dev/null 2>&1 || die "pnpm is missing and could not be added"
  fi
  ok "node $(node -v), pnpm $(pnpm -v)"
  (cd "$BE_DIR" && HUSKY=0 pnpm install --frozen-lockfile --reporter=silent) || die "pnpm install failed in $BE_DIR"
  ok "magnozy-be packages ready"
  (cd "$FE_DIR" && HUSKY=0 pnpm install --frozen-lockfile --reporter=silent) || die "pnpm install failed in $FE_DIR"
  ok "magnozy-fe packages ready"

  say "3. Docker and ports"
  docker_on
  ok "Docker runs"
  choose_ports
  write_kit_env
  ok "ports: Mockgram $FAKE_PORT, files $S3_PORT, server $API_PORT, worker $WORKER_PORT, website $WEB_PORT, Postgres $PG_PORT, Redis $REDIS_PORT (saved in setup/kit.env)"
  compose up -d --wait >/dev/null 2>&1 || compose up -d --wait
  ok "Postgres ($KIT_NAME-postgres, $PG_PORT) and Redis ($KIT_NAME-redis, $REDIS_PORT) are healthy"

  say "4. Settings (kit copies only)"
  MEEPZO_DIR="$BE_DIR" PG_PORT="$PG_PORT" REDIS_PORT="$REDIS_PORT" API_PORT="$API_PORT" WORKER_PORT="$WORKER_PORT" \
    WEB_PORT="$WEB_PORT" FAKE_PORT="$FAKE_PORT" S3_PORT="$S3_PORT" KIT_NAME="$KIT_NAME" \
    node "$KIT/setup/prepare-env.mjs" | sed 's/^/  /'
  # The test database + the app's database logins, in the kit's Postgres box only (see setup/db-logins.mjs).
  (cd "$BE_DIR" && MEEPZO_DIR="$BE_DIR" KIT_DIR="$KIT" KIT_NAME="$KIT_NAME" PG_PORT="$PG_PORT" \
    pnpm exec tsx "$KIT/setup/db-logins.mjs" 2>&1 | { grep -v '^{' || true; } | sed 's/^/  /') || die "test database step failed (see above)"
  ok "test database ready, app logins on ($KIT_NAME-postgres)"

  say "5. Start"
  export MEEPZO_DIR="$BE_DIR" MEEPZO_PG_CONTAINER="$KIT_NAME-postgres" MEEPZO_REDIS_CONTAINER="$KIT_NAME-redis"
  start_bg files "$S3_PORT" "$KIT/mockgram" node tools/s3-local.mjs --port "$S3_PORT"
  start_bg fake "$FAKE_PORT" "$KIT/mockgram" node server.js
  # The test copy prepares its database (create + migrate) first, then runs server + worker.
  # Sentry off: SENTRY_DSN is removed (an empty value is refused by magnozy-be).
  start_bg testcopy "$API_PORT" "$KIT/mockgram" env -u SENTRY_DSN node start-meepzo.js
  start_bg website "$WEB_PORT" "$FE_DIR" env DEV_API_URL="http://localhost:$API_PORT" VITE_SENTRY_DSN= \
    pnpm dev --port "$WEB_PORT" --strictPort

  say "6. Check"
  local fail=0
  wait_http "http://127.0.0.1:$S3_PORT/" 30 "fake files" files || fail=1
  wait_http "http://localhost:$FAKE_PORT/test/state" 30 "Mockgram" fake || fail=1
  wait_http "http://localhost:$API_PORT/livez" 600 "magnozy-be server (test copy)" testcopy || fail=1
  wait_http "http://127.0.0.1:$WORKER_PORT/livez" 180 "magnozy-be worker (test copy)" testcopy || fail=1
  wait_http "http://localhost:$WEB_PORT/" 120 "website" website || fail=1
  if ((fail)); then bad "Not everything answers. See the logs in $RUN/logs/"; exit 1; fi
  ok "all parts answer"

  say "7. Mockgram setup (account + base automations)"
  if [[ "${KIT_SKIP_SETUP:-0}" == 1 ]]; then
    note "left out (KIT_SKIP_SETUP=1). Run it later: (cd mockgram && node setup.js)"
  else
    # Safe to run again: it skips what is already there. It reads the ports from mockgram/.env.
    (cd "$KIT/mockgram" && node setup.js) 2>&1 | sed 's/^/  /' | plain ||
      die "Mockgram setup failed (see above). Run it again: (cd mockgram && node setup.js)"
  fi

  set_state ready
  say "READY — the Mockgram test kit runs on this $PLACE_NAME."
  echo "  Website:  http://localhost:$WEB_PORT  (sign in as demo@example.com, the code fills itself in)"
  echo "  Mockgram: http://localhost:$FAKE_PORT"
  echo "  Run a test: source setup/kit.env && node mockgram/tools/run-cases.mjs S-HOOK-01"
  echo "  Status: bash setup/start.sh status    Stop: bash setup/start.sh stop"
}

case "${1:-start}" in
  start) do_start ;;
  stop) do_stop "${2:-}" ;;
  status) do_status ;;
  ports) do_ports ;;
  *) echo "Use: bash setup/start.sh [start|status|ports|stop [--wipe]]"; exit 1 ;;
esac
