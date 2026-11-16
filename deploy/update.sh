#!/usr/bin/env bash
# EMAD PEYRAVI: staged application update and rollback workflow.
# ═══════════════════════════════════════════════════════════════
#  FoodMood — Update
#
#  One-liner (after install):
#    curl -fsSL https://raw.githubusercontent.com/5emad/FoodMood/main/deploy/update.sh | sudo bash
#
#  If Docker leftovers exist, data is moved to host mongod and
#  containers are removed, then a bare-metal update continues.
#
#  Reset superadmin:
#    sudo bash .../update.sh --superadmin-pass 'Food@Super2026!'
#
#  Safety (every update):
#    - full MongoDB dump + receipts/uploads/certs/.env + code snapshot
#      in /var/backups/foodmood/update-<date>-v<old>/ BEFORE any change
#    - new version is built in a temp dir first; the live site is untouched
#      if that fails
#    - automatic rollback to the previous code if the update fails
#    - row counts (users/orders/payments/…) compared before and after
#
#  Backups & recovery:
#    sudo bash /opt/food/deploy/update.sh --list-backups
#    sudo bash /opt/food/deploy/update.sh --rollback            # previous code, DB untouched
#    sudo bash /opt/food/deploy/update.sh --restore-db [DIR] --yes
# ═══════════════════════════════════════════════════════════════
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/5emad/FoodMood.git}"
INSTALL_DIR="/opt/food"
APP_USER="foodapp"
SERVICE_NAME="foodmood"
BRANCH="main"
TAG=""
LIST_TAGS=0
SHOW_STATUS=0
DIAGNOSE_ONLY=0
REPAIR_DB_ONLY=0
SUPERADMIN_USER="${SUPERADMIN_USER:-superadmin}"
SUPERADMIN_PASS="${SUPERADMIN_PASS:-}"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/foodmood}"
KEEP_BACKUPS="${KEEP_BACKUPS:-5}"
KEEP_CODE_SNAPSHOTS=2
NO_BACKUP=0
DO_ROLLBACK=0
DO_RESTORE_DB=0
RESTORE_DIR=""
ASSUME_YES=0
LIST_BACKUPS=0

# Runtime data that an update must never delete or overwrite (anchored rsync patterns)
PRESERVE_EXCLUDES=(
  --exclude '/.env'
  --exclude '/.env.docker'
  --exclude '/INSTALL_INFO.txt'
  --exclude '/.git/'
  --exclude '/.npm/'
  --exclude '/.cache/'
  --exclude '/logs/'
  --exclude '/backups/'
  --exclude '/backend/logs/'
  --exclude '/backend/storage/'
  --exclude '/backend/public/uploads/'
  --exclude '/certs/ssl/'
  --exclude '*.log'
)

# ── colors ────────────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BLUE='\033[0;34m'
MAGENTA='\033[0;35m'
BOLD='\033[1m'
DIM='\033[2m'
NC='\033[0m'

# ── logging ───────────────────────────────────────────────────
log_info()  { echo -e "  ${CYAN}●${NC}  $*"; }
log_ok()    { echo -e "  ${GREEN}✔${NC}  $*"; }
log_warn()  { echo -e "  ${YELLOW}▲${NC}  $*"; }
log_err()   { echo -e "  ${RED}✖${NC}  $*" >&2; }
log_dim()   { echo -e "  ${DIM}$*${NC}"; }

ui_rule() {
  echo -e "${DIM}  ────────────────────────────────────────────────────────────${NC}"
}

ui_blank() { echo ""; }

ui_banner() {
  local title="$1"
  ui_blank
  echo -e "${BLUE}${BOLD}"
  echo "  ╔══════════════════════════════════════════════════════════╗"
  printf "  ║  %-54s ║\n" "$title"
  echo "  ╚══════════════════════════════════════════════════════════╝"
  echo -e "${NC}"
}

ui_kv() {
  printf "  ${DIM}%-12s${NC} %s\n" "$1" "$2"
}

# Progressive steps: ui_step N TOTAL "Title" then work, then log_ok...
UPDATE_STEP=0
UPDATE_STEPS_TOTAL=10

ui_step() {
  UPDATE_STEP=$((UPDATE_STEP + 1))
  local title="$1"
  ui_blank
  echo -e "  ${BOLD}${CYAN}${UPDATE_STEP}${DIM}/${UPDATE_STEPS_TOTAL}${NC}  ${BOLD}${title}${NC}"
  ui_rule
}

ui_success_card() {
  local version="$1"
  local commit="$2"
  local url="$3"
  ui_blank
  echo -e "${GREEN}${BOLD}"
  echo "  ╔══════════════════════════════════════════════════════════╗"
  echo "  ║                   Update complete                        ║"
  echo "  ╚══════════════════════════════════════════════════════════╝"
  echo -e "${NC}"
  ui_kv "Version"  "v${version}"
  ui_kv "Commit"   "${commit}"
  ui_kv "URL"      "${url}"
  ui_blank
  echo -e "  ${GREEN}${BOLD}→${NC}  Open ${BOLD}${url}${NC}"
  ui_blank
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)   REPO_URL="$2"; shift 2 ;;
    --branch) BRANCH="$2"; TAG=""; shift 2 ;;
    --tag)    TAG="$2"; BRANCH=""; shift 2 ;;
    --list)   LIST_TAGS=1; shift ;;
    --status) SHOW_STATUS=1; shift ;;
    --diagnose) DIAGNOSE_ONLY=1; shift ;;
    --repair-db) REPAIR_DB_ONLY=1; shift ;;
    --superadmin-user) SUPERADMIN_USER="$2"; shift 2 ;;
    --superadmin-pass) SUPERADMIN_PASS="$2"; shift 2 ;;
    --no-backup) NO_BACKUP=1; shift ;;
    --keep) KEEP_BACKUPS="$2"; shift 2 ;;
    --rollback) DO_ROLLBACK=1; shift ;;
    --restore-db)
      DO_RESTORE_DB=1
      if [[ $# -gt 1 && "$2" != --* ]]; then RESTORE_DIR="$2"; shift 2; else shift; fi
      ;;
    --yes) ASSUME_YES=1; shift ;;
    --list-backups) LIST_BACKUPS=1; shift ;;
    -h|--help)
      sed -n '2,30p' "$0"
      exit 0
      ;;
    *) log_err "Unknown option: $1"; exit 1 ;;
  esac
done

require_root() {
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    log_err "Run as root:"
    log_dim "curl -fsSL https://raw.githubusercontent.com/5emad/FoodMood/main/deploy/update.sh | sudo bash"
    exit 1
  fi
}

load_lib() {
  local lib="${1:-/usr/local/libexec/foodmood/lib.sh}" fetched=""
  if [[ ! -f "$lib" ]]; then
    if [[ -n "${1:-}" ]]; then
      log_err "Missing ${lib}"
      return 1
    fi
    # Older installs have no root-owned helper yet. Fetch it into a root-only
    # directory instead of sourcing the app-writable copy on the live host.
    fetched="$(mktemp -d /tmp/foodmood-lib-XXXXXX)" || return 1
    if ! git clone --quiet --depth 1 --branch "${TAG:-$BRANCH}" "$REPO_URL" "$fetched/source"; then
      rm -rf "$fetched"
      log_err "Could not fetch trusted deploy library"
      return 1
    fi
    lib="$fetched/source/deploy/lib.sh"
  fi
  # shellcheck source=/dev/null
  if ! source "$lib"; then
    if [[ -n "$fetched" ]]; then rm -rf "$fetched"; fi
    return 1
  fi
  if [[ -n "$fetched" ]]; then rm -rf "$fetched"; fi
}

list_remote_tags() {
  log_info "Released tags on ${REPO_URL}"
  git ls-remote --tags "$REPO_URL" 2>/dev/null \
    | awk '{print $2}' \
    | sed 's|refs/tags/||' \
    | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' \
    | sort -V \
    | tail -20 \
    | while read -r t; do echo -e "     ${DIM}${t}${NC}"; done
}

show_status() {
  local current server_ip
  load_lib || exit 1
  current="$(read_installed_version)"
  server_ip="$(detect_server_ip)"
  ui_banner "FoodMood  ·  Status"
  ui_kv "Version"  "v${current}"
  ui_kv "Mode"     "bare-metal (systemd)"
  ui_kv "Server"   "${server_ip}"
  ui_kv "Path"     "${INSTALL_DIR}"
  ui_kv "Service"  "$(systemctl is-active "$SERVICE_NAME" 2>/dev/null || echo 'unknown')"
  ui_kv "URL"      "https://${server_ip}/login"
  ui_blank
  ui_rule
  log_dim "Update with:"
  echo "    curl -fsSL https://raw.githubusercontent.com/5emad/FoodMood/main/deploy/update.sh | sudo bash"
  ui_blank
  echo -e "  ${BOLD}Latest tags${NC}"
  list_remote_tags
  ui_blank
}

read_package_version() {
  local pkg="${1:-${INSTALL_DIR}/package.json}"
  python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["version"])' "$pkg" 2>/dev/null || echo "?"
}

read_git_commit() {
  local dir="$1"
  git -C "$dir" rev-parse --short HEAD 2>/dev/null || echo "?"
}

source_nginx_tls_lib() {
  local lib="/usr/local/libexec/foodmood/nginx-tls.sh"
  if [[ ! -f "$lib" ]]; then
    log_err "Missing ${lib} — sync from GitHub first."
    return 1
  fi
  # shellcheck source=/dev/null
  source "$lib"
}

configure_tls_deployment() {
  local server_ip
  server_ip="$(detect_server_ip)"
  local ssl_helper_dir="/usr/local/libexec/foodmood"
  rm -f /etc/sudoers.d/foodmood-ssl
  install -d -o root -g root -m 755 "$ssl_helper_dir"
  install -o root -g root -m 755 "${CLONE_DIR}/deploy/apply-custom-ssl.sh" "${ssl_helper_dir}/apply-custom-ssl.sh"
  install -o root -g root -m 644 "${CLONE_DIR}/deploy/nginx-tls.sh" "${ssl_helper_dir}/nginx-tls.sh"
  install -o root -g root -m 644 "${CLONE_DIR}/deploy/lib.sh" "${ssl_helper_dir}/lib.sh"
  source_nginx_tls_lib || return 1
  sync_runtime_url_from_settings || true

  log_info "Repairing HTTPS / Nginx (SSL, theme colors, proxy)…"
  repair_tls_deployment "$server_ip" "$INSTALL_DIR" "$APP_USER" || return 1

  # The sudo target and every sourced file must be root-owned, not app-writable.
  cat > /etc/sudoers.d/foodmood-ssl <<EOF
${APP_USER} ALL=(root) NOPASSWD: ${ssl_helper_dir}/apply-custom-ssl.sh "", ${ssl_helper_dir}/apply-custom-ssl.sh --verify-access
EOF
  chmod 440 /etc/sudoers.d/foodmood-ssl
  if ! visudo -cf /etc/sudoers.d/foodmood-ssl >/dev/null 2>&1; then
    rm -f /etc/sudoers.d/foodmood-ssl
    log_warn "Could not install SSL sudoers rule — panel upload may fail"
  else
    log_ok "SSL panel sudo access configured"
    if sudo -u "$APP_USER" sudo -n "${ssl_helper_dir}/apply-custom-ssl.sh" --verify-access >/dev/null 2>&1; then
      log_ok "SSL sudo self-check passed for ${APP_USER}"
    else
      log_warn "SSL sudo self-check failed — re-run update or fix /etc/sudoers.d/foodmood-ssl"
    fi
  fi

  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi 'Status: active'; then
    ufw allow 80/tcp comment 'HTTP redirect' >/dev/null 2>&1 || true
    ufw allow 443/tcp comment 'HTTPS / Nginx' >/dev/null 2>&1 || true
  fi

  if verify_https_only_deployment "$server_ip" prestart; then
    log_ok "HTTPS redirect and static assets ready (application starts next)"
  else
    log_warn "HTTPS verification had issues — retrying Nginx once"
    systemctl restart nginx 2>/dev/null || true
    if verify_https_only_deployment "$server_ip" prestart; then
      log_ok "HTTPS recovered after retry"
    else
      log_err "HTTPS checks still failing — see journalctl -u nginx"
      return 1
    fi
  fi
}

migrate_env_keys() {
  local env_file="${INSTALL_DIR}/.env"
  [[ -f "$env_file" ]] || return 0

  ensure_env_key() {
    local key="$1"
    if grep -q "^${key}=" "$env_file" 2>/dev/null; then
      return 0
    fi
    local val
    val="$(openssl rand -base64 48 | tr -d '\n')"
    echo "${key}=${val}" >> "$env_file"
    chown "$APP_USER:$APP_USER" "$env_file"
    chmod 600 "$env_file"
    log_warn "Added missing ${key} to .env — store it in your password vault"
  }

  ensure_env_default() {
    local key="$1"
    local val="$2"
    if grep -q "^${key}=" "$env_file" 2>/dev/null; then
      return 0
    fi
    echo "${key}=${val}" >> "$env_file"
    chown "$APP_USER:$APP_USER" "$env_file"
    chmod 600 "$env_file"
    log_info "Added ${key}=${val}"
  }

  # Always force loopback (legacy Docker CIDRs break WAF behind local nginx).
  ensure_env_force() {
    local key="$1"
    local val="$2"
    if grep -q "^${key}=" "$env_file" 2>/dev/null; then
      sed -i "s|^${key}=.*|${key}=${val}|" "$env_file"
    else
      echo "${key}=${val}" >> "$env_file"
    fi
    chown "$APP_USER:$APP_USER" "$env_file"
    chmod 600 "$env_file"
  }

  ensure_env_key ANNOUNCEMENT_ENCRYPTION_KEY
  ensure_env_key LDAP_ENCRYPTION_KEY
  ensure_env_key LOG_ENCRYPTION_KEY

  if ! grep -q '^LOG_DIR=' "$env_file" 2>/dev/null; then
    echo 'LOG_DIR=/var/log/foodmood' >> "$env_file"
    chown "$APP_USER:$APP_USER" "$env_file"
    chmod 600 "$env_file"
    log_warn "Added LOG_DIR=/var/log/foodmood"
  fi

  if ! grep -q '^TRUST_TLS=' "$env_file" 2>/dev/null; then
    echo 'TRUST_TLS=true' >> "$env_file"
    chown "$APP_USER:$APP_USER" "$env_file"
    chmod 600 "$env_file"
  fi

  ensure_env_default TZ Asia/Tehran
  ensure_env_default API_RATE_LIMIT_MAX 800
  ensure_env_default WAF_RATE_LIMIT_MAX 2000
  ensure_env_default WAF_BURST_MAX 120
  ensure_env_default WAF_FP_MAX 500
  # 2 workers = use 2 CPU cores without starving Mongo/PDF on 8GB hosts
  ensure_env_default CLUSTER_WORKERS 2
  ensure_env_default CLUSTER_MAX 2
  ensure_env_default MONGODB_MAX_POOL_SIZE 25
  ensure_env_default MONGODB_MIN_POOL_SIZE 2
  # One-time upgrade from legacy single-process default
  if grep -qE '^CLUSTER_WORKERS=0[[:space:]]*$' "$env_file" 2>/dev/null; then
    ensure_env_force CLUSTER_WORKERS 2
    log_ok "Enabled CLUSTER_WORKERS=2 (multi-core; set 0 to disable)"
  fi
  # WiredTiger cache cap so Node has RAM (idempotent)
  if declare -F ensure_mongod_wiredtiger_cache >/dev/null 2>&1; then
    ensure_mongod_wiredtiger_cache || true
  fi
  ensure_env_force TRUSTED_PROXIES '127.0.0.1,::1'
  ensure_env_force WAF_TRUSTED_PROXIES '127.0.0.1,::1'
  # Default off; superadmin toggle in DB wins at runtime (do not force every update)
  ensure_env_default WAF_ENABLED 'false'
  ensure_env_default WAF_TARPIT 'false'
  # Point Mongo URI at host loopback if a Docker hostname remained
  if declare -F normalize_mongodb_uri_to_localhost >/dev/null 2>&1; then
    normalize_mongodb_uri_to_localhost
  fi
}

migrate_systemd_service() {
  mkdir -p /var/log/foodmood
  chown "$APP_USER:$APP_USER" /var/log/foodmood
  chmod 750 /var/log/foodmood

  migrate_env_keys

  if systemctl list-unit-files food.service >/dev/null 2>&1; then
    systemctl disable food 2>/dev/null || true
    systemctl stop food 2>/dev/null || true
    rm -f /etc/systemd/system/food.service
  fi

  if [[ -f "${INSTALL_DIR}/deploy/foodmood.service" ]]; then
    cp "${INSTALL_DIR}/deploy/foodmood.service" "/etc/systemd/system/${SERVICE_NAME}.service"
    systemctl daemon-reload
    systemctl enable "$SERVICE_NAME"
  fi

  chmod +x "${INSTALL_DIR}/deploy/"*.sh 2>/dev/null || true
}

# ── Backups, staging build, rollback ──────────────────────────
mongo_uri_from_env() {
  grep '^MONGODB_URI=' "${INSTALL_DIR}/.env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true
}

COUNT_COLLECTIONS=(users ldapprofiles orders payments guests foods discountcodes)

# "users=12 orders=3400 …" — "?" for a collection that could not be counted
snapshot_counts() {
  local uri out js
  uri="$(mongo_uri_from_env)"
  command -v mongosh >/dev/null 2>&1 && [[ -n "$uri" ]] || { echo ""; return 0; }
  local list
  list="$(printf "'%s'," "${COUNT_COLLECTIONS[@]}")"
  js="const c=[${list%,}];"
  js+="print(c.map(n=>{try{return n+'='+db.getCollection(n).countDocuments({})}catch(e){return n+'=?'}}).join(' '))"
  out="$(mongosh --quiet "$uri" --eval "$js" 2>/dev/null | tail -n1 | tr -d '\r' || true)"
  echo "$out"
}

count_of() {
  local counts="$1" name="$2" kv
  for kv in $counts; do
    [[ "${kv%%=*}" == "$name" ]] && { echo "${kv#*=}"; return 0; }
  done
  echo "?"
}

ensure_mongo_tools() {
  command -v mongodump >/dev/null 2>&1 && command -v mongorestore >/dev/null 2>&1 && return 0
  log_warn "mongodump not found — installing MongoDB database tools…"
  apt-get install -y -qq mongodb-database-tools >/dev/null 2>&1 \
    || apt-get install -y -qq mongodb-org-tools >/dev/null 2>&1 || true
  command -v mongodump >/dev/null 2>&1 && command -v mongorestore >/dev/null 2>&1
}

latest_backup_dir() {
  ls -1dt "${BACKUP_ROOT}"/update-* 2>/dev/null | head -n1 || true
}

list_backups() {
  local d size
  ui_banner "FoodMood  ·  Backups"
  if ! ls -1d "${BACKUP_ROOT}"/update-* >/dev/null 2>&1; then
    log_warn "No update backups in ${BACKUP_ROOT}"
    return 0
  fi
  for d in $(ls -1dt "${BACKUP_ROOT}"/update-*); do
    size="$(du -sh "$d" 2>/dev/null | cut -f1)"
    echo -e "  ${BOLD}$(basename "$d")${NC}  ${DIM}${size}${NC}"
    [[ -f "${d}/manifest.txt" ]] && grep -E '^(from|to|date|counts)=' "${d}/manifest.txt" | sed 's/^/      /'
    [[ -d "${d}/app" ]] && echo -e "      ${DIM}code snapshot: yes (rollback possible)${NC}"
  done
  ui_blank
}

# Keep KEEP_BACKUPS backups; code snapshots (large) only for the newest KEEP_CODE_SNAPSHOTS
prune_backups() {
  local i=0 d
  for d in $(ls -1dt "${BACKUP_ROOT}"/update-* 2>/dev/null); do
    i=$((i + 1))
    if (( i > KEEP_BACKUPS )); then
      rm -rf "$d"
    elif (( i > KEEP_CODE_SNAPSHOTS )); then
      rm -rf "${d}/app"
    fi
  done
}

# Free space check: app code + uncompressed data size (dump is gzip, so this is generous)
check_backup_space() {
  local uri data_kb app_kb need_kb free_kb
  uri="$(mongo_uri_from_env)"
  data_kb="$(mongosh --quiet "$uri" --eval 'print(Math.ceil((db.stats().dataSize||0)/1024))' 2>/dev/null | tail -n1 | tr -d '\r' || true)"
  [[ "$data_kb" =~ ^[0-9]+$ ]] || data_kb=0
  app_kb="$(du -sk "$INSTALL_DIR" 2>/dev/null | cut -f1)"
  [[ "$app_kb" =~ ^[0-9]+$ ]] || app_kb=0
  need_kb=$(( app_kb + data_kb + 512 * 1024 ))
  free_kb="$(df -Pk "$BACKUP_ROOT" | awk 'NR==2 {print $4}')"
  if [[ "$free_kb" =~ ^[0-9]+$ ]] && (( free_kb < need_kb )); then
    log_err "Not enough disk space for a safe backup: need ~$((need_kb / 1024)) MB, free $((free_kb / 1024)) MB in ${BACKUP_ROOT}"
    log_dim "Free some space and run the update again; existing backups were not deleted."
    return 1
  fi
  return 0
}

UPDATE_BACKUP_DIR=""
PRE_COUNTS=""

# Everything needed to get back to the current state, taken before any change.
create_update_backup() {
  local old_version="$1" new_version="$2" source_commit="$3" uri dir files=()
  uri="$(mongo_uri_from_env)"
  mkdir -p "$BACKUP_ROOT"
  chmod 700 "$BACKUP_ROOT"
  check_backup_space || return 1

  dir="${BACKUP_ROOT}/update-$(date +%Y%m%d-%H%M%S)-v${old_version}"
  mkdir -p "$dir"
  chmod 700 "$dir"

  PRE_COUNTS="$(snapshot_counts)"
  local collection count
  for collection in "${COUNT_COLLECTIONS[@]}"; do
    count="$(count_of "$PRE_COUNTS" "$collection")"
    if [[ ! "$count" =~ ^[0-9]+$ ]]; then
      log_err "Cannot verify pre-update count for ${collection}; refusing to update"
      rm -rf "$dir"
      return 1
    fi
  done

  log_info "MongoDB dump…"
  if ! ensure_mongo_tools; then
    log_err "mongodump/mongorestore unavailable — refusing to update without a database backup"
    log_dim "Install mongodb-database-tools and retry."
    rm -rf "$dir"
    return 1
  fi
  if ! mongodump --uri="$uri" --archive="${dir}/db.archive.gz" --gzip >"${dir}/mongodump.log" 2>&1 \
     || [[ ! -s "${dir}/db.archive.gz" ]] || ! gzip -t "${dir}/db.archive.gz" 2>/dev/null; then
    log_err "Database backup failed — update aborted, nothing was changed"
    log_dim "$(tail -n 5 "${dir}/mongodump.log" 2>/dev/null)"
    rm -rf "$dir"
    return 1
  fi
  log_ok "Database dumped ($(du -h "${dir}/db.archive.gz" | cut -f1))"

  log_info "Receipts, uploads, certificates, .env…"
  for f in .env backend/storage backend/public/uploads certs/ssl; do
    [[ -e "${INSTALL_DIR}/${f}" ]] && files+=("$f")
  done
  if (( ${#files[@]} )); then
    tar -czf "${dir}/files.tar.gz" -C "$INSTALL_DIR" "${files[@]}"
    chmod 600 "${dir}/files.tar.gz"
  fi
  log_ok "Files archived (${files[*]:-none})"

  log_info "Snapshot of current code (for rollback)…"
  rsync -a "${PRESERVE_EXCLUDES[@]}" --exclude '/frontend/node_modules/' "${INSTALL_DIR}/" "${dir}/app/"
  [[ -f /etc/systemd/system/${SERVICE_NAME}.service ]] && cp -a "/etc/systemd/system/${SERVICE_NAME}.service" "${dir}/systemd.service"
  [[ -f /etc/nginx/sites-available/food ]] && cp -a /etc/nginx/sites-available/food "${dir}/nginx.site"
  log_ok "Code snapshot ready"

  {
    echo "from=v${old_version}"
    echo "to=v${new_version} (${TAG:-$BRANCH} @ ${source_commit})"
    echo "date=$(date '+%Y-%m-%d %H:%M:%S %Z')"
    echo "counts=${PRE_COUNTS}"
  } >"${dir}/manifest.txt"
  UPDATE_BACKUP_DIR="$dir"
  log_ok "Backup: ${dir}"
}

# Build the new version in the temp clone, so a broken build never reaches /opt/food.
stage_build() {
  local source_dir="$1"
  log_info "Installing dependencies in staging…"
  if ! (cd "$source_dir" && npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1); then
    (cd "$source_dir" && npm install --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com >/dev/null 2>&1) || {
      log_err "npm install failed for the new version — update aborted, live site untouched"
      return 1
    }
  fi
  log_info "Building SPA and client bundles in staging…"
  if (cd "$source_dir" && npm run vendor:sync >/dev/null 2>&1 && npm run build >/dev/null 2>&1); then
    log_ok "New version built"
  else
    log_warn "Build failed in staging — using the prebuilt SPA shipped in the release"
  fi
  if [[ ! -s "${source_dir}/backend/public/spa/index.html" ]]; then
    log_err "Release has no SPA bundle (backend/public/spa/index.html) — update aborted, live site untouched"
    return 1
  fi
  # Load every route module (pulls in controllers/services/models) without starting the server
  if ! (cd "$source_dir" && node --check backend/server.js \
        && node -e "for (const f of require('fs').readdirSync('backend/src/routes')) require('./backend/src/routes/' + f); process.exit(0)") \
        >"${source_dir}/.stage-check.log" 2>&1; then
    log_err "New backend does not load — update aborted, live site untouched"
    log_dim "$(tail -n 8 "${source_dir}/.stage-check.log")"
    return 1
  fi
  log_ok "New backend loads"
}

# Package metadata is optional for the app update. Bound network and lock waits
# so an unreachable apt mirror cannot leave the updater stuck at step 3.
update_mongodb_security_patches() {
  local mongo_installed mongo_candidate status
  if [[ "$NO_BACKUP" -ne 0 ]] || ! command -v mongod >/dev/null 2>&1 \
      || ! dpkg-query -W mongodb-org-server >/dev/null 2>&1; then
    log_warn "MongoDB package update skipped (no backup or no host mongodb-org-server package)"
    return 0
  fi

  log_info "Refreshing package metadata (up to 120 seconds; repository progress follows)..."
  if timeout --signal=TERM --kill-after=15s 120s \
      apt-get -o Acquire::Retries=0 -o Acquire::http::Timeout=20 \
      -o Acquire::https::Timeout=20 -o APT::Update::Error-Mode=any \
      -o DPkg::Lock::Timeout=30 update; then
    log_ok "Package metadata refreshed"
  else
    status=$?
    log_warn "Package metadata failed or timed out (exit ${status}); MongoDB patch check skipped"
    log_warn "Application update will continue. Check apt repositories and retry the MongoDB patch later."
    return 0
  fi

  mongo_installed="$(dpkg-query -W -f='${Version}' mongodb-org-server)"
  mongo_candidate="$(apt-cache policy mongodb-org-server | awk '/Candidate:/ { print $2; exit }')"
  if [[ -z "$mongo_candidate" || "$mongo_candidate" == "(none)" ]]; then
    log_warn "MongoDB package candidate unavailable; patch check skipped"
  elif [[ "${mongo_candidate%%.*}" != "${mongo_installed%%.*}" ]]; then
    log_warn "MongoDB candidate ${mongo_candidate} changes major version; patch upgrade skipped"
  elif dpkg --compare-versions "$mongo_candidate" gt "$mongo_installed"; then
    log_info "Upgrading MongoDB server ${mongo_installed} -> ${mongo_candidate} (up to 10 minutes)..."
    if ! timeout --signal=TERM --kill-after=30s 600s \
        apt-get -o Acquire::Retries=0 -o Acquire::http::Timeout=20 \
        -o Acquire::https::Timeout=20 -o DPkg::Lock::Timeout=60 \
        install -y --only-upgrade mongodb-org-server; then
      log_err "MongoDB security update failed or timed out; application files were not changed"
      log_dim "Check: sudo dpkg --configure -a && sudo apt-get -f install"
      return 1
    fi
    systemctl restart mongod
    wait_for_mongodb "MongoDB after security update" || {
      log_err "MongoDB did not restart after security update"
      return 1
    }
  else
    log_ok "MongoDB server is at the newest package in its configured repository (${mongo_installed})"
  fi
}

# Restore the code snapshot of a backup dir (DB and runtime data are left as they are).
restore_code_snapshot() {
  local dir="$1"
  if [[ ! -d "${dir}/app" ]]; then
    log_err "No code snapshot in ${dir}"
    return 1
  fi
  log_warn "Restoring previous code from ${dir}…"
  systemctl stop "$SERVICE_NAME" 2>/dev/null || true
  rsync -a --delete "${PRESERVE_EXCLUDES[@]}" "${dir}/app/" "${INSTALL_DIR}/"
  if [[ -f "${dir}/systemd.service" ]]; then
    cp -a "${dir}/systemd.service" "/etc/systemd/system/${SERVICE_NAME}.service"
    systemctl daemon-reload
  fi
  if [[ -f "${dir}/nginx.site" ]]; then
    cp -a "${dir}/nginx.site" /etc/nginx/sites-available/food
    nginx -t >/dev/null 2>&1 && systemctl reload nginx 2>/dev/null || true
  fi
  chown -R "$APP_USER:$APP_USER" "$INSTALL_DIR"
  chmod 600 "${INSTALL_DIR}/.env"
  systemctl start "$SERVICE_NAME"
  if wait_for_api_health 30; then
    log_ok "Previous version is running again: v$(read_installed_version)"
  else
    log_err "Previous version did not become healthy — check: journalctl -u ${SERVICE_NAME} -n 60"
    return 1
  fi
}

# Set once the backup exists and files are about to change; cleared when the new version is healthy.
ROLLBACK_ARMED=0
SERVICE_STOPPED_FOR_BACKUP=0

fail_update() {
  log_err "Update failed: $1"
  exit 1
}

# EXIT trap: any failure (set -e, fail_update) while armed rolls the code back.
# (An ERR trap with set -E would also fire inside $(...) in lib.sh and roll back by mistake.)
on_exit() {
  local rc=$?
  set +e
  if [[ "$rc" -ne 0 && "$ROLLBACK_ARMED" -eq 1 && -n "$UPDATE_BACKUP_DIR" ]]; then
    ROLLBACK_ARMED=0
    log_err "Update did not complete — rolling back to the previous version"
    restore_code_snapshot "$UPDATE_BACKUP_DIR"
    if ! systemctl is-active --quiet "$SERVICE_NAME"; then
      systemctl start "$SERVICE_NAME" 2>/dev/null || true
    fi
    log_warn "The pre-update database backup is available for inspection or recovery:"
    log_dim "${UPDATE_BACKUP_DIR}/db.archive.gz"
    log_dim "Only if data looks wrong: sudo bash ${INSTALL_DIR}/deploy/update.sh --restore-db ${UPDATE_BACKUP_DIR} --yes"
  elif [[ "$rc" -ne 0 && "$SERVICE_STOPPED_FOR_BACKUP" -eq 1 ]]; then
    systemctl start "$SERVICE_NAME" 2>/dev/null || true
  fi
  [[ -n "$CLONE_DIR" ]] && rm -rf "$CLONE_DIR"
  exit "$rc"
}

# After restart: no core collection may have fewer rows than before the update.
verify_data_counts() {
  local post name before after lost=0
  [[ -n "$PRE_COUNTS" ]] || { log_err "Pre-update counts unavailable"; return 1; }
  post="$(snapshot_counts)"
  for name in "${COUNT_COLLECTIONS[@]}"; do
    before="$(count_of "$PRE_COUNTS" "$name")"
    after="$(count_of "$post" "$name")"
    if [[ ! "$before" =~ ^[0-9]+$ || ! "$after" =~ ^[0-9]+$ ]]; then
      log_err "Could not verify ${name} record count"
      lost=1
      continue
    fi
    if (( after < before )); then
      log_err "Data check: ${name} ${before} → ${after}"
      lost=1
    fi
  done
  ui_kv "Before" "$PRE_COUNTS"
  ui_kv "After"  "$post"
  if (( lost )); then
    log_err "Some records are missing after the update!"
    log_dim "Restore the pre-update database: sudo bash ${INSTALL_DIR}/deploy/update.sh --restore-db ${UPDATE_BACKUP_DIR} --yes"
    return 1
  fi
  log_ok "Data check passed — no records lost"
}

# Manual DB restore from an update backup (takes a fresh safety dump first).
restore_database() {
  local dir="${RESTORE_DIR:-$(latest_backup_dir)}" uri safety
  load_lib || exit 1
  if [[ -z "$dir" || ! -s "${dir}/db.archive.gz" ]]; then
    log_err "No database backup found (${dir:-none}). See: update.sh --list-backups"
    exit 1
  fi
  ui_banner "FoodMood  ·  Restore database"
  ui_kv "From" "$dir"
  [[ -f "${dir}/manifest.txt" ]] && sed 's/^/    /' "${dir}/manifest.txt"
  if [[ "$ASSUME_YES" -ne 1 ]]; then
    log_warn "This REPLACES the current database with the backup (changes since then are lost)."
    log_dim "Re-run with --yes to confirm."
    exit 1
  fi
  ensure_mongo_tools || { log_err "mongorestore unavailable"; exit 1; }
  uri="$(mongo_uri_from_env)"
  safety="${BACKUP_ROOT}/pre-restore-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$safety" && chmod 700 "$safety"
  log_info "Safety dump of the current database…"
  mongodump --uri="$uri" --archive="${safety}/db.archive.gz" --gzip >/dev/null 2>&1 \
    || { log_err "Safety dump failed — restore aborted"; exit 1; }
  log_ok "Current database saved to ${safety}/db.archive.gz"

  systemctl stop "$SERVICE_NAME" 2>/dev/null || true
  if mongorestore --uri="$uri" --archive="${dir}/db.archive.gz" --gzip --drop >"${safety}/mongorestore.log" 2>&1; then
    log_ok "Database restored"
  else
    log_err "mongorestore failed — see ${safety}/mongorestore.log"
    log_dim "Undo: sudo bash ${INSTALL_DIR}/deploy/update.sh --restore-db ${safety} --yes"
    systemctl start "$SERVICE_NAME" 2>/dev/null || true
    exit 1
  fi
  if [[ -f "${dir}/files.tar.gz" ]]; then
    tar -xzf "${dir}/files.tar.gz" -C "$INSTALL_DIR" backend/storage backend/public/uploads 2>/dev/null || true
    chown -R "$APP_USER:$APP_USER" "${INSTALL_DIR}/backend/storage" "${INSTALL_DIR}/backend/public/uploads" 2>/dev/null || true
    log_ok "Payment receipts and uploads restored"
  fi
  systemctl start "$SERVICE_NAME"
  wait_for_api_health 30 && log_ok "Service healthy" || log_warn "Service not healthy yet — journalctl -u ${SERVICE_NAME} -n 60"
  log_dim "Undo this restore: sudo bash ${INSTALL_DIR}/deploy/update.sh --restore-db ${safety} --yes"
}

fetch_source() {
  CLONE_DIR="$(mktemp -d /tmp/food-update-XXXXXX)"
  log_info "Fetching source from ${REPO_URL}…"
  if [[ -n "$TAG" ]]; then
    log_dim "tag ${TAG}"
    git clone --depth 1 --branch "$TAG" "$REPO_URL" "$CLONE_DIR" >/dev/null
  else
    log_dim "branch ${BRANCH}"
    git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$CLONE_DIR" >/dev/null
  fi
  log_ok "Source ready"
}

# Migrate leftover Docker installs back to host mongod + systemd.
exit_docker_to_bare_metal_if_needed() {
  local marker="${INSTALL_DIR}/.docker-deployed"
  local envf="${INSTALL_DIR}/.env.docker"
  if [[ ! -f "$marker" && ! -f "$envf" ]]; then
    return 0
  fi
  if ! command -v docker >/dev/null 2>&1; then
    rm -f "$marker" "$envf"
    return 0
  fi
  if ! docker info >/dev/null 2>&1; then
    log_warn "Docker is not running — clearing deploy markers only"
    rm -f "$marker" "$envf"
    return 0
  fi

  ui_blank
  echo -e "  ${BOLD}${CYAN}·${NC}  ${BOLD}Legacy Docker detected${NC}"
  ui_rule
  log_info "Moving data to host mongod and removing containers…"
  local compose_file="${INSTALL_DIR}/docker-compose.yml"
  local dump_file="${INSTALL_DIR}/backups/docker-exit-$(date +%Y%m%d-%H%M%S).archive"
  local db_name="${DB_NAME:-food_ordering}"
  mkdir -p "${INSTALL_DIR}/backups"

  if [[ -f "$compose_file" ]]; then
    if [[ -f "$envf" ]] && docker compose -f "$compose_file" --env-file "$envf" ps -q mongo 2>/dev/null | grep -q .; then
      log_info "Dumping MongoDB (${db_name}) from container…"
      if docker compose -f "$compose_file" --env-file "$envf" exec -T mongo \
          mongodump --archive --gzip --db "$db_name" >"$dump_file" 2>/dev/null \
        && [[ -s "$dump_file" ]]; then
        systemctl start mongod 2>/dev/null || true
        sleep 2
        if command -v mongorestore >/dev/null 2>&1; then
          mongorestore --archive="$dump_file" --gzip --drop --db="$db_name" >/dev/null 2>&1 \
            && log_ok "Data restored to host mongod (${db_name})" \
            || log_warn "mongorestore failed — dump kept at ${dump_file}"
        else
          log_warn "mongorestore not installed — dump kept at ${dump_file}"
        fi
      else
        log_warn "Docker Mongo dump failed"
        rm -f "$dump_file"
      fi
    fi
    log_info "Stopping containers…"
    if [[ -f "$envf" ]]; then
      docker compose -f "$compose_file" --env-file "$envf" down --remove-orphans 2>/dev/null || true
    else
      docker compose -f "$compose_file" down --remove-orphans 2>/dev/null || true
    fi
  fi

  systemctl enable mongod 2>/dev/null || true
  systemctl start mongod 2>/dev/null || true
  if [[ -f /etc/nginx/sites-available/food ]]; then
    sed -i 's|proxy_pass http://127.0.0.1:8080|proxy_pass http://127.0.0.1:3000|g' /etc/nginx/sites-available/food || true
    nginx -t >/dev/null 2>&1 && systemctl reload nginx || true
  fi
  rm -f "$marker" "$envf"
  log_ok "Docker exit complete — continuing bare-metal update"
  ui_blank
}

apply_update() {
  local source_dir="$1"
  local old_version new_version source_commit server_ip login_probe site_checks

  old_version="$(read_installed_version)"
  new_version="$(read_package_version "${source_dir}/package.json")"
  source_commit="$(read_git_commit "$source_dir")"

  if [[ ! -d "$INSTALL_DIR" ]]; then
    log_err "Install path ${INSTALL_DIR} not found. Run install.sh first."
    exit 1
  fi

  if [[ ! -f "${INSTALL_DIR}/.env" ]]; then
    log_err ".env missing in ${INSTALL_DIR} — refusing to update."
    exit 1
  fi

  # Remove the legacy rule before staging or MongoDB patching: a failed update
  # must not leave root execution of the app-writable SSL script available.
  if grep -qF "${INSTALL_DIR}/deploy/apply-custom-ssl.sh" /etc/sudoers.d/foodmood-ssl 2>/dev/null; then
    rm -f /etc/sudoers.d/foodmood-ssl
    log_warn "Removed legacy app-writable SSL sudo access"
  fi

  server_ip="$(detect_server_ip)"

  UPDATE_STEP=0
  UPDATE_STEPS_TOTAL=13

  ui_banner "FoodMood  ·  Update"
  ui_kv "From"    "v${old_version}"
  ui_kv "To"      "v${new_version}  ·  ${TAG:-$BRANCH} @ ${source_commit}"
  ui_kv "Target"  "${INSTALL_DIR}"
  ui_kv "Mode"    "bare-metal (systemd + host MongoDB + Nginx)"
  ui_blank

  ui_step "Prepare new version (staging)"
  stage_build "$source_dir" || exit 1

  ui_step "Backup data & current version"
  if [[ "$NO_BACKUP" -eq 1 ]]; then
    log_err "--no-backup is disabled: this update requires a verified database backup"
    exit 1
  fi
  if ! systemctl is-active --quiet "$SERVICE_NAME"; then
    log_err "Application service is not running; refusing to take an unverifiable update snapshot"
    exit 1
  fi
  systemctl stop "$SERVICE_NAME"
  SERVICE_STOPPED_FOR_BACKUP=1
  if systemctl is-active --quiet "$SERVICE_NAME"; then
    log_err "Application service did not stop; refusing an inconsistent backup"
    exit 1
  fi
  create_update_backup "$old_version" "$new_version" "$source_commit" || exit 1
  ROLLBACK_ARMED=1

  ui_step "MongoDB security patches"
  update_mongodb_security_patches || exit 1

  ui_step "Sync application files"
  log_info "Preserving .env, receipts, uploads, certificates, logs and backups…"
  mkdir -p "${INSTALL_DIR}/backend/public/uploads/foods" \
           "${INSTALL_DIR}/backend/storage" \
           "${INSTALL_DIR}/certs/ssl"
  rsync -a --delete \
    "${PRESERVE_EXCLUDES[@]}" \
    --exclude node_modules \
    "$source_dir/" "$INSTALL_DIR/"

  chown -R "$APP_USER:$APP_USER" "$INSTALL_DIR"
  chmod 600 "${INSTALL_DIR}/.env"

  rm -rf "${INSTALL_DIR}/node_modules/puppeteer" 2>/dev/null || true
  if [[ -f "${INSTALL_DIR}/.env" ]]; then
    sed -i '/^PUPPETEER_/d' "${INSTALL_DIR}/.env" 2>/dev/null || true
  fi
  log_ok "Files synced"

  ui_step "Install dependencies"
  log_info "npm install --omit=dev…"
  if ! sudo -u "$APP_USER" bash -c "cd '$INSTALL_DIR' && npm install --omit=dev"; then
    log_warn "npmjs.org unreachable — trying npmmirror.com…"
    sudo -u "$APP_USER" bash -c "cd '$INSTALL_DIR' && npm install --omit=dev --registry=https://registry.npmmirror.com"
  fi
  log_ok "Dependencies installed"

  ui_step "Assets"
  log_info "Vendor fonts (SPA was built in staging)…"
  sudo -u "$APP_USER" bash -c "cd '$INSTALL_DIR' && npm run vendor:sync"
  chmod -R a+rX "${INSTALL_DIR}/backend/public" 2>/dev/null || true
  log_ok "Assets ready"

  ui_step "Migrate service & environment"
  migrate_systemd_service
  log_ok "systemd unit and .env keys updated"

  ui_step "MongoDB"
  log_info "Ensuring mongod is healthy…"
  ensure_services_running
  repair_mongodb_from_env || log_warn "MongoDB repair pass 1 had issues — continuing"
  log_ok "MongoDB check finished"

  ui_step "Recover application data"
  # A version update must never select and restore an older database dump.
  log_info "Automatic database recovery is skipped during updates"
  ensure_superadmin_exists || log_warn "Superadmin ensure skipped"
  log_ok "Data recovery pass finished"

  ui_step "PDF runtime"
  log_info "Chrome / Chromium for report PDFs…"
  ensure_chrome_for_pdf || true
  ensure_pdf_runtime_dirs
  configure_chrome_env
  log_ok "PDF runtime prepared"

  ui_step "HTTPS / Nginx"
  configure_tls_deployment || fail_update "HTTPS / Nginx configuration failed"

  ui_step "Restart & health checks"
  log_info "Restarting ${SERVICE_NAME}…"
  systemctl restart "$SERVICE_NAME"
  SERVICE_STOPPED_FOR_BACKUP=0
  sleep 2

  if ! repair_mongodb_from_env; then
    log_err "MongoDB repair failed after restart — login will not work"
    run_diagnose "$server_ip"
    fail_update "MongoDB not reachable after restart"
  fi

  local mongo_query
  mongo_query="$(test_mongodb_app_query)"
  if [[ "$mongo_query" != OK:* ]]; then
    log_err "MongoDB query test failed: ${mongo_query#FAIL:}"
    run_diagnose "$server_ip"
    fail_update "MongoDB query test failed"
  fi
  log_ok "MongoDB ready (${mongo_query#OK:})"

  if ! wait_for_api_health 30; then
    log_warn "API not healthy yet — retrying repair and restart…"
    repair_mongodb_from_env || true
    systemctl restart "$SERVICE_NAME"
    if ! wait_for_api_health 20; then
      log_err "Health check failed. Logs: journalctl -u ${SERVICE_NAME} -n 40"
      run_diagnose "$server_ip"
      fail_update "new version did not become healthy"
    fi
  fi
  log_ok "API health check passed"

  installed_after="$(read_installed_version)"
  if [[ "$installed_after" != "$new_version" ]]; then
    fail_update "package.json on disk is v${installed_after} (expected v${new_version})"
  fi
  log_ok "Installed version confirmed: v${installed_after}"

  verify_data_counts || fail_update "database record count verification failed"
  # Keep rollback available until the public HTTPS and login probes pass.

  # Persist + show DB version + data counts (helps empty-DB diagnosis)
  if [[ -x "${INSTALL_DIR}/deploy/restore-data.sh" ]]; then
    uri_dbg="$(grep '^MONGODB_URI=' "${INSTALL_DIR}/.env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
    if [[ -n "$uri_dbg" ]]; then
      db_ver="$(mongosh --quiet "$uri_dbg" --eval 'const s=db.appsettings.findOne({key:"default"})||{}; print(s.appVersion||"(syncing…)")' 2>/dev/null || echo '?')"
      u_count="$(mongosh --quiet "$uri_dbg" --eval 'print(db.users.estimatedDocumentCount())' 2>/dev/null || echo '?')"
      o_count="$(mongosh --quiet "$uri_dbg" --eval 'print(db.orders.estimatedDocumentCount())' 2>/dev/null || echo '?')"
      ui_kv "DB version" "${db_ver}"
      ui_kv "Users / Orders" "${u_count} / ${o_count}"
      if [[ "$u_count" == "0" || "$u_count" == "?" ]]; then
        log_warn "Database looks empty — run: sudo bash ${INSTALL_DIR}/deploy/restore-data.sh --scan"
      fi
    fi
  fi

  ui_step "Verify site"
  log_info "Fonts, HTTPS, login probe…"
  site_checks="$(verify_fonts_and_site "$server_ip")"
  log_dim "${site_checks}"
  if [[ "$site_checks" != *"node_font=200"* || "$site_checks" != *"https_login=200"* \
      || "$site_checks" != *"https_css=200"* || "$site_checks" != *"https_theme=200"* ]]; then
    fail_update "public site or required assets did not return HTTP 200"
  fi

  source_nginx_tls_lib || fail_update "Nginx verification library is missing"
  verify_https_only_deployment "$server_ip" || fail_update "HTTPS redirect or asset verification failed"
  log_ok "HTTPS / port 443 / CSS checks passed"

  login_probe="$(test_login_api "$server_ip")"
  if [[ "${login_probe%%|*}" == "401" || "${login_probe%%|*}" == "400" ]]; then
    log_ok "Login API reachable (HTTP ${login_probe%%|*})"
  elif [[ "${login_probe%%|*}" == "503" ]] || echo "${login_probe#*|}" | grep -q 'در دسترس نمی'; then
    log_err "Login still blocked — MongoDB may be down"
    run_diagnose "$server_ip"
    exit 1
  else
    fail_update "Login probe failed: HTTP ${login_probe%%|*}"
  fi

  ROLLBACK_ARMED=0
  # Keep prior backups as well as this update's snapshot; retention is a
  # separate operator decision and must not remove recovery points here.

  if test_pdf_browser; then
    log_ok "PDF browser executable by ${APP_USER}"
  else
    log_warn "PDF browser check failed — install Chrome/Chromium if reports need PDF"
  fi

  ensure_superadmin_exists || true

  log_warn "If login/settings still blocked: sudo bash ${INSTALL_DIR}/deploy/emergency-unlock.sh"
  if [[ -n "$UPDATE_BACKUP_DIR" ]]; then
    log_info "Pre-update backup: ${UPDATE_BACKUP_DIR}"
    log_dim "Go back to v${old_version}: sudo bash ${INSTALL_DIR}/deploy/update.sh --rollback"
  fi

  local public_url
  public_url="$(grep '^APP_URL=' "${INSTALL_DIR}/.env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  ui_success_card "$new_version" "$source_commit" "${public_url:-https://${server_ip}}/login"

  if [[ -n "${AUTO_SUPERADMIN_PASS:-}" ]]; then
    echo -e "  ${YELLOW}${BOLD}╔══════════════════════════════════════════════════════════╗${NC}"
    echo -e "  ${YELLOW}${BOLD}║  SAVE THESE SUPERADMIN CREDENTIALS (shown once)          ║${NC}"
    echo -e "  ${YELLOW}${BOLD}╚══════════════════════════════════════════════════════════╝${NC}"
    ui_kv "Username" "${SUPERADMIN_USER:-superadmin}"
    ui_kv "Password" "${AUTO_SUPERADMIN_PASS}"
    [[ -n "${AUTO_SUPERADMIN_NOTE:-}" ]] && ui_kv "Saved in" "${AUTO_SUPERADMIN_NOTE}"
    log_warn "Copy the Second-factor token from the reset output above — required at login."
    ui_blank
  elif [[ -n "$SUPERADMIN_PASS" ]]; then
    log_ok "Superadmin password was reset as requested"
    ui_blank
  fi
  log_warn "Self-signed cert: browser may show ${BOLD}Not Secure${NC} — accept once or upload a cert in Superadmin."
  ui_blank

  {
    echo ""
    echo "─── Last update ───────────────────────────────────────────────"
    echo "  Version     : v${new_version}"
    echo "  Git commit  : ${source_commit}"
    echo "  Git ref     : ${TAG:-$BRANCH}"
    echo "  Backup      : ${UPDATE_BACKUP_DIR:-none}"
    echo "  Date        : $(date '+%Y-%m-%d %H:%M:%S %Z')"
    echo "  App URL     : https://${server_ip}"
    echo "  Mode        : bare-metal"
    if [[ -n "${AUTO_SUPERADMIN_PASS:-}" ]]; then
      echo "  Superadmin  : ${SUPERADMIN_USER:-superadmin} / ${AUTO_SUPERADMIN_PASS}"
    fi
  } >> "${INSTALL_DIR}/INSTALL_INFO.txt" 2>/dev/null || true
}

CLONE_DIR=""

main() {
  require_root
  export DEBIAN_FRONTEND=noninteractive
  command -v git >/dev/null 2>&1 || { apt-get update -qq; apt-get install -y -qq git rsync curl python3; }

  # One update/restore at a time
  exec 9>/var/lock/foodmood-update.lock
  if ! flock -n 9; then
    log_err "Another FoodMood update/restore is running"
    exit 1
  fi

  if [[ "$LIST_BACKUPS" -eq 1 ]]; then
    list_backups
    exit 0
  fi

  if [[ "$DO_RESTORE_DB" -eq 1 ]]; then
    restore_database
    exit 0
  fi

  if [[ "$DO_ROLLBACK" -eq 1 ]]; then
    load_lib || exit 1
    local d dir=""
    for d in $(ls -1dt "${BACKUP_ROOT}"/update-* 2>/dev/null); do
      [[ -d "${d}/app" ]] && { dir="$d"; break; }
    done
    [[ -n "$dir" ]] || { log_err "No code snapshot to roll back to (see --list-backups)"; exit 1; }
    ui_banner "FoodMood  ·  Rollback"
    ui_kv "Current" "v$(read_installed_version)"
    ui_kv "Restore" "$(grep '^from=' "${dir}/manifest.txt" 2>/dev/null | cut -d= -f2)  (${dir})"
    restore_code_snapshot "$dir" || exit 1
    log_dim "Database was not changed. If needed: update.sh --restore-db ${dir} --yes"
    exit 0
  fi

  if [[ "$LIST_TAGS" -eq 1 ]]; then
    ui_banner "FoodMood  ·  Tags"
    list_remote_tags
    ui_blank
    exit 0
  fi

  if [[ "$SHOW_STATUS" -eq 1 ]]; then
    show_status
    exit 0
  fi

  if [[ "$DIAGNOSE_ONLY" -eq 1 ]]; then
    load_lib || exit 1
    run_diagnose "$(detect_server_ip)"
    exit 0
  fi

  if [[ "$REPAIR_DB_ONLY" -eq 1 ]]; then
    load_lib || exit 1
    local server_ip
    server_ip="$(detect_server_ip)"
    ui_banner "FoodMood  ·  MongoDB repair"
    log_info "Repair only (no code sync)…"
    ensure_services_running
    if ! repair_mongodb_from_env; then
      run_diagnose "$server_ip"
      exit 1
    fi
    systemctl restart "$SERVICE_NAME"
    if ! wait_for_api_health 20; then
      run_diagnose "$server_ip"
      exit 1
    fi
    if [[ -n "$SUPERADMIN_PASS" ]]; then
      reset_superadmin_credentials "$SUPERADMIN_USER" "$SUPERADMIN_PASS" || exit 1
    fi
    log_ok "Repair complete — open https://${server_ip}/login"
    ui_blank
    exit 0
  fi

  if [[ -n "$TAG" && ! "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    log_err "Invalid tag format. Example: v1.5.0"
    exit 1
  fi

  if [[ ! -d "$INSTALL_DIR" || ! -f "${INSTALL_DIR}/.env" ]]; then
    log_err "FoodMood is not installed. Run install.sh first:"
    log_dim "curl -fsSL https://raw.githubusercontent.com/5emad/FoodMood/main/deploy/install.sh | sudo bash"
    exit 1
  fi

  ui_blank
  echo -e "  ${DIM}Preparing update…${NC}"
  ui_blank

  trap on_exit EXIT
  fetch_source
  load_lib "${CLONE_DIR}/deploy/lib.sh"
  # Keep pretty loggers after lib.sh (lib may redefine them)
  log_info()  { echo -e "  ${CYAN}●${NC}  $*"; }
  log_ok()    { echo -e "  ${GREEN}✔${NC}  $*"; }
  log_warn()  { echo -e "  ${YELLOW}▲${NC}  $*"; }
  log_err()   { echo -e "  ${RED}✖${NC}  $*" >&2; }

  if [[ -f "${INSTALL_DIR}/.docker-deployed" || -f "${INSTALL_DIR}/.env.docker" ]]; then
    log_err "Legacy Docker deployment detected; automatic migration is disabled to avoid data loss"
    log_dim "Keep the containers and their volumes intact; migrate the database separately before updating."
    exit 1
  fi
  apply_update "$CLONE_DIR"
}

main "$@"
