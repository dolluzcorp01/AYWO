#!/usr/bin/env bash
# Copies the live AYWO data from the server to this computer, so a copy exists somewhere other than the server:
# the whole database, and every photo and voice note. Run from Git Bash in the project folder, as often as you like:
#   bash scripts/backup-pull.sh
# Copies land in "AYWO-backups" in your user folder, one dated folder each time. The last 10 are kept.
# The database file is not encrypted: it holds people's names and numbers, so keep this computer locked.
set -euo pipefail

SERVER=root@165.232.130.106
SSH=(ssh -i "$HOME/.ssh/aywo_deploy" -o BatchMode=yes "$SERVER")
HOME_DIR="$HOME/AYWO-backups"
DIR="$HOME_DIR/$(date +%Y-%m-%d_%H%M)"
mkdir -p "$DIR"

echo "1/2 Database..."
"${SSH[@]}" 'PGPASSWORD=$(cat /opt/aywo/.dbpass) /usr/lib/postgresql/17/bin/pg_dump -h localhost -p 5433 -U aywo --format=custom --compress=6 aywo' > "$DIR/aywo-database.dump"
[ -s "$DIR/aywo-database.dump" ] || { echo "The database copy came back empty. Nothing was saved."; rm -rf "$DIR"; exit 1; }

echo "2/2 Photos and voice notes..."
"${SSH[@]}" 'tar -czf - -C /opt/aywo files' > "$DIR/aywo-files.tgz"

# Keep the newest 10 copies.
ls -1d "$HOME_DIR"/*/ 2>/dev/null | sort | head -n -10 | while read -r old; do rm -rf "$old"; done

du -sh "$DIR" | cut -f1
echo "Saved in: $DIR"
