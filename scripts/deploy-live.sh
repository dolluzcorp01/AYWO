#!/usr/bin/env bash
# Puts the current code live on https://aywo.in (the shared 1 GB server, see docs/DEPLOY.md "The aywo.in server").
# Run from Git Bash in the project folder:  bash scripts/deploy-live.sh
# Everything is built on this computer and uploaded, because the server is too small to build on.
# Needs: Docker Desktop running, and this computer's key allowed on the server (~/.ssh/aywo_deploy).
set -euo pipefail

SERVER=root@165.232.130.106
KEY="$HOME/.ssh/aywo_deploy"
SSH=(ssh -i "$KEY" -o BatchMode=yes "$SERVER")
ROOT="$(cd "$(dirname "$0")/.." && pwd -W 2>/dev/null || pwd)"
OUT="$(mktemp -d)"

echo "1/4 Building the website..."
(cd "$ROOT/apps/app" && EXPO_PUBLIC_API_URL=https://aywo.in/api EXPO_PUBLIC_WEB_URL=https://aywo.in NODE_ENV=production \
  npx expo export --platform web --clear >/dev/null)
grep -lq "aywo.in/api" "$ROOT"/apps/app/dist/_expo/static/js/web/*.js || { echo "The website build does not point at the live server. Stopping."; exit 1; }
tar --force-local -czf "$OUT/aywo-web.tgz" -C "$ROOT/apps/app/dist" .

echo "2/4 Packing the server program (Linux build, made in Docker)..."
MSYS_NO_PATHCONV=1 docker run --rm -v "$ROOT:/src:ro" -v "$(cd "$OUT" && pwd -W 2>/dev/null || pwd):/out" node:22-slim sh -c '
  set -e
  mkdir -p /repo/apps/app && cd /src
  tar -cf - --exclude=node_modules --exclude=.git pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json \
    apps/api apps/app/package.json packages db | tar -xf - -C /repo
  cd /repo && corepack enable >/dev/null 2>&1
  CI=true pnpm install --frozen-lockfile --filter "@aywo/api..." --prod >/dev/null
  tar -czf /out/aywo-api.tgz -C /repo .'

echo "3/4 Uploading..."
scp -i "$KEY" -o BatchMode=yes "$OUT/aywo-api.tgz" "$OUT/aywo-web.tgz" "$SERVER:/opt/aywo/"

echo "4/4 Switching over on the server..."
"${SSH[@]}" 'set -e
cd /opt/aywo
rm -rf repo.new && mkdir repo.new && tar -xzf aywo-api.tgz -C repo.new
rm -rf /var/www/aywo.in/web.new && mkdir -p /var/www/aywo.in/web.new && tar -xzf aywo-web.tgz -C /var/www/aywo.in/web.new
chown -R aywo:aywo repo.new /var/www/aywo.in/web.new && chmod -R o+rX /var/www/aywo.in/web.new
# Database changes first: if one fails, the running version is left untouched.
(cd repo.new/apps/api && sudo -u aywo /opt/aywo/node/bin/node --max-old-space-size=256 --env-file=/opt/aywo/.env --import tsx src/migrate.ts --seed | tail -3)
rm -rf repo.old && mv repo repo.old && mv repo.new repo
rm -rf /var/www/aywo.in/web.old && mv /var/www/aywo.in/web /var/www/aywo.in/web.old && mv /var/www/aywo.in/web.new /var/www/aywo.in/web
pm2 restart aywo-api >/dev/null
sleep 20
curl -fsS -m 15 http://127.0.0.1:3200/health/deep && echo'
rm -rf "$OUT"
echo "Live: https://aywo.in"
