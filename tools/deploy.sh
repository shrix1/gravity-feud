#!/bin/bash
# Puts the game online at https://downhill.shrix1.com, on the personal Cloudflare account and nowhere else.
# First time only: npx wrangler auth create personal   (opens the browser; choose the personal account, not the work one)
set -euo pipefail
cd "$(dirname "$0")/.."
ACCOUNT=741e0b7d58326eebd8f219993f452499 # shrix1
HOST=downhill.shrix1.com
export WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true
# a token in the environment would silently win over the profile
unset CLOUDFLARE_API_TOKEN CF_API_TOKEN CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL
W=node_modules/.bin/wrangler

if ! $W auth list 2>/dev/null | grep -qw personal; then
  echo "Not signed in to the personal account yet. Run this once, then start me again:"
  echo "  cd $(pwd) && npx wrangler auth create personal"
  exit 1
fi
if ! CLOUDFLARE_ACCOUNT_ID=$ACCOUNT $W whoami --profile personal 2>/dev/null | grep -q "$ACCOUNT"; then
  echo "The sign-in called 'personal' does not reach the account that owns shrix1.com. Nothing was changed."
  exit 1
fi

node_modules/.bin/tsc --noEmit -p .
node_modules/.bin/vite build
CLOUDFLARE_ACCOUNT_ID=$ACCOUNT $W deploy -c server/wrangler.jsonc --profile personal

echo "Waiting for the address to answer ..."
for _ in $(seq 1 40); do
  if curl -fsS --max-time 5 "https://$HOST/api/health" >/dev/null 2>&1; then
    echo "Live: https://$HOST"
    exit 0
  fi
  sleep 3
done
echo "Deployed, but https://$HOST does not answer yet. A new address can take a few minutes; try it in the browser."
exit 2
