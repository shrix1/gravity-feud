#!/bin/bash
# Puts the game online at https://downhill.shrix1.com, on the personal Cloudflare account and nowhere else.
# First time only: npx wrangler auth create personal   (opens the browser; choose the personal account, not the work one)
set -euo pipefail
cd "$(dirname "$0")/.."
ACCOUNT=741e0b7d58326eebd8f219993f452499 # shrix1
HOST=downhill.shrix1.com
# the profile goes in by its variable: "whoami" refuses the --profile flag
export CLOUDFLARE_AUTH_PROFILE=personal WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true
# a token in the environment would silently win over the profile
unset CLOUDFLARE_API_TOKEN CF_API_TOKEN CLOUDFLARE_API_KEY CLOUDFLARE_EMAIL
W=node_modules/.bin/wrangler

# Without a terminal Wrangler takes an address away from whatever uses it and says nothing; with a terminal it asks first.
# So it always gets one here, and if nobody sits in front of it every question is answered with no.
careful() {
  if [ -t 0 ] && [ -t 1 ]; then "$@"; return; fi
  env -u CI expect -f - "$@" <<'EXPECT'
set timeout -1
set stty_init "columns 160 rows 50"
spawn -noecho {*}$argv
expect {
  -re {\((Y/n|y/N)\)} { send "n"; exp_continue }
  eof
}
exit [lindex [wait] 3]
EXPECT
}

if ! $W auth list 2>/dev/null | grep -qw personal; then
  echo "Not signed in to the personal account yet. Run this once, then start me again:"
  echo "  cd $(pwd) && npx wrangler auth create personal"
  exit 1
fi
if ! CLOUDFLARE_ACCOUNT_ID=$ACCOUNT $W whoami 2>/dev/null | grep -q "$ACCOUNT"; then
  echo "The sign-in called 'personal' does not reach the account that owns shrix1.com. Nothing was changed."
  exit 1
fi

# two at a time would get in each other's way: a double-click on go-online.command while somebody is at it already
LOCK="${TMPDIR:-/tmp}/gravity-feud-deploy.pid"
if [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK")" 2>/dev/null; then
  echo "The game is being put online already. Nothing to do here."
  exit 3
fi
echo $$ > "$LOCK"
trap 'rm -f "$LOCK"' EXIT

node_modules/.bin/tsc --noEmit -p .
node_modules/.bin/tsc --noEmit -p server
node_modules/.bin/vite build
# every build carries its own mark, so that the check below cannot mistake the old version for the new one
MARK=$(date -u +%Y%m%d%H%M%S)
if ! CLOUDFLARE_ACCOUNT_ID=$ACCOUNT careful $W deploy -c server/wrangler.jsonc --var "BUILD:$MARK"; then
  echo "Cloudflare did not take it, or $HOST already belongs to something else. Whatever was on that address is untouched."
  exit 1
fi

# The owner's key for the list of best times (tools/board.mjs): made once, never shown, and only kept here when the Worker has it.
# It goes in by standard input, so that it is in no list of processes. The Worker exists by now, so nothing else can be created by this.
KEY=server/.admin-key
if [ ! -s "$KEY" ]; then
  rm -f "$KEY.new"
  if (umask 077 && openssl rand -hex 32 > "$KEY.new") && [ "$(wc -c < "$KEY.new")" -ge 64 ] &&
    CLOUDFLARE_ACCOUNT_ID=$ACCOUNT $W secret put ADMIN_KEY -c server/wrangler.jsonc < "$KEY.new" > /dev/null; then
    mv "$KEY.new" "$KEY"
    echo "New key for the list of best times: $KEY (tools/board.mjs uses it; keep it to yourself)"
  else
    rm -f "$KEY.new"
    echo "The key for the list of best times could not be handed over. The game is online all the same; start me again to try once more."
  fi
fi

echo "Waiting for the new version to answer ..."
for _ in $(seq 1 60); do
  if curl -fsS --max-time 5 "https://$HOST/api/health" 2>/dev/null | grep -q "\"build\":\"$MARK\""; then
    echo "Live: https://$HOST ($MARK)"
    exit 0
  fi
  sleep 3
done
echo "Deployed, but https://$HOST does not show the new version yet. A new address can take a few minutes; try it in the browser."
exit 2
