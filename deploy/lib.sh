#!/usr/bin/env bash
# FoodMood deploy shared helpers (sourced by install.sh / update.sh)
# Do not run directly.

: "${INSTALL_DIR:=/opt/food}"
: "${APP_USER:=foodapp}"
: "${SERVICE_NAME:=foodmood}"
: "${DB_NAME:=food_ordering}"

if ! declare -F log_info >/dev/null 2>&1; then
  RED='\033[0;31m'
  GREEN='\033[0;32m'
  YELLOW='\033[1;33m'
  CYAN='\033[0;36m'
  BOLD='\033[1m'
  NC='\033[0m'
  log_info() { echo -e "${CYAN}[*]${NC} $*"; }
  log_ok()   { echo -e "${GREEN}[✓]${NC} $*"; }
  log_warn() { echo -e "${YELLOW}[!]${NC} $*"; }
  log_err()  { echo -e "${RED}[✗]${NC} $*" >&2; }
fi

detect_server_ip() {
  local ip=""
  if [[ -f "${INSTALL_DIR}/.env" ]]; then
    local app_url
    app_url="$(grep '^APP_URL=' "${INSTALL_DIR}/.env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
    app_url="${app_url#http://}"
    app_url="${app_url#https://}"
    ip="${app_url%%/*}"
    ip="${ip%%:*}"
    if ! python3 - "$ip" <<'PY' >/dev/null 2>&1
import ipaddress, sys
ipaddress.ip_address(sys.argv[1])
PY
    then
      ip=""
    fi
  fi
  if [[ -z "$ip" || "$ip" == "127.0.0.1" || "$ip" == "localhost" ]]; then
    ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  fi
  echo "${ip:-127.0.0.1}"
}

read_mongo_public_url() {
  local env_file="${1:-${INSTALL_DIR}/.env}"
  local mongo_uri url
  [[ -f "$env_file" ]] || return 0
  mongo_uri="$(grep '^MONGODB_URI=' "$env_file" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  [[ -n "$mongo_uri" ]] || return 0
  command -v mongosh >/dev/null 2>&1 || return 0
  url="$(mongosh "$mongo_uri" --quiet --eval "const s=db.appsettings.findOne({key:'default'}); if (s && s.publicUrl) print(String(s.publicUrl));" 2>/dev/null || true)"
  url="${url//$'\r'/}"
  url="${url//$'\n'/}"
  echo "$url"
}

sync_runtime_url_from_settings() {
  local env_file="${INSTALL_DIR}/.env"
  local server_ip stored_url https_url
  [[ -f "$env_file" ]] || return 0
  server_ip="$(hostname -I 2>/dev/null | awk '{print $1}' || echo 127.0.0.1)"
  stored_url="$(read_mongo_public_url "$env_file" 2>/dev/null || true)"
  stored_url="${stored_url//$'\r'/}"
  stored_url="${stored_url//$'\n'/}"
  [[ -n "$stored_url" ]] || return 0

  https_url="${stored_url#http://}"
  https_url="${https_url#https://}"
  https_url="https://${https_url%%/*}"

  if declare -F nginx_tls_set_env_kv >/dev/null 2>&1; then
    nginx_tls_set_env_kv "$env_file" "APP_URL" "$https_url"
    nginx_tls_set_env_kv "$env_file" "TRUST_TLS" "true"
    nginx_tls_set_env_kv "$env_file" "FORCE_APP_URL" "false"
    local origins="$https_url,https://${server_ip}"
    local current
    current="$(grep '^ALLOWED_ORIGINS=' "$env_file" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
    [[ -n "$current" ]] && origins="${origins},${current}"
    origins="$(echo "$origins" | tr ',' '\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' | awk 'NF && !seen[$0]++' | paste -sd, -)"
    nginx_tls_set_env_kv "$env_file" "ALLOWED_ORIGINS" "$origins"
    chown "${APP_USER}:${APP_USER}" "$env_file" 2>/dev/null || true
    chmod 600 "$env_file" 2>/dev/null || true
    log_ok "Runtime URL preserved from settings: ${https_url}"
  fi
}

url_encode() {
  python3 -c 'import urllib.parse,sys; print(urllib.parse.quote_plus(sys.argv[1]))' "$1"
}

update_env_var() {
  local key="$1" value="$2"
  local env_file="${INSTALL_DIR}/.env"
  [[ -f "$env_file" ]] || return 1
  python3 - "$env_file" "$key" "$value" <<'PY'
import sys
path, key, value = sys.argv[1:4]
lines = []
found = False
with open(path, encoding='utf-8') as f:
    for line in f:
        if line.startswith(key + '='):
            lines.append(f'{key}={value}\n')
            found = True
        else:
            lines.append(line)
if not found:
    if lines and not lines[-1].endswith('\n'):
        lines[-1] += '\n'
    lines.append(f'{key}={value}\n')
with open(path, 'w', encoding='utf-8') as f:
    f.writelines(lines)
PY
  chown "$APP_USER:$APP_USER" "$env_file"
  chmod 600 "$env_file"
}

# After Docker exit, URI may still point at hostname "mongo" / container DNS.
normalize_mongodb_uri_to_localhost() {
  local env_file="${INSTALL_DIR}/.env"
  [[ -f "$env_file" ]] || return 0
  python3 - "$env_file" <<'PY'
import re, sys
path = sys.argv[1]
with open(path, encoding='utf-8') as f:
    lines = f.readlines()
out = []
changed = False
for line in lines:
    if not line.startswith('MONGODB_URI='):
        out.append(line)
        continue
    uri = line[len('MONGODB_URI='):].rstrip('\r\n')
    new = re.sub(r'@(?:mongo|mongodb)(?::(\d+))?', lambda m: '@127.0.0.1:' + (m.group(1) or '27017'), uri)
    new = re.sub(r'@127\.0\.0\.1(?=/|\?)', '@127.0.0.1:27017', new)
    if new != uri:
        changed = True
    out.append('MONGODB_URI=' + new + '\n')
with open(path, 'w', encoding='utf-8') as f:
    f.writelines(out)
sys.exit(0 if changed else 0)
PY
  chown "$APP_USER:$APP_USER" "$env_file" 2>/dev/null || true
  chmod 600 "$env_file" 2>/dev/null || true
}

mongo_auth_uri_for() {
  local user="$1" pass="$2"
  local encoded
  encoded="$(url_encode "$pass")"
  echo "mongodb://${user}:${encoded}@127.0.0.1:27017/${DB_NAME}?authSource=${DB_NAME}"
}

find_mongo_backup_env() {
  local candidate newest="" ts best=0
  for candidate in /tmp/food-env-backup-*.env; do
    [[ -f "$candidate" ]] || continue
    ts="$(stat -c '%Y' "$candidate" 2>/dev/null || echo 0)"
    if (( ts >= best )); then
      best="$ts"
      newest="$candidate"
    fi
  done
  if [[ -n "$newest" ]]; then
    echo "$newest"
    return 0
  fi
  return 1
}

parse_mongo_uri_credentials() {
  local uri="$1"
  python3 - "$uri" <<'PY'
import sys, urllib.parse
uri = sys.argv[1]
if not uri.startswith('mongodb://'):
    sys.exit(1)
rest = uri[len('mongodb://'):]
if '@' not in rest:
    sys.exit(1)
creds, _ = rest.split('@', 1)
if ':' not in creds:
    sys.exit(1)
user, pwd = creds.split(':', 1)
print(urllib.parse.unquote_plus(user))
print(urllib.parse.unquote_plus(pwd))
PY
}

mongo_ping_server() {
  mongosh --quiet --eval 'db.runCommand({ ping: 1 }).ok' 2>/dev/null | grep -q '^1$'
}

mongo_ping() {
  local uri="${1:-}"
  if [[ -n "$uri" ]]; then
    mongosh --quiet "$uri" --eval 'db.runCommand({ ping: 1 }).ok' 2>/dev/null | grep -q '^1$'
  else
    mongo_ping_server
  fi
}

mongo_port_listening() {
  ss -tln 2>/dev/null | awk '$4 ~ /:27017$/ {found=1} END{exit !found}'
}

fix_mongod_socket() {
  local sock="/tmp/mongodb-27017.sock"
  [[ -S "$sock" ]] || return 0
  local owner
  owner="$(stat -c '%U:%G' "$sock" 2>/dev/null || echo '?:?')"
  log_warn "Removing MongoDB socket (${owner})..."
  rm -f "$sock" 2>/dev/null || true
  if [[ -S "$sock" ]]; then
    chown mongodb:mongodb "$sock" 2>/dev/null || true
    rm -f "$sock" 2>/dev/null || true
  fi
}

repair_mongod_conf() {
  local conf="/etc/mongod.conf"
  [[ -f "$conf" ]] || return 1
  if grep -Eq '^[[:space:]]*tls:' "$conf"; then
    log_err "MongoDB config contains TLS settings; refusing to rewrite them during repair"
    return 1
  fi
  cp -a "$conf" "${conf}.bak.$(date +%s)" 2>/dev/null || true
  python3 - "$conf" <<'PY'
import sys, re, time
path = sys.argv[1]
text = open(path, encoding='utf-8').read()

def find_val(pattern, default):
    m = re.search(pattern, text, re.M)
    return m.group(1).strip() if m else default

db_path = find_val(r'^\s*dbPath:\s*(.+)$', '/var/lib/mongodb')
log_path = find_val(r'^\s*path:\s*(.+)$', '/var/log/mongodb/mongod.log')
port = find_val(r'^\s*port:\s*(\d+)$', '27017')
auth = bool(re.search(r'authorization:\s*enabled', text))

body = f"""# FoodMood — repaired mongod.conf ({time.strftime('%Y-%m-%d %H:%M:%S')})
storage:
  dbPath: {db_path}
  wiredTiger:
    engineConfig:
      cacheSizeGB: 1.5

systemLog:
  destination: file
  logAppend: true
  path: {log_path}

net:
  port: {port}
  bindIp: 127.0.0.1
  unixDomainSocket:
    enabled: false

processManagement:
  timeZoneInfo: /usr/share/zoneinfo
"""
if auth:
    body += """
security:
  authorization: enabled
"""
with open(path, 'w', encoding='utf-8') as f:
    f.write(body)
print('repaired')
PY
  log_ok "Rewrote ${conf} (valid YAML, unix socket disabled)"
}

mongod_conf_valid() {
  command -v mongod >/dev/null 2>&1 || return 0
  mongod --config /etc/mongod.conf --configExpand rest --sysinfo >/dev/null 2>&1
}

fix_mongod_conf() {
  local conf="/etc/mongod.conf"
  [[ -f "$conf" ]] || return 0
  if ! mongod_conf_valid; then
    log_warn "mongod.conf is invalid — attempting a local-only repair..."
    repair_mongod_conf
    return 0
  fi
  # Do not rewrite a valid configuration: doing so could silently remove TLS,
  # authentication, or other security settings set by the server operator.
}

# Cap WiredTiger cache at 1.5GB so Node has RAM on 8GB hosts (idempotent, no full rewrite).
ensure_mongod_wiredtiger_cache() {
  local conf="/etc/mongod.conf"
  [[ -f "$conf" ]] || return 0
  if grep -qE '^\s*cacheSizeGB:' "$conf" 2>/dev/null; then
    return 0
  fi
  cp -a "$conf" "${conf}.bak.cache.$(date +%s)" 2>/dev/null || true
  python3 - "$conf" <<'PY'
import sys, re
path = sys.argv[1]
text = open(path, encoding='utf-8').read()
if re.search(r'^\s*cacheSizeGB:', text, re.M):
    print('exists')
    sys.exit(0)
block = (
    "  wiredTiger:\n"
    "    engineConfig:\n"
    "      cacheSizeGB: 1.5\n"
)
# Insert under storage: after dbPath line if present
m = re.search(r'(^storage:\s*\n(?:^[ \t]+.+\n)*)', text, re.M)
if m:
    section = m.group(1)
    if 'wiredTiger:' in section:
        section2 = re.sub(
            r'(^\s*engineConfig:\s*\n)',
            r'\1      cacheSizeGB: 1.5\n',
            section,
            count=1,
            flags=re.M,
        )
        if section2 == section:
            section2 = section.rstrip('\n') + '\n' + block
        text = text[:m.start(1)] + section2 + text[m.end(1):]
    else:
        # after first storage child line (dbPath)
        text = re.sub(
            r'(^storage:\s*\n(?:^[ \t]+\S.*\n)?)',
            r'\1' + block,
            text,
            count=1,
            flags=re.M,
        )
else:
    text = 'storage:\n  dbPath: /var/lib/mongodb\n' + block + '\n' + text
open(path, 'w', encoding='utf-8').write(text)
print('updated')
PY
  local rc=$?
  if [[ $rc -eq 0 ]]; then
    log_ok "Set WiredTiger cacheSizeGB=1.5 in ${conf}"
    systemctl restart mongod 2>/dev/null || true
  fi
  return 0
}

stop_stray_mongod_processes() {
  local pid cmd
  while read -r pid cmd; do
    [[ -n "$pid" ]] || continue
    if [[ "$cmd" != *"--fork"* ]]; then
      continue
    fi
    log_warn "Stopping stray forked mongod (pid ${pid})..."
    kill "$pid" 2>/dev/null || true
  done < <(pgrep -af '[m]ongod.*--fork' 2>/dev/null || true)
  sleep 1
}

start_mongod_via_systemd() {
  fix_mongod_filesystem
  fix_mongod_socket
  stop_stray_mongod_processes
  fix_mongod_conf
  systemctl enable mongod 2>/dev/null || true
  systemctl restart mongod 2>/dev/null || systemctl start mongod 2>/dev/null || true
  sleep 2
  if ! mongo_ping_server; then
    log_warn "mongod did not start — rewriting /etc/mongod.conf..."
    repair_mongod_conf
    fix_mongod_socket
    systemctl restart mongod 2>/dev/null || true
    sleep 3
  fi
}

ensure_mongod_running() {
  local uri="${1:-}"
  local server_up=0

  fix_mongod_conf
  fix_mongod_filesystem
  fix_mongod_socket

  if mongo_ping_server; then
    server_up=1
  else
    log_warn "MongoDB not responding — restarting via systemd..."
    start_mongod_via_systemd
    mongo_ping_server && server_up=1
    if [[ "$server_up" -ne 1 ]]; then
      fix_mongod_socket
      stop_stray_mongod_processes
      systemctl restart mongod 2>/dev/null || true
      sleep 3
      mongo_ping_server && server_up=1
    fi
  fi
  if [[ "$server_up" -ne 1 ]]; then
    log_err "mongod failed — check: journalctl -u mongod -n 30"
    return 1
  fi
  if [[ -n "$uri" ]]; then
    mongo_ping "$uri"
    return $?
  fi
  return 0
}

wait_for_mongodb() {
  local label="${1:-MongoDB}"
  local uri="${2:-}"
  local attempts="${3:-30}"
  local i
  for ((i = 1; i <= attempts; i++)); do
    if [[ -n "$uri" ]]; then
      mongo_ping "$uri" && return 0
    else
      mongo_ping_server && return 0
    fi
    if (( i % 5 == 0 )); then
      ensure_mongod_running "" || true
    fi
    sleep 2
  done
  log_err "${label} did not become ready in time."
  return 1
}

mongo_user_exists() {
  local uri="${1:-}" user="$2" result
  if [[ -n "$uri" ]]; then
    result="$(mongosh --quiet "$uri" --eval "db.getUser('${user}') ? 'yes' : 'no'" 2>/dev/null || echo "no")"
  else
    result="$(mongosh --quiet "$DB_NAME" --eval "db.getUser('${user}') ? 'yes' : 'no'" 2>/dev/null || echo "no")"
  fi
  [[ "$result" == "yes" ]]
}

mongo_create_user_js() {
  local tmp_js user="$1" pass="$2" db="$3"
  tmp_js="$(mktemp)"
  python3 - "$tmp_js" "$user" "$pass" "$db" <<'PY'
import json, sys
path, user, pwd, db = sys.argv[1:5]
body = f"""db.createUser({{
  user: {json.dumps(user)},
  pwd: {json.dumps(pwd)},
  roles: [{{ role: 'readWrite', db: {json.dumps(db)} }}]
}});"""
open(path, 'w', encoding='utf-8').write(body)
PY
  echo "$tmp_js"
}

mongo_set_user_password() {
  local user="$1" pass="$2" uri="${3:-}"
  local tmp_js encoded_pass
  encoded_pass="$(python3 -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$pass")"
  tmp_js="$(mktemp)"
  cat > "$tmp_js" <<EOF
db.updateUser('${user}', { pwd: ${encoded_pass} });
EOF
  if [[ -n "$uri" ]]; then
    mongosh --quiet "$uri" --file "$tmp_js"
  else
    mongosh --quiet "$DB_NAME" --file "$tmp_js"
  fi
  rm -f "$tmp_js"
}

mongodb_strip_auth_and_restart() {
  local conf="/etc/mongod.conf" backup
  [[ -f "$conf" ]] || return 1
  if ! grep -Eq '^[[:space:]]*bindIp:[[:space:]]*127[.]0[.]0[.]1[[:space:]]*(#.*)?$' "$conf" \
    || grep -Eq '^[[:space:]]*bindIpAll:[[:space:]]*true' "$conf"; then
    log_err "Refusing to disable MongoDB authentication without an explicit 127.0.0.1-only binding"
    return 1
  fi
  backup="${conf}.bak.$(date +%s)"
  cp -a "$conf" "$backup"
  awk '
    /^security:/ { skip=1; next }
    skip && /^[^[:space:]#]/ { skip=0 }
    skip { next }
    { print }
  ' "$conf" > "${conf}.tmp"
  mv "${conf}.tmp" "$conf"
  if ! systemctl restart mongod || ! wait_for_mongodb "MongoDB (no auth)" "" 30; then
    cp -a "$backup" "$conf" 2>/dev/null || true
    systemctl restart mongod 2>/dev/null || true
    return 1
  fi
}

mongodb_enable_auth() {
  local conf="/etc/mongod.conf"
  [[ -f "$conf" ]] || return 1
  if ! grep -qE '^security:' "$conf" 2>/dev/null; then
    printf '\nsecurity:\n  authorization: enabled\n' >> "$conf"
  elif grep -qE 'authorization:[[:space:]]*disabled' "$conf" 2>/dev/null; then
    sed -i 's/authorization:[[:space:]]*disabled/authorization: enabled/' "$conf"
  elif ! grep -qE 'authorization:[[:space:]]*enabled' "$conf" 2>/dev/null; then
    sed -i '/^security:/a\  authorization: enabled' "$conf" 2>/dev/null \
      || printf '\nsecurity:\n  authorization: enabled\n' >> "$conf"
  fi
  systemctl restart mongod
  sleep 2
  wait_for_mongodb "MongoDB (authenticated)" "" 30
}

fix_mongod_filesystem() {
  mkdir -p /var/lib/mongodb /var/log/mongodb
  touch /var/log/mongodb/mongod.log 2>/dev/null || true
  if id mongodb &>/dev/null; then
    chown -R mongodb:mongodb /var/lib/mongodb /var/log/mongodb 2>/dev/null || true
    chown mongodb:mongodb /var/log/mongodb/mongod.log 2>/dev/null || true
  fi
  chmod 700 /var/lib/mongodb 2>/dev/null || true
  chmod 750 /var/log/mongodb 2>/dev/null || true
  chmod 640 /var/log/mongodb/mongod.log 2>/dev/null || true
  fix_mongod_socket
  if [[ -f /var/lib/mongodb/mongod.lock ]]; then
    if ! mongo_port_listening; then
      log_warn "Removing stale mongod.lock (no listener on 27017)..."
      rm -f /var/lib/mongodb/mongod.lock
    fi
  fi
}

stabilize_mongod_service() {
  log_info "Stabilizing MongoDB (systemd only, fixing socket permissions)..."
  systemctl stop foodmood 2>/dev/null || true
  stop_stray_mongod_processes
  fix_mongod_conf
  fix_mongod_filesystem
  fix_mongod_socket
  systemctl stop mongod 2>/dev/null || true
  sleep 1
  fix_mongod_socket
  start_mongod_via_systemd
  wait_for_mongodb "MongoDB (stable)" "" 20
}

mongo_recreate_user_from_env() {
  local mongo_user="$1" mongo_pass="$2" tmp_js
  log_warn "Recreating MongoDB user '${mongo_user}' in ${DB_NAME}..."
  mongodb_strip_auth_and_restart || return 1
  mongosh --quiet "$DB_NAME" --eval "try { db.dropUser('${mongo_user}'); } catch (e) {}" >/dev/null 2>&1 || true
  tmp_js="$(mongo_create_user_js "$mongo_user" "$mongo_pass" "$DB_NAME")"
  mongosh --quiet "$DB_NAME" --file "$tmp_js"
  rm -f "$tmp_js"
  mongodb_enable_auth || return 1
}

test_mongodb_uri_from_env() {
  sudo -u "$APP_USER" bash -c "cd '$INSTALL_DIR' && node -e \"
require('dotenv').config();
const mongoose = require('mongoose');
const uri = process.env.MONGODB_URI || '';
if (!uri) { console.log('MISSING_URI'); process.exit(2); }
const opts = {
  serverSelectionTimeoutMS: Number(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS || 8000),
  connectTimeoutMS: Number(process.env.MONGODB_CONNECT_TIMEOUT_MS || 10000),
  bufferCommands: false,
};
mongoose.connect(uri, opts)
  .then(() => mongoose.connection.db.admin().command({ ping: 1 }))
  .then(() => mongoose.disconnect())
  .then(() => { console.log('OK'); process.exit(0); })
  .catch((e) => { console.log('FAIL:' + (e.message || e)); process.exit(1); });
\"" 2>&1 || true
}

test_mongodb_app_query() {
  sudo -u "$APP_USER" bash -c "cd '$INSTALL_DIR' && node -e \"
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('./backend/src/models/User');
const uri = process.env.MONGODB_URI || '';
mongoose.connect(uri, { serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000 })
  .then(() => User.findOne({ role: 'superadmin' }).select('username role status').lean())
  .then((u) => { console.log(u ? 'OK:' + u.username : 'OK:no-superadmin'); return mongoose.disconnect(); })
  .catch((e) => { console.log('FAIL:' + (e.message || e)); process.exit(1); });
\"" 2>&1 || true
}

# How many documents a collection has in a DB (via MONGODB_URI, swapping db name).
# Prints "?" when the count could not be read — callers must never treat that as 0.
count_app_users_in_db() {
  count_app_docs_in_db "$1" users
}

count_app_docs_in_db() {
  local db="$1"
  local coll="${2:-users}"
  local uri count
  uri="$(grep '^MONGODB_URI=' "${INSTALL_DIR}/.env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  [[ -n "$uri" ]] || { echo "?"; return; }
  count="$(
    DB_TARGET="$db" MONGODB_URI="$uri" python3 - <<'PY' 2>/dev/null || true
import os, re, urllib.parse
uri = os.environ["MONGODB_URI"]
db = os.environ["DB_TARGET"]
# swap path db name: mongodb://...@host:port/DB?...
uri2 = re.sub(r"(mongodb(?:\+srv)?://[^/]+/)([^?]+)", r"\1" + db, uri, count=1)
print(uri2)
PY
  )"
  # count via mongosh
  local n
  n="$(mongosh --quiet "$count" --eval "db.getCollection('${coll}').countDocuments({})" 2>/dev/null | tail -n1 | tr -d '\r' || true)"
  if [[ "$n" =~ ^[0-9]+$ ]]; then
    echo "$n"
  else
    # localhost no-auth fallback
    n="$(mongosh --quiet "$db" --eval "db.getCollection('${coll}').countDocuments({})" 2>/dev/null | tail -n1 | tr -d '\r' || true)"
    [[ "$n" =~ ^[0-9]+$ ]] && echo "$n" || echo "?"
  fi
}

# A DB is "empty" only when users AND orders were actually counted and both are 0.
app_db_definitely_empty() {
  local db="$1" users orders
  users="$(count_app_docs_in_db "$db" users)"
  orders="$(count_app_docs_in_db "$db" orders)"
  [[ "$users" == "0" && "$orders" == "0" ]]
}

# Dump the target DB before anything --drop's it, even if it looks empty.
safety_dump_before_restore() {
  local uri="$1" dir
  command -v mongodump >/dev/null 2>&1 || return 0
  dir="${BACKUP_ROOT:-/var/backups/foodmood}/pre-restore-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$dir" && chmod 700 "$(dirname "$dir")" "$dir"
  if mongodump --uri="$uri" --archive="${dir}/db.archive.gz" --gzip >/dev/null 2>&1; then
    log_info "Safety dump of current DB: ${dir}/db.archive.gz"
  else
    log_warn "Safety dump before restore failed"
  fi
}

restore_archive_or_dir_into_ordering() {
  local src="$1"
  local uri
  uri="$(grep '^MONGODB_URI=' "${INSTALL_DIR}/.env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  [[ -n "$uri" && -e "$src" ]] || return 1

  if [[ -f "$src" ]]; then
    mongorestore --uri="$uri" --archive="$src" --gzip --drop \
        --nsFrom='food_reservation.*' --nsTo="${DB_NAME}.*" >/dev/null 2>&1 \
      || mongorestore --uri="$uri" --archive="$src" --gzip --drop \
        --nsFrom='food_ordering.*' --nsTo="${DB_NAME}.*" >/dev/null 2>&1 \
      || mongorestore --uri="$uri" --archive="$src" --gzip --drop --db="$DB_NAME" >/dev/null 2>&1 \
      || mongorestore --uri="$uri" --archive="$src" --drop --db="$DB_NAME" >/dev/null 2>&1 \
      || return 1
    return 0
  fi

  if [[ -d "$src" ]]; then
    local dump_dir="$src"
    [[ -d "${src}/food_ordering" ]] && dump_dir="${src}/food_ordering"
    [[ -d "${src}/food_reservation" ]] && dump_dir="${src}/food_reservation"
    [[ -d "${src}/mongodump/food_ordering" ]] && dump_dir="${src}/mongodump/food_ordering"
    [[ -d "${src}/mongodump/food_reservation" ]] && dump_dir="${src}/mongodump/food_reservation"
    mongorestore --uri="$uri" --drop --db="$DB_NAME" "$dump_dir" >/dev/null 2>&1 || return 1
    return 0
  fi
  return 1
}

# One-shot recovery: wrong DB name, leftover dumps, docker-migrate backups.
auto_recover_app_data() {
  local ordering_users reservation_users best=""
  local uri tmp_archive

  uri="$(grep '^MONGODB_URI=' "${INSTALL_DIR}/.env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  [[ -n "$uri" ]] || return 0

  ordering_users="$(count_app_users_in_db "$DB_NAME")"
  reservation_users="$(count_app_users_in_db food_reservation)"
  log_info "Data check: ${DB_NAME}=${ordering_users} users, food_reservation=${reservation_users} users"

  # Never overwrite a DB whose contents could not be read (mongosh/auth hiccup is not "empty")
  if [[ ! "$ordering_users" =~ ^[0-9]+$ ]]; then
    log_warn "Could not count users in ${DB_NAME} — skipping automatic data recovery (nothing changed)"
    return 0
  fi
  if ! app_db_definitely_empty "$DB_NAME"; then
    log_ok "App data present in ${DB_NAME} — no recovery needed"
    return 0
  fi

  # Case A: data landed in wrong DB name after bad Docker exit
  if [[ "$reservation_users" =~ ^[0-9]+$ && "$reservation_users" -gt 0 ]]; then
    log_warn "Found data in food_reservation — copying into ${DB_NAME}…"
    local res_uri tmp_archive
    res_uri="$(DB_TARGET=food_reservation MONGODB_URI="$uri" python3 - <<'PY'
import os, re
uri = os.environ["MONGODB_URI"]
db = os.environ["DB_TARGET"]
print(re.sub(r"(mongodb(?:\+srv)?://[^/]+/)([^?]+)", r"\1" + db, uri, count=1))
PY
)"
    safety_dump_before_restore "$uri"
    tmp_archive="$(mktemp /tmp/food-nsfix-XXXXXX.archive)"
    if mongodump --uri="$res_uri" --archive="$tmp_archive" --gzip >/dev/null 2>&1 \
      || mongodump --db=food_reservation --archive="$tmp_archive" --gzip >/dev/null 2>&1; then
      if mongorestore --uri="$uri" --archive="$tmp_archive" --gzip --drop \
          --nsFrom='food_reservation.*' --nsTo="${DB_NAME}.*" >/dev/null 2>&1 \
        || mongorestore --uri="$uri" --archive="$tmp_archive" --gzip --drop --db="$DB_NAME" >/dev/null 2>&1; then
        log_ok "Copied food_reservation → ${DB_NAME}"
      else
        log_warn "Could not copy food_reservation automatically"
      fi
    else
      log_warn "Could not dump food_reservation"
    fi
    rm -f "$tmp_archive"
    ordering_users="$(count_app_users_in_db "$DB_NAME")"
  fi

  # Case B: still definitely empty — restore newest filesystem backup
  if app_db_definitely_empty "$DB_NAME"; then
    log_warn "App DB is empty — searching backups…"
    best="$(
      {
        ls -1t "${BACKUP_ROOT:-/var/backups/foodmood}"/update-*/db.archive.gz 2>/dev/null || true
        ls -1t "${INSTALL_DIR}/backups"/docker-exit-*.archive 2>/dev/null || true
        ls -1td /var/backups/foodmood-docker-migrate-* 2>/dev/null || true
        ls -1td /var/backups/foodmood-* 2>/dev/null || true
        find /var/backups /opt/food/backups -maxdepth 3 -type d -name mongodump 2>/dev/null || true
        find /var/backups /opt/food/backups -maxdepth 3 -type f -name '*.archive' 2>/dev/null || true
      } | head -n 1
    )"
    if [[ -n "$best" ]]; then
      log_info "Restoring from ${best}…"
      safety_dump_before_restore "$uri"
      if restore_archive_or_dir_into_ordering "$best"; then
        log_ok "Backup restored into ${DB_NAME}"
      else
        log_warn "Restore from ${best} failed"
      fi
    else
      log_warn "No filesystem backup found"
    fi
    ordering_users="$(count_app_users_in_db "$DB_NAME")"
  fi

  log_info "App users in ${DB_NAME} after recovery: ${ordering_users}"
  return 0
}

# Ensure a superadmin exists; auto-generate password if none provided.
# Sets global AUTO_SUPERADMIN_PASS / AUTO_SUPERADMIN_TOKEN_FILE when generated.
AUTO_SUPERADMIN_PASS=""
AUTO_SUPERADMIN_NOTE=""

ensure_superadmin_exists() {
  local q pass user out_file admin_user
  user="${SUPERADMIN_USER:-superadmin}"
  q="$(test_mongodb_app_query)"
  if [[ "$q" == OK:* && "$q" != OK:no-superadmin ]]; then
    log_ok "Superadmin present (${q#OK:})"
    if [[ -n "${SUPERADMIN_PASS:-}" ]]; then
      reset_superadmin_credentials "$user" "$SUPERADMIN_PASS" || true
    fi
    return 0
  fi

  # Prefer promoting an existing admin account (keeps username users know)
  admin_user="$(
    sudo -u "$APP_USER" bash -c "cd '$INSTALL_DIR' && node -e \"
require('dotenv').config();
const mongoose=require('mongoose');
const User=require('./backend/src/models/User');
mongoose.connect(process.env.MONGODB_URI).then(async()=>{
  const a=await User.findOne({role:'admin'}).select('username').lean();
  console.log(a&&a.username?a.username:'');
  await mongoose.disconnect();
}).catch(()=>process.exit(0));
\"" 2>/dev/null | tail -n1 | tr -d '\r'
  )"
  if [[ -n "$admin_user" ]]; then
    user="$admin_user"
    log_info "Promoting existing admin '${user}' → superadmin"
  fi

  pass="${SUPERADMIN_PASS:-}"
  if [[ -z "$pass" ]]; then
    pass="Fm$(openssl rand -hex 4)!$(openssl rand -hex 2)9A"
    AUTO_SUPERADMIN_PASS="$pass"
    log_warn "Creating/promoting ${user} with a one-time password"
  fi

  if reset_superadmin_credentials "$user" "$pass"; then
    out_file="/root/foodmood-superadmin-credentials.txt"
    {
      echo "FoodMood superadmin (generated $(date -Is))"
      echo "Username: ${user}"
      echo "Password: ${pass}"
      echo "See update terminal output for second-factor token."
      echo "Change this password after login."
    } >"$out_file"
    chmod 600 "$out_file"
    AUTO_SUPERADMIN_NOTE="$out_file"
    SUPERADMIN_USER="$user"
    log_ok "Superadmin ready — credentials saved to ${out_file}"
    return 0
  fi
  log_err "Could not create superadmin"
  return 1
}

repair_mongodb_from_env() {
  local env_file="${INSTALL_DIR}/.env"
  local uri mongo_user mongo_pass tmp_js encoded_pass new_uri
  local backup_env backup_uri backup_user backup_pass auth_uri test_result

  [[ -f "$env_file" ]] || return 1
  uri="$(grep '^MONGODB_URI=' "$env_file" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  if [[ -z "$uri" ]]; then
    log_err "MONGODB_URI is missing in .env"
    return 1
  fi

  test_result="$(test_mongodb_uri_from_env)"
  if [[ "$test_result" == "OK" ]]; then
    log_ok "MongoDB connection OK (.env credentials)"
    return 0
  fi

  log_warn "MongoDB connection failed (${test_result#FAIL:}) — attempting repair..."
  stabilize_mongod_service || true
  if ! ensure_mongod_running ""; then
    log_err "mongod is not running — try: systemctl restart mongod"
    return 1
  fi

  test_result="$(test_mongodb_uri_from_env)"
  if [[ "$test_result" == "OK" ]]; then
    log_ok "MongoDB connection OK after mongod restart"
    return 0
  fi

  if backup_env="$(find_mongo_backup_env 2>/dev/null || true)"; then
    backup_uri="$(grep '^MONGODB_URI=' "$backup_env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
    if [[ -n "$backup_uri" ]] && mongo_ping "$backup_uri"; then
      log_warn "Current .env URI failed — restoring MONGODB_URI from backup..."
      update_env_var "MONGODB_URI" "$backup_uri"
      test_result="$(test_mongodb_uri_from_env)"
      if [[ "$test_result" == "OK" ]]; then
        log_ok "MongoDB connection OK after restoring backup URI"
        return 0
      fi
      uri="$backup_uri"
    fi
  fi

  mapfile -t _creds < <(parse_mongo_uri_credentials "$uri" 2>/dev/null || true)
  if [[ "${#_creds[@]}" -lt 2 ]]; then
    log_err "Cannot parse MongoDB credentials from MONGODB_URI"
    log_err "Check ${env_file} — password may need URL-encoding"
    return 1
  fi
  mongo_user="${_creds[0]}"
  mongo_pass="${_creds[1]}"

  if mongo_ping "$uri"; then
    log_warn "mongosh accepts URI but Node app failed — re-syncing MongoDB password..."
  fi

  if backup_env="$(find_mongo_backup_env 2>/dev/null || true)"; then
    backup_uri="$(grep '^MONGODB_URI=' "$backup_env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
    mapfile -t _backup_creds < <(parse_mongo_uri_credentials "$backup_uri" 2>/dev/null || true)
    if [[ "${#_backup_creds[@]}" -ge 2 ]]; then
      backup_user="${_backup_creds[0]}"
      backup_pass="${_backup_creds[1]}"
      auth_uri="$(mongo_auth_uri_for "$backup_user" "$backup_pass")"
      if mongo_ping "$auth_uri" && [[ "$backup_user" == "$mongo_user" ]]; then
        log_info "Resetting MongoDB password using backup credentials..."
        mongo_set_user_password "$mongo_user" "$mongo_pass" "$auth_uri"
        new_uri="$(mongo_auth_uri_for "$mongo_user" "$mongo_pass")"
        if mongo_ping "$new_uri"; then
          update_env_var "MONGODB_URI" "$new_uri"
          test_result="$(test_mongodb_uri_from_env)"
          if [[ "$test_result" == "OK" ]]; then
            log_ok "MongoDB password synced from backup credentials"
            return 0
          fi
        fi
      fi
    fi
  fi

  log_warn "Resetting MongoDB user '${mongo_user}' from .env credentials..."
  mongodb_strip_auth_and_restart || return 1

  if mongo_user_exists "" "$mongo_user"; then
    mongo_set_user_password "$mongo_user" "$mongo_pass"
  else
    tmp_js="$(mongo_create_user_js "$mongo_user" "$mongo_pass" "$DB_NAME")"
    mongosh --quiet "$DB_NAME" --file "$tmp_js"
    rm -f "$tmp_js"
  fi

  mongodb_enable_auth || return 1
  new_uri="$(mongo_auth_uri_for "$mongo_user" "$mongo_pass")"
  wait_for_mongodb "MongoDB (authenticated)" "$new_uri" 30 || return 1

  if ! mongo_ping "$new_uri"; then
    log_err "MongoDB repair failed — run: curl -fsSL .../deploy/reset-mongodb.sh | sudo bash"
    return 1
  fi

  update_env_var "MONGODB_URI" "$new_uri"

  test_result="$(test_mongodb_uri_from_env)"
  if [[ "$test_result" == "OK" ]]; then
    log_ok "MongoDB repaired and .env verified"
    return 0
  fi

  log_warn "App still cannot connect (${test_result#FAIL:}) — recreating MongoDB user..."
  if ! mongo_recreate_user_from_env "$mongo_user" "$mongo_pass"; then
    log_err "MongoDB user recreate failed"
    return 1
  fi

  new_uri="$(mongo_auth_uri_for "$mongo_user" "$mongo_pass")"
  wait_for_mongodb "MongoDB (authenticated)" "$new_uri" 30 || return 1
  update_env_var "MONGODB_URI" "$new_uri"

  test_result="$(test_mongodb_uri_from_env)"
  if [[ "$test_result" == "OK" ]]; then
    log_ok "MongoDB repaired after user recreate"
    return 0
  fi

  log_err "MongoDB repair finished but app still cannot connect: ${test_result#FAIL:}"
  log_err "Last resort: curl -fsSL .../deploy/fix-mongodb.sh | sudo bash"
  return 1
}

ensure_services_running() {
  systemctl enable mongod nginx "$SERVICE_NAME" 2>/dev/null || true
  systemctl start mongod 2>/dev/null || systemctl restart mongod 2>/dev/null || true
  systemctl start nginx 2>/dev/null || systemctl restart nginx 2>/dev/null || true
}

wait_for_api_health() {
  local attempts="${1:-30}"
  local i body
  for ((i = 1; i <= attempts; i++)); do
    body="$(curl -sf --max-time 5 http://127.0.0.1:3000/api/system/health 2>/dev/null || curl -s --max-time 5 http://127.0.0.1:3000/api/system/health 2>/dev/null || true)"
    if echo "$body" | grep -q '"healthy":[[:space:]]*true'; then
      return 0
    fi
    if (( i % 5 == 0 )); then
      ensure_mongod_running "" || true
      systemctl restart "$SERVICE_NAME" 2>/dev/null || true
    fi
    sleep 2
  done
  return 1
}

read_installed_version() {
  local pkg="${INSTALL_DIR}/package.json"
  if [[ -f "$pkg" ]]; then
    python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8")).get("version","?"))' "$pkg" 2>/dev/null || echo "?"
  else
    echo "?"
  fi
}

install_foodmood_systemd_unit() {
  mkdir -p /var/log/foodmood
  chown "$APP_USER:$APP_USER" /var/log/foodmood 2>/dev/null || true
  chmod 750 /var/log/foodmood 2>/dev/null || true
  chmod +x "${INSTALL_DIR}/deploy/wait-for-mongo.sh" 2>/dev/null || true
  chmod +x "${INSTALL_DIR}/deploy/"*.sh 2>/dev/null || true
  if [[ -f "${INSTALL_DIR}/deploy/foodmood.service" ]]; then
    cp "${INSTALL_DIR}/deploy/foodmood.service" "/etc/systemd/system/${SERVICE_NAME}.service"
    systemctl daemon-reload
    systemctl enable "$SERVICE_NAME" 2>/dev/null || true
  fi
}

test_admin_route_no_db_error() {
  local server_ip="$1"
  local path="${2:-/admin/super/security}"
  local code body
  code="$(curl -sk -o /tmp/food-admin-probe.html -w '%{http_code}' --max-time 15 \
    "https://${server_ip}${path}" -H 'Accept: text/html' 2>/dev/null || echo '000')"
  body="$(cat /tmp/food-admin-probe.html 2>/dev/null || true)"
  if echo "$body" | grep -q 'اتصال به پایگاه داده'; then
    echo "FAIL:db-error-page|HTTP ${code}"
    return 1
  fi
  if echo "$body" | grep -q 'در دسترس نمی'; then
    echo "FAIL:unavailable-page|HTTP ${code}"
    return 1
  fi
  echo "OK|HTTP ${code}"
  return 0
}

test_login_api() {
  local server_ip="$1"
  local login_code login_msg
  login_code="$(curl -s -o /tmp/food-login-probe.json -w '%{http_code}' --max-time 10 \
    -X POST http://127.0.0.1:3000/api/auth/login \
    -H 'Content-Type: application/json' \
    -H "Origin: https://${server_ip}" \
    -d '{"username":"probe","password":"probe"}' 2>/dev/null || echo '000')"
  login_msg="$(python3 -c 'import json; print(json.load(open("/tmp/food-login-probe.json", encoding="utf-8")).get("message",""))' 2>/dev/null || true)"
  echo "${login_code}|${login_msg}"
}

verify_fonts_and_site() {
  local server_ip="$1"
  local node_font https_login https_css https_host app_url
  app_url="$(grep '^APP_URL=' "${INSTALL_DIR}/.env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  https_host="$(python3 - "$app_url" <<'PY'
import sys
from urllib.parse import urlsplit
try:
    print(urlsplit(sys.argv[1]).hostname or '')
except ValueError:
    print('')
PY
)"
  https_host="${https_host:-$server_ip}"
  node_font="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:3000/vendor/vazirmatn/Vazirmatn-Regular.woff2 2>/dev/null || true)"
  [[ -z "$node_font" || "$node_font" == "000" ]] && node_font="000"
  # Do not use curl -f here: failed TLS still prints 000, and || echo 000 becomes 000000
  https_login="$(curl -sk --noproxy '*' --resolve "${https_host}:443:127.0.0.1" -o /dev/null -w '%{http_code}' --max-time 15 "https://${https_host}/login" 2>/dev/null || true)"
  [[ -z "$https_login" ]] && https_login="000"
  https_css="$(curl -sk --noproxy '*' --resolve "${https_host}:443:127.0.0.1" -o /dev/null -w '%{http_code}' --max-time 15 "https://${https_host}/css/enterprise-theme.css" 2>/dev/null || true)"
  [[ -z "$https_css" ]] && https_css="000"
  local https_theme
  https_theme="$(curl -sk --noproxy '*' --resolve "${https_host}:443:127.0.0.1" -o /dev/null -w '%{http_code}' --max-time 15 "https://${https_host}/css/theme-vars.css" 2>/dev/null || true)"
  [[ -z "$https_theme" ]] && https_theme="000"
  echo "node_font=${node_font} https_login=${https_login} https_css=${https_css} https_theme=${https_theme}"
}

reset_superadmin_credentials() {
  local username="$1" password="$2"
  if [[ -z "$username" || -z "$password" ]]; then
    return 1
  fi
  log_info "Resetting superadmin credentials for '${username}'..."
  local output
  if output="$(sudo -u "$APP_USER" bash -c "cd '$INSTALL_DIR' && node backend/scripts/super-admin.js reset-credentials $(printf '%q' "$username") $(printf '%q' "$password")" 2>&1)"; then
    log_ok "Superadmin credentials updated"
    echo "$output" | sed 's/^/  /'
    return 0
  fi
  log_warn "reset-credentials failed — trying create..."
  echo "$output" | sed 's/^/  /'
  if output="$(sudo -u "$APP_USER" bash -c "cd '$INSTALL_DIR' && node backend/scripts/super-admin.js create $(printf '%q' "$username") $(printf '%q' "$password")" 2>&1)"; then
    log_ok "Superadmin created"
    echo "$output" | sed 's/^/  /'
    return 0
  fi
  log_err "Superadmin reset failed: $output"
  return 1
}

run_diagnose() {
  local server_ip="$1"
  local mongod_state food_state health_json login_probe

  echo ""
  echo -e "${BOLD}FoodMood diagnosis${NC}"
  echo -e "Server: ${server_ip}  |  Path: ${INSTALL_DIR}"
  echo ""

  mongod_state="$(systemctl is-active mongod 2>/dev/null || echo inactive)"
  food_state="$(systemctl is-active "$SERVICE_NAME" 2>/dev/null || echo inactive)"
  echo "  mongod:   ${mongod_state}"
  echo "  foodmood: ${food_state}"
  echo "  nginx:    $(systemctl is-active nginx 2>/dev/null || echo inactive)"
  echo "  version:  v$(read_installed_version)"

  if journalctl -u mongod --since "10 min ago" --no-pager 2>/dev/null | grep -q 'fassert\|Failed to unlink socket'; then
    log_warn "mongod crash loop detected (socket/fassert) — run fix-mongodb.sh"
  fi

  fix_mongod_socket
  ensure_mongod_running "" || true
  if mongo_ping_server; then
    log_ok "mongod ping OK"
  else
    log_err "mongod not responding"
  fi

  local mongo_test
  mongo_test="$(test_mongodb_uri_from_env)"
  case "$mongo_test" in
    OK) log_ok "App MongoDB connection OK" ;;
    MISSING_URI) log_err "MONGODB_URI missing" ;;
    FAIL:*) log_err "App MongoDB failed: ${mongo_test#FAIL:}" ;;
    *) log_err "MongoDB test failed: $mongo_test" ;;
  esac

  local app_query
  app_query="$(test_mongodb_app_query)"
  case "$app_query" in
    OK:*) log_ok "Superadmin DB query OK (${app_query#OK:})" ;;
    FAIL:*) log_err "Superadmin DB query failed: ${app_query#FAIL:}" ;;
    *) log_warn "Superadmin DB query: $app_query" ;;
  esac

  health_json="$(curl -s --max-time 8 http://127.0.0.1:3000/api/system/health 2>/dev/null || echo '{}')"
  echo "  health: ${health_json}"
  if echo "$health_json" | grep -q '"healthy":true'; then
    log_ok "API healthy"
  else
    log_warn "API unhealthy — login shows «در دسترس نیست»"
  fi

  login_probe="$(test_login_api "$server_ip")"
  echo "  login probe: HTTP ${login_probe%%|*} — ${login_probe#*|}"
  if [[ "${login_probe%%|*}" == "401" || "${login_probe%%|*}" == "400" ]]; then
    log_ok "Login API reachable"
  elif [[ "${login_probe%%|*}" == "503" ]] || echo "${login_probe#*|}" | grep -q 'در دسترس نمی'; then
    log_err "Login blocked — MongoDB/service issue"
  fi

  verify_fonts_and_site "$server_ip" | sed 's/^/  /'
  echo ""
}

ensure_chrome_for_pdf() {
  local chrome_bin=""
  chrome_bin="$(pdf_browser_path || true)"
  if [[ -n "$chrome_bin" ]]; then
    configure_chrome_bin "$chrome_bin"
    log_ok "PDF browser ready: ${chrome_bin}"
    return 0
  fi

  log_info "Downloading Chrome for PDF from npmmirror (no Puppeteer)..."
  chrome_bin="$(install_chrome_from_mirror || true)"
  if [[ -n "$chrome_bin" && -x "$chrome_bin" ]]; then
    configure_chrome_bin "$chrome_bin"
    log_ok "PDF browser installed from mirror: ${chrome_bin}"
    return 0
  fi

  log_warn "Mirror failed — trying Google Chrome .deb..."
  if install_google_chrome_deb && [[ -x /usr/bin/google-chrome-stable ]]; then
    configure_chrome_bin "/usr/bin/google-chrome-stable"
    log_ok "PDF browser: /usr/bin/google-chrome-stable"
    return 0
  fi

  log_err "Could not install PDF browser"
  return 1
}

pdf_browser_path() {
  local env_file="${INSTALL_DIR}/.env" chrome_bin
  if [[ -f "$env_file" ]]; then
    chrome_bin="$(grep '^CHROME_BIN=' "$env_file" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
    if [[ -n "$chrome_bin" && -x "$chrome_bin" && "$chrome_bin" != *"/snap/"* ]]; then
      echo "$chrome_bin"
      return 0
    fi
  fi
  if [[ -x "${INSTALL_DIR}/.cache/chrome-linux64/chrome" ]]; then
    echo "${INSTALL_DIR}/.cache/chrome-linux64/chrome"
    return 0
  fi
  if [[ -x /usr/bin/google-chrome-stable ]]; then
    echo "/usr/bin/google-chrome-stable"
    return 0
  fi
  return 1
}

install_chrome_from_mirror() {
  local version="${CHROME_CFT_VERSION:-131.0.6778.85}"
  local cache_dir="${INSTALL_DIR}/.cache"
  local chrome_bin="${cache_dir}/chrome-linux64/chrome"
  local zip="/tmp/chrome-linux64-${version}.zip"
  local url

  if [[ -x "$chrome_bin" ]]; then
    echo "$chrome_bin"
    return 0
  fi

  apt-get install -y -qq unzip curl ca-certificates 2>/dev/null || true
  mkdir -p "$cache_dir"

  for url in \
    "https://cdn.npmmirror.com/binaries/chrome-for-testing/${version}/linux64/chrome-linux64.zip" \
    "https://registry.npmmirror.com/-/binary/chrome-for-testing/${version}/linux64/chrome-linux64.zip"; do
    log_info "Trying ${url} ..."
    if curl -fsSL --connect-timeout 30 --max-time 600 -o "$zip" "$url" && [[ -s "$zip" ]]; then
      rm -rf "${cache_dir}/chrome-linux64"
      if unzip -q -o "$zip" -d "$cache_dir" && [[ -x "$chrome_bin" ]]; then
        chmod +x "$chrome_bin"
        chown -R "${APP_USER}:${APP_USER}" "$cache_dir"
        rm -f "$zip"
        echo "$chrome_bin"
        return 0
      fi
    fi
    rm -f "$zip"
  done
  return 1
}

install_google_chrome_deb() {
  export DEBIAN_FRONTEND=noninteractive
  local chrome_deb="/tmp/google-chrome-stable.deb"
  if curl -fsSL --connect-timeout 30 --max-time 300 -o "$chrome_deb" \
    https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
    && [[ -s "$chrome_deb" ]]; then
    apt-get install -y -qq "$chrome_deb" 2>/dev/null \
      || { dpkg -i "$chrome_deb" || true; apt-get install -f -y -qq; }
    rm -f "$chrome_deb"
    [[ -x /usr/bin/google-chrome-stable ]]
    return $?
  fi
  rm -f "$chrome_deb"
  return 1
}

configure_chrome_bin() {
  local chrome_bin="$1"
  [[ -n "$chrome_bin" ]] || return 0
  update_env_var "CHROME_BIN" "$chrome_bin"
}

configure_chrome_env() {
  local chrome_bin
  chrome_bin="$(pdf_browser_path || true)"
  [[ -n "$chrome_bin" ]] || return 0
  configure_chrome_bin "$chrome_bin"
  log_ok "CHROME_BIN=${chrome_bin}"
}

ensure_pdf_runtime_dirs() {
  local cache_root="${INSTALL_DIR}/.cache/pdf-runtime"
  local uid
  uid="$(id -u "$APP_USER" 2>/dev/null || echo 999)"
  mkdir -p "${cache_root}/config" "${cache_root}/cache" "${cache_root}/run"
  mkdir -p "/run/user/${uid}" 2>/dev/null || true
  chown -R "${APP_USER}:${APP_USER}" "${INSTALL_DIR}/.cache" 2>/dev/null || true
  chown "${APP_USER}:${APP_USER}" "/run/user/${uid}" 2>/dev/null || true
  chmod 700 "${cache_root}" "${cache_root}/config" "${cache_root}/cache" "${cache_root}/run" 2>/dev/null || true
  chmod 700 "/run/user/${uid}" 2>/dev/null || true

  cat > /etc/tmpfiles.d/foodmood-runtime.conf <<EOF
d /run/user/${uid} 0700 ${APP_USER} ${APP_USER} -
d ${cache_root}/run 0700 ${APP_USER} ${APP_USER} -
EOF
  systemd-tmpfiles --create /etc/tmpfiles.d/foodmood-runtime.conf 2>/dev/null || true
}

test_pdf_browser() {
  local chrome_bin
  chrome_bin="$(pdf_browser_path || true)"
  [[ -n "$chrome_bin" && -x "$chrome_bin" ]] || return 1
  sudo -u "$APP_USER" bash -c "
    export CHROME_BIN='${chrome_bin}'
    export FOOD_INSTALL_DIR='${INSTALL_DIR}'
    \"\${CHROME_BIN}\" --headless=new --disable-gpu --no-sandbox --disable-dev-shm-usage \
      --dump-dom 'data:text/html,<html><body>ok</body></html>' >/dev/null 2>&1
  "
}
