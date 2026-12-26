#!/bin/bash
# Double-click to put the game online at https://downhill.shrix1.com. Asks for the sign-in to the personal Cloudflare account if it is missing.
cd "$(dirname "$0")" || exit 1
[ -d node_modules ] || npm install
export WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true
signed_in() { node_modules/.bin/wrangler auth list 2>/dev/null | grep -qw personal; }
if ! signed_in; then
  echo
  echo "Open this address on this Mac, in the browser where your PERSONAL Cloudflare account is signed in, and press Allow:"
  echo
  echo "    http://127.0.0.1:8977"
  echo
  if curl -s -o /dev/null --max-time 2 http://127.0.0.1:8977; then
    # a sign-in page is open already
    until signed_in; do sleep 3; done
  else
    node tools/signin.mjs || exit 1
  fi
fi
tools/deploy.sh && "${OPEN:-open}" https://downhill.shrix1.com
echo
echo "You can close this window."
