#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source <(sed -n '/^count_of() {/,/^}/p' "$root/deploy/update.sh")
source <(sed -n '/^verify_data_counts() {/,/^}/p' "$root/deploy/update.sh")

COUNT_COLLECTIONS=(users orders)
PRE_COUNTS='users=4 orders=8'
POST_COUNTS='users=4 orders=8'
snapshot_counts() { printf '%s\n' "$POST_COUNTS"; }
log_warn() { :; }
log_err() { :; }
log_ok() { :; }
log_dim() { :; }
ui_kv() { :; }
UPDATE_BACKUP_DIR=/tmp/foodmood-test-backup
INSTALL_DIR=/opt/food

verify_data_counts
POST_COUNTS='users=4 orders=7'
if verify_data_counts; then
  echo 'Update accepted a decreased order count' >&2
  exit 1
fi
POST_COUNTS='users=4 orders=?'
if verify_data_counts; then
  echo 'Update accepted an unknown order count' >&2
  exit 1
fi

echo 'Update data safety: equal, decreased, and unknown counts passed'
