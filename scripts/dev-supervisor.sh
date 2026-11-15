#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────
# dev-supervisor.sh — mantiene vivo el servidor de xtaltify sin intervención.
#
# Qué hace:
#   1. Arranca `next dev -p 3000` como proceso hijo.
#   2. Vigila http://127.0.0.1:3000/ cada CHECK_INTERVAL segundos.
#   3. Si el health check falla FAIL_LIMIT veces seguidas (colgado) o el
#      proceso muere (crash): mata el árbol completo y rearranca.
#   4. Si el arranque no cuaja en BOOT_GRACE s: limpia .next/dev (caché de
#      turbopack corrompida — el wedge que ya vimos dos veces) y reintenta.
#   5. Backoff progresivo entre reinicios para no entrar en bucle.
#
# Se invoca desde package.json ("dev"), así que también arranca solo en
# cada reinicio del sandbox. Solo una instancia vía lock en /tmp.
# ─────────────────────────────────────────────────────────────────────
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PORT="${PORT:-3000}"
DEVLOG="${DEVLOG:-/tmp/dev-server.log}"
LOG="$ROOT/scripts/watchdog.log"
LOCK="/tmp/xtaltify-supervisor.lock"

CHECK_INTERVAL="${CHECK_INTERVAL:-20}"   # s entre health checks
CHECK_TIMEOUT="${CHECK_TIMEOUT:-8}"     # s de espera por respuesta
FAIL_LIMIT="${FAIL_LIMIT:-3}"           # fallos seguidos => reinicio
BOOT_GRACE="${BOOT_GRACE:-180}"         # s máx esperando el primer 200
BACKOFF_MAX="${BACKOFF_MAX:-300}"       # s máx de espera entre reinicios

NEXT_BIN="$ROOT/node_modules/.bin/next"
PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/usr/sbin:$PATH"

log() { local l="[$(date '+%F %T')] $*"; echo "$l" >> "$LOG"; echo "$l"; }

# Recorta el log si crece demasiado
if [ -f "$LOG" ] && [ "$(wc -l < "$LOG")" -gt 4000 ]; then
  tail -n 2000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

# ── Solo una instancia ────────────────────────────────────────────────
if [ -f "$LOCK" ]; then
  oldpid="$(cat "$LOCK" 2>/dev/null || true)"
  if [ -n "$oldpid" ] && kill -0 "$oldpid" 2>/dev/null; then
    log "ya hay un supervisor activo (pid $oldpid); me retiro"
    exit 0
  fi
  log "lock huérfano (pid ${oldpid:-?}); lo tomo"
fi
echo $$ > "$LOCK"

CHILD=""
cleanup() {
  log "supervisor detenido"
  [ -n "$CHILD" ] && kill -TERM "$CHILD" 2>/dev/null
  pkill -CONT  -f "next dev" 2>/dev/null
  pkill -TERM  -f "next dev" 2>/dev/null
  pkill -TERM  -f "next-server" 2>/dev/null
  pkill -TERM  -f "turbopack" 2>/dev/null
  rm -f "$LOCK"
  exit 0
}
trap cleanup TERM INT

health()    { curl -s -o /dev/null --max-time "$CHECK_TIMEOUT" "http://127.0.0.1:$PORT/"; }
port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && { exec 3>&- 3<&-; return 0; }; return 1; }

# Mata el árbol del dev server. CONT primero (un proceso STOPPED no puede
# recibir TERM), luego TERM, y KILL como último recurso.
kill_server() {
  pkill -CONT -f "next dev" 2>/dev/null
  pkill -CONT -f "next-server" 2>/dev/null
  pkill -TERM -f "next dev" 2>/dev/null
  pkill -TERM -f "next-server" 2>/dev/null
  pkill -TERM -f "turbopack" 2>/dev/null
  local i
  for i in $(seq 1 6); do port_open || return 0; sleep 1; done
  pkill -KILL -f "next dev" 2>/dev/null
  pkill -KILL -f "next-server" 2>/dev/null
  pkill -KILL -f "turbopack" 2>/dev/null
  for i in $(seq 1 10); do port_open || return 0; sleep 1; done
  log "AVISO: el puerto $PORT seguía ocupado tras el apagado forzado"
}

start_server() {
  "$NEXT_BIN" dev -p "$PORT" >> "$DEVLOG" 2>&1 &
  CHILD=$!
  log "next dev arrancado (pid $CHILD); esperando primer 200 (máx ${BOOT_GRACE}s)..."
  local waited=0
  while [ "$waited" -lt "$BOOT_GRACE" ]; do
    if health; then log "servidor sano tras ${waited}s (pid $CHILD)"; return 0; fi
    if ! kill -0 "$CHILD" 2>/dev/null; then log "next dev murió al arrancar (tras ${waited}s)"; return 1; fi
    sleep 3; waited=$((waited + 3))
  done
  log "sin respuesta en ${BOOT_GRACE}s (pid $CHILD)"
  return 1
}

restarts=0
log "════ supervisor activo (pid $$) — puerto $PORT ════"

while true; do
  # Puerto ocupado por algo que no es nuestro hijo: lo reemplazamos para
  # poder supervisarlo (también barre servidores colgados ajenos).
  if port_open && { ! health || [ -z "$CHILD" ]; }; then
    log "puerto $PORT ocupado por un proceso no supervisado; lo reemplazo"
    kill_server
  fi

  if ! start_server; then
    restarts=$((restarts + 1))
    kill_server
    if [ "$restarts" -ge 2 ]; then
      log "arranques fallidos seguidos: limpio .next/dev (caché de turbopack)"
      rm -rf "$ROOT/.next/dev" 2>/dev/null
    fi
    local_backoff=$((30 * restarts))
    [ "$local_backoff" -gt "$BACKOFF_MAX" ] && local_backoff=$BACKOFF_MAX
    log "reintento en ${local_backoff}s (intento $restarts)"
    sleep "$local_backoff"
    continue
  fi

  # ── Vigilancia normal ──
  fails=0
  restarts=0
  while true; do
    sleep "$CHECK_INTERVAL"
    if health; then
      [ "$fails" -gt 0 ] && log "recuperado por sí solo (fallos: $fails)"
      fails=0
      continue
    fi
    if ! kill -0 "$CHILD" 2>/dev/null; then
      log "next dev (pid $CHILD) murió inesperadamente"
      break
    fi
    fails=$((fails + 1))
    log "health check fallido ($fails/$FAIL_LIMIT)"
    if [ "$fails" -ge "$FAIL_LIMIT" ]; then
      log "colgado confirmado: reinicio el servidor"
      break
    fi
  done

  kill_server
  sleep 2
done
