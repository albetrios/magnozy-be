#!/usr/bin/env bash
# Starts Mockgram (the fake Instagram) and a TEST COPY of this magnozy-be repo, only when you ask.
# Nothing here runs by itself: not on commit, push, CI, `pnpm test`, or when a session opens.
#
#   pnpm mockgram:start            (= bash mockgram/setup/start.sh)       start (safe to run again)
#   pnpm mockgram:start --web      also start the website (magnozy-fe) on its own port
#   pnpm mockgram:status           show the ports and what answers
#   pnpm mockgram:stop             stop only what this script started (data is kept)
#   pnpm mockgram:stop --wipe      stop, and also delete Mockgram's Docker boxes and their data
#   bash mockgram/setup/start.sh ports   show the ports it would use now (changes nothing)
#
# Same command everywhere:
#   Mac            Docker Desktop or OrbStack (opens it when it is closed). It never installs anything.
#   Linux          a cloud session or a Linux PC: starts Docker when it can, adds Node 24 in a cloud session.
#   Windows        run it inside WSL 2 (Ubuntu), like Linux.
#
# What it tests: the magnozy-be code of THIS repo (your checkout, your branch), in a test copy:
#   - its own settings file mockgram/.run/app.env (from .env.example + safe test values). Your .env.local is
#     never written and none of its values is used.
#   - the COPY database magnozy_ti in Mockgram's own Postgres box (<KIT_NAME>-postgres) and its own Redis box
#     (<KIT_NAME>-redis). It refuses to start if any address points at another database (lib/env.js).
#   - its own ports: Mockgram 4010, fake files 4011, server 3100, worker 9190, website 5174, Postgres 5433,
#     Redis 6380. A busy port moves up by 20 (4010 → 4030 …), so what already runs is never touched.
#     The ports are saved in mockgram/setup/kit.env. To pick them yourself: API_PORT=3300 pnpm mockgram:start
#
# Steps of "start":
#   1. App code: this repo (no download). With --web: magnozy-fe (newest FE_BRANCH, default main) is cloned
#      into mockgram/.apps/magnozy-fe, or FE_DIR names a magnozy-fe checkout you already have.
#   2. Node 24.15+, pnpm, packages (pnpm install only when needed; HUSKY=0).
#   3. Docker on, ports chosen, Mockgram's own Postgres + Redis (setup/docker-compose.yml).
#   4. Settings (setup/prepare-env.mjs) + the copy database and its logins (setup/db-logins.mjs).
#   5. Starts: fake files, Mockgram, the test copy (server + worker, Sentry off), website with --web.
#   6. Checks that every part answers.
#   7. Mockgram setup: connects the Mockgram account and makes the base automations (skips what is there).
#      Then it prints READY. MOCKGRAM_SKIP_SETUP=1 leaves this step out.
#
# Settings (environment variables, all optional): the *_PORT values above, KIT_NAME (mockgram: Docker
# project + box names), FE_DIR, FE_BRANCH (main), FE_REPO (from this repo's own git remote), MOCKGRAM_WEB=1.
set -euo pipefail

MG="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" # the mockgram folder
REPO="$(cd "$MG/.." && pwd)"                          # the magnozy-be repo it tests
KIT_NAME="${KIT_NAME:-mockgram}"
KIT_ENV="$MG/setup/kit.env" # ports + places, made at start (not saved in git)
RUN="$MG/.run"              # logs, process ids, app.env and the start state (not saved in git)
FE_BRANCH="${FE_BRANCH:-main}"
export PATH="$HOME/.local/bin:$PATH"

# Colours only on a screen.
if [[ -t 1 ]]; then B=$'\033[1m' G=$'\033[32m' R=$'\033[31m' N=$'\033[0m'; else B='' G='' R='' N=''; fi
say() { printf '%s%s%s\n' "$B" "$*" "$N"; }
ok() { printf '  %s✓%s %s\n' "$G" "$N" "$*"; }
note() { printf '  · %s\n' "$*"; }
bad() { printf '  %s✗%s %s\n' "$R" "$N" "$*" >&2; }
die() { bad "$*"; exit 1; }

# ---- Where it runs -----------------------------------------------------------------------------
case "$(uname -s)" in
  Darwin) PLACE=mac; PLACE_NAME="Mac" ;;
  Linux)
    PLACE=linux
    if [[ "${CLAUDE_CODE_REMOTE:-}" == true ]]; then PLACE_NAME="cloud session (Linux)"; else PLACE_NAME="Linux machine"; fi
    grep -qi microsoft /proc/version 2>/dev/null && PLACE_NAME="Windows (WSL)"
    ;;
  *) die "Mockgram runs on a Mac or on Linux. On Windows, run it inside WSL 2 (Ubuntu)." ;;
esac
[[ "$PLACE" == linux && -d /opt/node24/bin ]] && export PATH="/opt/node24/bin:$PATH"

[[ -f "$REPO/package.json" ]] && grep -q '"name": "magnozy-be"' "$REPO/package.json" ||
  die "mockgram/ must sit inside the magnozy-be repo (no magnozy-be package.json at $REPO)."
[[ "$KIT_NAME" != magnozy-be ]] || die "KIT_NAME magnozy-be is the app's own Docker project. Use another name."

# --web (or MOCKGRAM_WEB=1): also start the website.
WEB="${MOCKGRAM_WEB:-0}"
for a in "$@"; do [[ "$a" == --web ]] && WEB=1; done

# ---- Ports: what you set > what the last start saved > the normal ones --------------------------
PORT_KEYS="FAKE_PORT S3_PORT API_PORT WORKER_PORT WEB_PORT PG_PORT REDIS_PORT"
normal_port() {
  case "$1" in
    FAKE_PORT) echo 4010 ;; S3_PORT) echo 4011 ;; API_PORT) echo 3100 ;; WORKER_PORT) echo 9190 ;;
    WEB_PORT) echo 5174 ;; PG_PORT) echo 5433 ;; REDIS_PORT) echo 6380 ;;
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

# The website copy: FE_DIR you give (used as it is) or Mockgram's own clone (kept up to date).
origin="$(git -C "$REPO" remote get-url origin 2>/dev/null || echo 'https://github.com/albetrios/magnozy-be.git')"
case "$origin" in
  *magnozy-be*) fe_guess="${origin%magnozy-be*}magnozy-fe${origin##*magnozy-be}" ;;
  *) fe_guess='https://github.com/albetrios/magnozy-fe.git' ;;
esac
FE_REPO="${FE_REPO:-$fe_guess}"
if [[ -n "${FE_DIR:-}" ]]; then FE_OWN=0; else FE_DIR="$MG/.apps/magnozy-fe"; FE_OWN=1; fi

host_network() { [[ "$(cat "${DOCKERD_AGENT_MODE_FILE:-/tmp/dockerd-agent-mode}" 2>/dev/null || true)" == restricted* ]]; }

compose() {
  local files=(-f "$MG/setup/docker-compose.yml")
  host_network && files+=(-f "$MG/setup/docker-compose.host-network.yml")
  KIT_NAME="$KIT_NAME" PG_PORT="$PG_PORT" REDIS_PORT="$REDIS_PORT" docker compose -p "$KIT_NAME" "${files[@]}" "$@"
}

# True when something listens on the port (IPv4 or IPv6).
# Mac: lsof. Linux: ss when it is there (some Linux machines have a small lsof that ignores the
# port and always "finds" something). Both: a test connection as the last check.
port_busy() {
  if [[ "$PLACE" == mac ]] && command -v lsof >/dev/null; then
    lsof -nP -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1 && return 0
  elif [[ "$PLACE" == linux ]] && command -v ss >/dev/null; then
    [[ -n "$(ss -Hltn "( sport = :$1 )" 2>/dev/null)" ]] && return 0
  fi
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null || (exec 3<>"/dev/tcp/::1/$1") 2>/dev/null
}
pid_alive() { [[ -f "$RUN/$1.pid" ]] && kill -0 "$(cat "$RUN/$1.pid")" 2>/dev/null; }
box_running() { command -v docker >/dev/null && [[ -n "$(docker ps -q --filter "name=^${KIT_NAME}-$1$" 2>/dev/null)" ]]; }

# True when Mockgram itself holds this port (so it is not "busy by something else").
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
    if [[ "$GIVEN" == *" $k "* ]]; then
      [[ "$k" == PG_PORT || "$k" == REDIS_PORT ]] && host_network &&
        die "$k $p is busy, and this cloud Docker can only use $p. Stop the app's own boxes first (pnpm compose:down), then run again."
      die "$k $p is busy (something else uses it). Pick another one, or leave it out and the script picks one."
    fi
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
# Made by mockgram/setup/start.sh on this machine ($PLACE_NAME). Not saved in git.
# Load it before running Mockgram tools by hand:  source mockgram/setup/kit.env
export PATH="/opt/node24/bin:\$HOME/.local/bin:\$PATH"
export FAKE_PORT=$FAKE_PORT
export S3_PORT=$S3_PORT
export API_PORT=$API_PORT
export WORKER_PORT=$WORKER_PORT
export WEB_PORT=$WEB_PORT
export PG_PORT=$PG_PORT
export REDIS_PORT=$REDIS_PORT
export MAGNOZY_DIR="$REPO"
export MAGNOZY_FE_DIR="$FE_DIR"
export MAGNOZY_PG_CONTAINER="$KIT_NAME-postgres"
export MAGNOZY_REDIS_CONTAINER="$KIT_NAME-redis"
export QA_BASE="http://localhost:$API_PORT"
export KIT_WEB_URL="http://localhost:$WEB_PORT"
export FAKE_URL="http://localhost:$FAKE_PORT"
export MOCKGRAM_URL="http://localhost:$FAKE_PORT"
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
  ok "$name started (pid $(cat "$RUN/$name.pid"), log mockgram/.run/logs/$name.log)"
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
  [[ -z "$p" ]] || die "Another start runs already (pid $p). Check: pnpm mockgram:status"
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
  command -v docker >/dev/null || die "docker is missing. $([[ $PLACE == mac ]] && echo 'Install Docker Desktop or OrbStack, then run again.' || echo 'Install Docker, then run again.')"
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
  # Linux: magnozy-be's own helper starts the Docker daemon in a cloud session (it needs root there).
  bash "$REPO/tooling/setup/agent/ensure-docker-daemon.sh" ||
    die "Docker is not running and could not be started. Start Docker (for example: sudo service docker start), then run again."
}

need_install() { # $1 folder: true when its packages are missing or older than its lockfile
  [[ ! -f "$1/node_modules/.modules.yaml" ]] && return 0
  [[ "$1/pnpm-lock.yaml" -nt "$1/node_modules/.modules.yaml" ]]
}

do_status() {
  local name url p state
  say "Mockgram on this $PLACE_NAME"
  [[ -f "$KIT_ENV" ]] || note "not started on this machine yet (no mockgram/setup/kit.env): showing the normal ports"
  p="$(start_pid)"
  state="$(cat "$RUN/state" 2>/dev/null || true)"
  if [[ -n "$p" ]]; then note "a start runs now (pid $p)"
  elif [[ -n "$state" ]]; then note "last start: $state"; fi
  for pair in "fake files|http://127.0.0.1:$S3_PORT/" "Mockgram|http://localhost:$FAKE_PORT/test/state" \
    "server (test copy)|http://localhost:$API_PORT/livez" "worker (test copy)|http://127.0.0.1:$WORKER_PORT/livez"; do
    name="${pair%%|*}"; url="${pair#*|}"
    if curl -s -o /dev/null -m 3 "$url"; then ok "$name answers ($url)"; else bad "$name does not answer ($url)"; fi
  done
  if pid_alive website; then
    if curl -s -o /dev/null -m 3 "http://localhost:$WEB_PORT/"; then ok "website answers (http://localhost:$WEB_PORT/)"; else bad "website does not answer"; fi
  else note "website: not started (start with --web)"; fi
  if box_running postgres; then ok "Postgres box $KIT_NAME-postgres runs (port $PG_PORT, copy database magnozy_ti)"; else bad "Postgres box $KIT_NAME-postgres does not run"; fi
  if box_running redis; then ok "Redis box $KIT_NAME-redis runs (port $REDIS_PORT)"; else bad "Redis box $KIT_NAME-redis does not run"; fi
}

do_ports() {
  say "Ports for this $PLACE_NAME (nothing is started or changed)"
  choose_ports
  for k in $PORT_KEYS; do note "$k ${!k}"; done
}

do_stop() {
  local p wipe=0
  for a in "$@"; do [[ "$a" == --wipe ]] && wipe=1; done
  say "Stopping what Mockgram's start started"
  p="$(start_pid)"
  if [[ -n "$p" ]]; then # a start still runs: end it first
    kill -TERM -- "-$p" 2>/dev/null || kill -TERM "$p" 2>/dev/null || true
    for _ in $(seq 1 20); do kill -0 "$p" 2>/dev/null || break; sleep 0.5; done
    rm -rf "$RUN/start.lock"
    ok "the start that was running stopped (pid $p)"
  fi
  for n in website testcopy fake files; do stop_one "$n"; done
  [[ -f "$RUN/state" ]] && set_state stopped
  if command -v docker >/dev/null && docker info >/dev/null 2>&1; then
    if ((wipe)); then compose down -v >/dev/null 2>&1 && ok "Docker boxes $KIT_NAME-* and their data removed"
    else compose stop >/dev/null 2>&1 && ok "Docker boxes $KIT_NAME-* stopped (data kept)"; fi
  fi
}

get_fe() { # Mockgram's own magnozy-fe clone: newest FE_BRANCH. A folder you gave (FE_DIR) is used as it is.
  if ((FE_OWN == 0)); then
    [[ -f "$FE_DIR/package.json" ]] || die "FE_DIR $FE_DIR has no package.json"
    ok "magnozy-fe: your copy at $FE_DIR (used as it is)"
    return 0
  fi
  if [[ -d "$FE_DIR/.git" ]]; then
    if [[ -n "$(git -C "$FE_DIR" status --porcelain --untracked-files=no)" ]]; then
      bad "$FE_DIR has changed files: not updating it (start with what is there)."
      return 0
    fi
    git -C "$FE_DIR" fetch --depth 1 -q origin "$FE_BRANCH" || die "could not get $FE_BRANCH of magnozy-fe"
    git -C "$FE_DIR" checkout -q -B "$FE_BRANCH" FETCH_HEAD || die "could not switch magnozy-fe to the newest $FE_BRANCH"
    ok "magnozy-fe: newest $FE_BRANCH ($(git -C "$FE_DIR" rev-parse --short=8 HEAD))"
  else
    mkdir -p "$(dirname "$FE_DIR")"
    git clone -q --depth 1 --branch "$FE_BRANCH" "$FE_REPO" "$FE_DIR" || die "could not clone $FE_REPO ($FE_BRANCH)"
    ok "magnozy-fe: cloned $FE_BRANCH ($(git -C "$FE_DIR" rev-parse --short=8 HEAD)) into mockgram/.apps/"
  fi
}

do_start() {
  take_lock
  say "Mockgram — starting on this $PLACE_NAME ($(date '+%Y-%m-%d %H:%M:%S'))"

  say "1. App code"
  command -v git >/dev/null || die "git is missing"
  command -v curl >/dev/null || die "curl is missing"
  ok "magnozy-be: this repo, branch $(git -C "$REPO" branch --show-current 2>/dev/null || echo '?') ($(git -C "$REPO" rev-parse --short=8 HEAD 2>/dev/null || echo '?')): the code you have"
  if ((WEB)); then get_fe; else note "website: not started (add --web to start it too)"; fi

  say "2. Node, pnpm, packages"
  if ! node_ok; then
    if [[ "$PLACE" == linux && "${CLAUDE_CODE_REMOTE:-}" == true ]]; then
      # Cloud machines often have an older Node: magnozy-be's own installer puts 24 in /opt/node24.
      NODE_INSTALL_PREFIX=/opt bash "$REPO/tooling/setup/agent/install-node.sh" || true
      export PATH="/opt/node24/bin:$PATH"
    fi
    node_ok || die "Node $(node -v 2>/dev/null || echo 'none') is too old: magnozy-be needs 24.15 or newer. Update Node, then run again."
  fi
  if ! command -v pnpm >/dev/null; then
    [[ "$PLACE" == mac ]] && die "pnpm is missing. Add it (corepack enable pnpm), then run again."
    corepack enable pnpm >/dev/null 2>&1 || npm install -g pnpm@12 >/dev/null 2>&1 || die "pnpm is missing and could not be added"
  fi
  ok "node $(node -v), pnpm $(pnpm -v)"
  if need_install "$REPO"; then
    (cd "$REPO" && HUSKY=0 pnpm install --frozen-lockfile --reporter=silent) || die "pnpm install failed in $REPO"
    ok "magnozy-be packages installed"
  else ok "magnozy-be packages ready"; fi
  if ((WEB)); then
    if need_install "$FE_DIR"; then
      (cd "$FE_DIR" && HUSKY=0 pnpm install --frozen-lockfile --reporter=silent) || die "pnpm install failed in $FE_DIR"
      ok "magnozy-fe packages installed"
    else ok "magnozy-fe packages ready"; fi
  fi

  say "3. Docker and ports"
  docker_on
  ok "Docker runs"
  choose_ports
  write_kit_env
  ok "ports: Mockgram $FAKE_PORT, files $S3_PORT, server $API_PORT, worker $WORKER_PORT, website $WEB_PORT, Postgres $PG_PORT, Redis $REDIS_PORT (saved in mockgram/setup/kit.env)"
  compose up -d --wait >/dev/null 2>&1 || compose up -d --wait
  ok "Mockgram's own Postgres ($KIT_NAME-postgres, $PG_PORT) and Redis ($KIT_NAME-redis, $REDIS_PORT) are healthy"

  say "4. Settings and the copy database"
  PG_PORT="$PG_PORT" REDIS_PORT="$REDIS_PORT" API_PORT="$API_PORT" WORKER_PORT="$WORKER_PORT" \
    WEB_PORT="$WEB_PORT" FAKE_PORT="$FAKE_PORT" S3_PORT="$S3_PORT" KIT_NAME="$KIT_NAME" \
    node "$MG/setup/prepare-env.mjs" | sed 's/^/  /'
  # The copy database + the app's database logins, in Mockgram's own Postgres box only (setup/db-logins.mjs).
  (cd "$REPO" && MAGNOZY_DIR="$REPO" KIT_DIR="$MG" KIT_NAME="$KIT_NAME" PG_PORT="$PG_PORT" \
    pnpm exec tsx "$MG/setup/db-logins.mjs" 2>&1 | { grep -v '^{' || true; } | sed 's/^/  /') || die "copy database step failed (see above)"
  ok "copy database magnozy_ti ready, app logins on ($KIT_NAME-postgres)"

  say "5. Start"
  export MAGNOZY_DIR="$REPO" MAGNOZY_PG_CONTAINER="$KIT_NAME-postgres" MAGNOZY_REDIS_CONTAINER="$KIT_NAME-redis"
  start_bg files "$S3_PORT" "$MG" node tools/s3-local.mjs --port "$S3_PORT"
  start_bg fake "$FAKE_PORT" "$MG" node server.js
  # The test copy prepares its database (create + migrate) first, then runs server + worker.
  # Sentry off: SENTRY_DSN is removed (an empty value is refused by magnozy-be).
  start_bg testcopy "$API_PORT" "$MG" env -u SENTRY_DSN node start-app.js
  if ((WEB)); then
    start_bg website "$WEB_PORT" "$FE_DIR" env DEV_API_URL="http://localhost:$API_PORT" VITE_SENTRY_DSN= \
      pnpm dev --port "$WEB_PORT" --strictPort
  fi

  say "6. Check"
  local fail=0
  wait_http "http://127.0.0.1:$S3_PORT/" 30 "fake files" files || fail=1
  wait_http "http://localhost:$FAKE_PORT/test/state" 30 "Mockgram" fake || fail=1
  wait_http "http://localhost:$API_PORT/livez" 600 "magnozy-be server (test copy)" testcopy || fail=1
  wait_http "http://127.0.0.1:$WORKER_PORT/livez" 180 "magnozy-be worker (test copy)" testcopy || fail=1
  if ((WEB)); then wait_http "http://localhost:$WEB_PORT/" 120 "website" website || fail=1; fi
  if ((fail)); then bad "Not everything answers. See the logs in mockgram/.run/logs/"; exit 1; fi
  ok "all parts answer"

  say "7. Mockgram setup (account + base automations)"
  if [[ "${MOCKGRAM_SKIP_SETUP:-0}" == 1 ]]; then
    note "left out (MOCKGRAM_SKIP_SETUP=1). Run it later: node mockgram/setup.js"
  else
    # Safe to run again: it skips what is already there. It reads the ports from mockgram/.env.
    (cd "$MG" && node setup.js) 2>&1 | sed 's/^/  /' ||
      die "Mockgram setup failed (see above). Run it again: node mockgram/setup.js"
  fi

  set_state ready
  say "READY — Mockgram and the test copy run on this $PLACE_NAME."
  echo "  Mockgram:   http://localhost:$FAKE_PORT"
  echo "  Test copy:  http://localhost:$API_PORT (copy database magnozy_ti, Mockgram's own boxes)"
  ((WEB)) && echo "  Website:    http://localhost:$WEB_PORT  (sign in as demo@example.com, the code fills itself in)"
  echo "  Test cases: mockgram/test-cases/INSTAGRAM-TESTS.md   Report: mockgram/report/README.md"
  echo "  Status: pnpm mockgram:status    Stop: pnpm mockgram:stop"
}

case "${1:-start}" in
  start) shift || true; do_start "$@" ;;
  --web) do_start "$@" ;;
  stop) shift; do_stop "$@" ;;
  status) do_status ;;
  ports) do_ports ;;
  *) echo "Use: bash mockgram/setup/start.sh [start [--web] | status | ports | stop [--wipe]]"; exit 1 ;;
esac
