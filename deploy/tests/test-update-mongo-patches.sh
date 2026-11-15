#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source <(sed -n '/^update_mongodb_security_patches() {/,/^}/p' "$root/deploy/update.sh")

NO_BACKUP=0
MOCK_UPDATE_STATUS=0
MOCK_INSTALL_STATUS=0
INSTALLS=0
RESTARTS=0

log_info() { :; }
log_ok() { :; }
log_warn() { :; }
log_err() { :; }
log_dim() { :; }
mongod() { :; }
dpkg-query() {
  if [[ "$*" == *'-f='* ]]; then printf '8.0.1'; fi
}
apt-cache() { printf '  Candidate: 8.0.2\n'; }
dpkg() { return 0; }
timeout() {
  if [[ "$*" == *' update' ]]; then return "$MOCK_UPDATE_STATUS"; fi
  if [[ "$*" == *' install -y --only-upgrade mongodb-org-server' ]]; then
    INSTALLS=$((INSTALLS + 1))
    return "$MOCK_INSTALL_STATUS"
  fi
  return 1
}
systemctl() { RESTARTS=$((RESTARTS + 1)); }
wait_for_mongodb() { return 0; }

MOCK_UPDATE_STATUS=124
update_mongodb_security_patches
[[ "$INSTALLS" -eq 0 && "$RESTARTS" -eq 0 ]] || exit 1

MOCK_UPDATE_STATUS=0
update_mongodb_security_patches
[[ "$INSTALLS" -eq 1 && "$RESTARTS" -eq 1 ]] || exit 1

MOCK_INSTALL_STATUS=124
if update_mongodb_security_patches; then
  echo 'Expected package-install timeout to stop the update' >&2
  exit 1
fi
[[ "$INSTALLS" -eq 2 && "$RESTARTS" -eq 1 ]] || exit 1

echo 'MongoDB patch stage: timeout, upgrade, and failure paths passed'
