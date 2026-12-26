#!/usr/bin/env bash
# Installs or updates GoTo on Ubuntu. Safe to run again: it never touches existing data or passwords.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v docker >/dev/null || { echo "Docker is missing. Install it first: https://docs.docker.com/engine/install/ubuntu/"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "The Docker Compose plugin is missing: sudo apt install docker-compose-plugin"; exit 1; }
docker info >/dev/null 2>&1 || { echo "Your user may not use Docker. Run this with sudo, or: sudo usermod -aG docker $USER, then sign in again."; exit 1; }
new=
if [ ! -f .env ]; then
  read -rp "Username for GoTo: " u; : "${u:?A username is needed}"
  while :; do read -rsp "Password (8 characters or more): " p; echo; [ ${#p} -ge 8 ] && break; echo "Too short."; done
  read -rp "Folder for backups, ideally on another disk [./backups]: " b
  q() { printf "'%s'" "${1//\'/\\\'}"; }
  umask 077
  { echo "POSTGRES_PASSWORD=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"; echo "GOTO_USERNAME=$(q "$u")"; echo "GOTO_PASSWORD=$(q "$p")"; echo "BIND=0.0.0.0"; echo "BACKUP_DIR=$(q "${b:-./backups}")"; echo "BACKUP_HOUR=2"; echo "TZ=$(cat /etc/timezone 2>/dev/null || echo Asia/Kolkata)"; } > .env
  mkdir -p "${b:-./backups}"; new=1
elif ss -ltn 2>/dev/null | grep -q ':4055 ' && [ -z "$(docker compose ps -q app)" ]; then echo "Something else is already using port 4055."; exit 1; fi
GIT_SHA=$(git rev-parse HEAD 2>/dev/null || echo local) docker compose up -d --build
echo -n "Starting"
for _ in $(seq 60); do if curl -fsS http://127.0.0.1:4055/api/health; then echo; ok=1; break; fi; echo -n .; sleep 2; done
[ "${ok:-}" ] || { echo; echo "It did not start. See what happened: docker compose logs app"; exit 1; }
if [ "$new" ]; then sed -i '/^GOTO_PASSWORD=/d' .env; fi # only needed once; the database keeps a hash
echo "GoTo is running on this machine at http://$(hostname -I 2>/dev/null | cut -d' ' -f1):4055"
echo "Next: point goto.thepetals.cc at http://localhost:4055 (see docs/DEPLOYMENT.md)."
