#!/usr/bin/env bash
# Install the NPC judge worker as a systemd service on the host.
# Run from the repository root after `npm ci` and after isolate is installed:
#
#   sudo bash infra/judge/install-worker.sh
#
# Assumes the repo is checked out at /opt/npc. Adjust paths if not.
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Please run as root (sudo)." >&2
  exit 1
fi

REPO_DIR="${REPO_DIR:-/opt/npc}"
if [[ ! -d "$REPO_DIR/node_modules" ]]; then
  echo "node_modules not found in $REPO_DIR; run 'npm ci' there first." >&2
  exit 1
fi

id -u npc >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin npc
install -d -o npc -g npc -m 750 /etc/npc

if [[ ! -f /etc/npc/judge.env ]]; then
  install -o root -g npc -m 640 "$REPO_DIR/infra/judge/judge.env.example" /etc/npc/judge.env
  echo "Created /etc/npc/judge.env — edit NPC_JUDGE_TOKEN before starting the service."
fi

chown -R npc:npc "$REPO_DIR/data" 2>/dev/null || true
install -m 644 "$REPO_DIR/infra/judge/npc-judge.service" /etc/systemd/system/npc-judge.service
systemctl daemon-reload
systemctl enable npc-judge.service

echo "Installed. Edit /etc/npc/judge.env, then run:"
echo "  sudo systemctl start npc-judge && journalctl -u npc-judge -f"
