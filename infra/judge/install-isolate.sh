#!/usr/bin/env bash
# Build and install isolate 2.x (https://github.com/ioi/isolate) on Ubuntu 24.04.
# Run as root on the judge host (NOT inside Docker/WSL2).
#
#   sudo bash infra/judge/install-isolate.sh
#
# The script is intentionally small and explicit; read it before running.
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Please run as root (sudo)." >&2
  exit 1
fi

if ! command -v systemctl >/dev/null 2>&1; then
  echo "systemd is required." >&2
  exit 1
fi

# isolate 2.x uses cgroup v2 only.
if ! grep -q cgroup2 /proc/filesystems; then
  echo "cgroup v2 is required but not enabled on this kernel." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  build-essential ca-certificates git pkg-config \
  libcap-dev libseccomp-dev libsystemd-dev

SRC_DIR=/opt/isolate-src
if [[ -d "$SRC_DIR/.git" ]]; then
  git -C "$SRC_DIR" fetch --depth 1 origin master
  git -C "$SRC_DIR" reset --hard origin/master
else
  git clone --depth 1 https://github.com/ioi/isolate.git "$SRC_DIR"
fi

cd "$SRC_DIR"
make isolate isolate-cg-keeper
make install

# Installs /usr/local/bin/isolate (setuid root), the helper keeper binary,
# /usr/local/etc/isolate, and the isolate.service unit.
systemctl daemon-reload
systemctl enable --now isolate.service

# Verify. If this reports errors, fix them before starting the judge worker.
/usr/local/bin/isolate-check-environment || true
/usr/local/bin/isolate --version

echo "isolate installed. Recommended: disable swap and fix CPU frequency scaling"
echo "for stable timings (see docs/deploy.md)."
