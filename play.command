#!/bin/bash
# Double-click to play on this Mac: the finished game with its room server. Close the window to stop it.
cd "$(dirname "$0")" || exit 1
PORT=${PORT:-5188}
if curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
  echo "Already running."
  exec "${OPEN:-open}" "http://127.0.0.1:$PORT/"
fi
[ -d node_modules ] || npm install
# built again whenever something has changed since
if [ ! -f dist/index.html ] || [ -n "$(find src shared public index.html -newer dist/index.html -type f -print -quit)" ]; then npx vite build || exit 1; fi
(
  for _ in $(seq 1 80); do
    curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && exec "${OPEN:-open}" "http://127.0.0.1:$PORT/"
    sleep 0.5
  done
) &
echo "Starting. The game opens in your browser in a moment (Chrome, Edge or Safari)."
WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true exec node_modules/.bin/wrangler dev --local -c server/wrangler.jsonc --port "$PORT" --ip 127.0.0.1 --log-level error
