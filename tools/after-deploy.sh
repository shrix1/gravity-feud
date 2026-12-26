#!/bin/bash
# After tools/deploy.sh: does the game work for everybody at its real address? About two minutes, and nothing stays in the public list.
#   tools/after-deploy.sh                            https://downhill.shrix1.com
#   tools/after-deploy.sh http://127.0.0.1:48800     a server on this machine ("npx wrangler dev", see docs/NETWORK.md)
set -uo pipefail
cd "$(dirname "$0")/.."
URL=${1:-https://downhill.shrix1.com}
URL=${URL%/}
export GF_URL=$URL
bad=0
is() { # what, wanted pattern, what came
  if grep -qiE -- "$2" <<< "$3"; then echo "ok   $1 ($(head -c 160 <<< "$3" | tr '\n' ' '))"; else echo "FAIL $1 ($(head -c 300 <<< "$3" | tr '\n' ' '))"; bad=$((bad + 1)); fi
}
get() { curl -sS --max-time 20 "$@" 2>&1; }
head_of() { get -o /dev/null -D - -H 'Accept-Encoding: br, gzip, zstd' "$@" | tr -d '\r'; }
field() { grep -i "^$2:" <<< "$1" | tail -1 | cut -d' ' -f2-; }

is "the server answers" '"ok":true' "$(get "$URL/api/health")"
case $URL in https:*) echo "     plain http answers: $(get -o /dev/null -w '%{http_code} %{redirect_url}' "http://${URL#https://}/")" ;; esac

page=$(get "$URL/")
js=$(grep -oE 'assets/index-[^"]+\.js' <<< "$page" | head -1)
is "the page names its script" '^assets/index-' "$js"
tex=$(cd public && find assets -name '*.ktx2' | sort | head -1)
for f in "$js" "$tex"; do
  h=$(head_of "$URL/$f")
  is "$f arrives" '^HTTP/[0-9.]+ 200' "$h"
  # kept, but asked for again each time: a file that is gone must not stay in anybody's browser, and one that is there costs no second download
  is "  is asked for again each time" 'max-age=0.*must-revalidate' "$(field "$h" cache-control)"
  is "  and is not sent twice" '^HTTP/[0-9.]+ 304' "$(head_of -H "If-None-Match: $(field "$h" etag)" "$URL/$f")"
  [ "$f" = "$js" ] && is "  comes compressed" 'br|gzip|zstd' "$(field "$h" content-encoding)"
done
# the second server (src/start.js) has to have exactly this version, and to let the page take it
case $URL in https://downhill.shrix1.com)
  second=https://gravity-feud-files.pages.dev
  for f in "$js" "$tex"; do
    is "$f is the same on the second server" '^same$' "$([ "$(get "$second/$f" | shasum)" = "$(get "$URL/$f" | shasum)" ] && echo same || echo different)"
    is "  and the page may take it from there" '^\*$' "$(field "$(head_of -H "Origin: $URL" "$second/$f")" access-control-allow-origin)"
  done
  is "nobody plays there: it leads here" "^302 $URL/" "$(get -o /dev/null -w '%{http_code} %{redirect_url}' "$second/")" ;;
esac
for f in assets/index-GONE.js some/where/else; do is "$f does not exist" '^404' "$(get -o /dev/null -w '%{http_code} %{content_type}' "$URL/$f")"; done

room() { perl -e 'alarm 30; exec @ARGV' node --input-type=module -e '
  const [, url, door] = process.argv;
  const { protocol } = await (await fetch(`${url}/api/health`)).json();
  const { code, error } = await (await fetch(`${url}/api/rooms`, { method: "POST", headers: { Origin: url }, body: "{}" })).json();
  if (!code) throw new Error(error);
  const ws = new WebSocket(`${door.replace(/^http/, "ws")}/api/ws/${code}`, { headers: { Origin: url } });
  const t = Date.now();
  ws.onopen = () => ws.send(JSON.stringify({ t: "hello", v: protocol, look: { name: "Test" }, token: null, race: -1, settings: {} }));
  ws.onmessage = (m) => { const o = JSON.parse(m.data); if (o.t !== "welcome" && o.t !== "error") return; console.log(o.t, code, o.msg ?? `${Date.now() - t} ms`); ws.send(JSON.stringify({ t: "bye" })); ws.close(); };
  ws.onerror = (e) => { console.log("no connection:", e.message); process.exit(1); };
' "$URL" "$1" 2>&1; }
is "a room opens through the address" '^welcome' "$(room "$URL")"
[ -n "${second:-}" ] && is "and over the second server" '^welcome' "$(room "$second")"
if [ -s server/.admin-key ]; then is "the list of best times knows its owner" 'knows the key' "$(node tools/board.mjs check 2>&1)"; fi

before=$(node tools/board.mjs list)
for t in "lobby" "online" "race rustback"; do
  # shellcheck disable=SC2086
  out=$(set -- $t; perl -e 'alarm 600; exec @ARGV' node "tests/e2e/$1.mjs" ${2:-} 2>&1) || bad=$((bad + 1))
  echo "$out"
done
if [ "$before" = "$(node tools/board.mjs list)" ]; then echo "ok   the list of best times is as it was"; else echo "     the list of best times has changed: somebody is riding right now, or look at it with: node tools/board.mjs list"; fi

[ $bad = 0 ] && echo "Everything works at $URL" || echo "$bad things are wrong at $URL"
exit $((bad > 0))
