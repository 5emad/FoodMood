#!/usr/bin/env bash
# FoodMood post-install verification — paths, services, API health
# Run:
#   sudo bash /opt/food/deploy/verify-install.sh
#   sudo bash deploy/verify-install.sh --from-install
set -euo pipefail

INSTALL_DIR="/opt/food"
APP_USER="foodapp"
SERVICE_NAME="foodmood"
FROM_INSTALL=0
QUIET=0

for arg in "$@"; do
  case "$arg" in
    --from-install) FROM_INSTALL=1 ;;
    --quiet|-q) QUIET=1 ;;
  esac
done

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

PASS=0
FAIL=0
WARN=0

log_pass() { PASS=$((PASS + 1)); echo -e "${GREEN}[✓]${NC} $*"; }
log_fail() { FAIL=$((FAIL + 1)); echo -e "${RED}[✗]${NC} $*"; }
log_warn() { WARN=$((WARN + 1)); echo -e "${YELLOW}[!]${NC} $*"; }
log_info() { [[ "$QUIET" -eq 1 ]] || echo -e "${CYAN}[*]${NC} $*"; }

check_dir() {
  local path="$1" owner="$2" mode="$3" label="$4"
  if [[ ! -d "$path" ]]; then
    log_fail "${label}: directory ${path} does not exist"
    return
  fi
  local perm owner_actual
  perm="$(stat -c '%a' "$path" 2>/dev/null || stat -f '%OLp' "$path" 2>/dev/null || echo '?')"
  owner_actual="$(stat -c '%U:%G' "$path" 2>/dev/null || stat -f '%Su:%Sg' "$path" 2>/dev/null || echo '?')"
  log_pass "${label}: ${path} (${owner_actual}, ${perm})"
  if [[ "$owner_actual" != "$owner" ]]; then
    log_warn "${label}: recommended owner ${owner}, actual ${owner_actual}"
  fi
}

check_file_mode() {
  local path="$1" expect_mode="$2" expect_owner="$3" label="$4"
  if [[ ! -f "$path" ]]; then
    log_fail "${label}: file ${path} does not exist"
    return
  fi
  local perm owner_actual
  perm="$(stat -c '%a' "$path" 2>/dev/null || echo '?')"
  owner_actual="$(stat -c '%U:%G' "$path" 2>/dev/null || echo '?')"
  if [[ "$perm" == "$expect_mode" ]]; then
    log_pass "${label}: ${path} (mode ${perm})"
  else
    log_warn "${label}: mode ${perm} — recommended ${expect_mode}"
  fi
  if [[ -n "$expect_owner" && "$owner_actual" != "$expect_owner" ]]; then
    log_warn "${label}: owner ${owner_actual} — recommended ${expect_owner}"
  fi
}

env_has_key() {
  local key="$1"
  grep -q "^${key}=" "${INSTALL_DIR}/.env" 2>/dev/null
}

env_key_ok() {
  local key="$1"
  local val
  val="$(grep "^${key}=" "${INSTALL_DIR}/.env" 2>/dev/null | cut -d= -f2- || true)"
  if [[ -z "$val" ]]; then
    log_fail ".env: ${key} is empty"
    return 1
  fi
  if [[ "$val" == *replace-with* ]]; then
    log_fail ".env: ${key} is still a placeholder"
    return 1
  fi
  log_pass ".env: ${key} is set"
  return 0
}

http_health() {
  local url="http://127.0.0.1:3000/api/system/health"
  local body=""
  if command -v curl >/dev/null 2>&1; then
    body="$(curl -sf --max-time 10 "$url" 2>/dev/null || true)"
  elif command -v wget >/dev/null 2>&1; then
    body="$(wget -qO- --timeout=10 "$url" 2>/dev/null || true)"
  else
    log_warn "curl/wget not found — API health check skipped"
    return
  fi
  if [[ -z "$body" ]]; then
    log_fail "API health: no response from ${url}"
    return
  fi
  if echo "$body" | grep -q '"healthy":true\|"healthy": true'; then
    log_pass "API health: service is healthy"
  elif echo "$body" | grep -q '"healthy":false\|"healthy": false'; then
    log_fail "API health: service unhealthy — ${body}"
  else
    log_warn "API health: unexpected response — ${body:0:120}"
  fi
}

check_service() {
  local name="$1"
  if systemctl is-active --quiet "$name" 2>/dev/null; then
    log_pass "systemd: ${name} is active"
  else
    log_fail "systemd: ${name} is not active"
  fi
}

check_node_version() {
  local ver major
  ver="$(node -v 2>/dev/null | tr -d 'v' || echo '0')"
  major="${ver%%.*}"
  if [[ "$major" -ge 20 ]]; then
    log_pass "Node.js: v${ver}"
  else
    log_fail "Node.js: v${ver} — minimum 20 required"
  fi
}

verify_mongodb_security() {
  local conf="/etc/mongod.conf" listeners address mount_source
  if [[ ! -f "$conf" ]]; then
    log_fail "MongoDB config is missing"
    return
  fi
  if grep -Eq '^[[:space:]]*authorization:[[:space:]]*enabled[[:space:]]*(#.*)?$' "$conf" \
    && ! grep -Eq '^[[:space:]]*authorization:[[:space:]]*disabled' "$conf"; then
    log_pass "MongoDB authorization is enabled"
  else
    log_fail "MongoDB authorization is not enabled"
  fi
  if grep -Eq '^[[:space:]]*bindIp:[[:space:]]*127[.]0[.]0[.]1[[:space:]]*(#.*)?$' "$conf" \
    && ! grep -Eq '^[[:space:]]*bindIpAll:[[:space:]]*true' "$conf"; then
    log_pass "MongoDB is configured for loopback only"
  else
    log_fail "MongoDB bindIp must be 127.0.0.1 only"
  fi
  if command -v ss >/dev/null 2>&1; then
    listeners="$(ss -ltnH 2>/dev/null | awk '$4 ~ /:27017$/ {print $4}')"
    if [[ -z "$listeners" ]]; then
      log_fail "MongoDB is not listening on TCP port 27017"
    else
      while IFS= read -r address; do
        case "$address" in
          127.0.0.1:27017|\[::1\]:27017) log_pass "MongoDB listener is local: ${address}" ;;
          *) log_fail "MongoDB listener is exposed: ${address}" ;;
        esac
      done <<< "$listeners"
    fi
  else
    log_warn "ss is unavailable; listener address could not be checked"
  fi
  if [[ -d /var/lib/mongodb ]]; then
    local data_mode
    data_mode="$(stat -c '%a' /var/lib/mongodb 2>/dev/null || echo '?')"
    if [[ "$data_mode" == "700" ]]; then
      log_pass "MongoDB data directory is private (700)"
    else
      log_warn "MongoDB data directory mode is ${data_mode}; recommended 700"
    fi
  fi
  if grep -Eq '^[[:space:]]*mode:[[:space:]]*requireTLS' "$conf" \
    && grep -q '^MONGODB_TLS=true' "${INSTALL_DIR}/.env" 2>/dev/null; then
    log_pass "MongoDB transport requires TLS"
  else
    log_warn "MongoDB transport TLS is not enabled; same-host loopback traffic is plaintext"
  fi
  if grep -Eq '^[[:space:]]*enableEncryption:[[:space:]]*true' "$conf"; then
    log_pass "MongoDB native encryption at rest is configured"
  elif command -v findmnt >/dev/null 2>&1 && command -v lsblk >/dev/null 2>&1; then
    mount_source="$(findmnt -no SOURCE -T /var/lib/mongodb 2>/dev/null || true)"
    if [[ -n "$mount_source" ]] && lsblk -s -no TYPE "$mount_source" 2>/dev/null | grep -q '^crypt$'; then
      log_pass "MongoDB data is on a crypt block device"
    else
      log_warn "Encryption at rest could not be verified; check LUKS or your storage provider"
    fi
  else
    log_warn "Encryption at rest could not be verified on this host"
  fi
}

verify_privileged_helper() {
  local helper_dir="/usr/local/libexec/foodmood" file owner mode
  for file in "$helper_dir" "$helper_dir/apply-custom-ssl.sh" "$helper_dir/nginx-tls.sh" "$helper_dir/lib.sh"; do
    if [[ ! -e "$file" ]]; then
      log_fail "Privileged SSL helper is missing: ${file}"
      continue
    fi
    owner="$(stat -c '%U:%G' "$file" 2>/dev/null || echo '?')"
    mode="$(stat -c '%a' "$file" 2>/dev/null || echo '?')"
    if [[ "$owner" == "root:root" && "$mode" =~ ^[0-7]{3,4}$ ]] \
      && (( (8#$mode & 18) == 0 )); then
      log_pass "Privileged SSL helper is root-owned: ${file}"
    else
      log_fail "Privileged SSL helper has unsafe ownership or mode: ${file} (${owner}, ${mode})"
    fi
  done
  if grep -qF "${INSTALL_DIR}/deploy/apply-custom-ssl.sh" /etc/sudoers.d/foodmood-ssl 2>/dev/null; then
    log_fail "Sudoers still permits the app-writable SSL script"
  fi
}

verify_network_exposure() {
  local addresses address ufw_details
  if ! command -v ss >/dev/null 2>&1; then
    log_warn "ss is unavailable; TCP listener audit could not run"
    return
  fi
  addresses="$(ss -ltnH 2>/dev/null | awk '{print $4}' | sort -u)"
  while IFS= read -r address; do
    [[ -n "$address" ]] || continue
    case "$address" in
      127.0.0.1:3000|\[::1\]:3000) log_pass "Application port is local: ${address}" ;;
      *:3000) log_fail "Application port 3000 is publicly bound: ${address}" ;;
      127.0.0.1:27017|\[::1\]:27017) : ;;
      *:27017) log_fail "MongoDB port 27017 is publicly bound: ${address}" ;;
      127.*|\[::1\]:*|\[::ffff:127.*) : ;;
      *:80|*:443|*:22) log_pass "Expected public TCP listener: ${address}" ;;
      *) log_warn "Review other TCP listener and firewall rule: ${address}" ;;
    esac
  done <<< "$addresses"
  addresses="$(ss -lunH 2>/dev/null | awk '{print $4}' | sort -u)"
  while IFS= read -r address; do
    [[ -n "$address" ]] || continue
    case "$address" in
      127.*|\[::1\]:*) : ;;
      *) log_warn "Review public UDP listener and firewall rule: ${address}" ;;
    esac
  done <<< "$addresses"
  if command -v ufw >/dev/null 2>&1; then
    ufw_details="$(ufw status verbose 2>/dev/null || true)"
    if grep -q '^Status: active' <<< "$ufw_details"; then
      log_pass "UFW firewall is active"
      if grep -Eq '^Default: deny \(incoming\)' <<< "$ufw_details"; then
        log_pass "UFW denies unsolicited incoming traffic by default"
      else
        log_warn "UFW default incoming policy is not verified as deny"
      fi
    else
      log_warn "UFW firewall is inactive; verify the host or cloud firewall"
    fi
  else
    log_warn "UFW is unavailable; verify the host or cloud firewall"
  fi
}

main() {
  echo ""
  echo -e "${BOLD}FoodMood — post-install verification${NC}"
  echo -e "${CYAN}Path: ${INSTALL_DIR}${NC}"
  echo ""

  log_info "Checking paths..."
  if [[ -d "$INSTALL_DIR" ]]; then
    log_pass "Application: ${INSTALL_DIR} (/opt — FHS)"
  else
    log_fail "Install path ${INSTALL_DIR} not found"
  fi

  check_dir "/var/log/foodmood" "${APP_USER}:${APP_USER}" "750" "System logs (/var/log)"
  check_dir "${INSTALL_DIR}/certs" "${APP_USER}:${APP_USER}" "750" "LDAP certificates"
  check_dir "${INSTALL_DIR}/docs" "${APP_USER}:${APP_USER}" "755" "Documentation"

  if [[ -f "/etc/systemd/system/${SERVICE_NAME}.service" ]]; then
    log_pass "systemd unit: /etc/systemd/system/${SERVICE_NAME}.service"
  else
    log_fail "systemd unit not found"
  fi

  log_info "Checking user and .env..."
  if id "$APP_USER" >/dev/null 2>&1; then
    log_pass "Service user: ${APP_USER}"
  else
    log_fail "User ${APP_USER} does not exist"
  fi

  check_file_mode "${INSTALL_DIR}/.env" "600" "${APP_USER}:${APP_USER}" "Runtime config"
  check_file_mode "${INSTALL_DIR}/INSTALL_INFO.txt" "644" "root:root" "Install guide"

  if [[ -f "${INSTALL_DIR}/.env" ]]; then
    for key in SESSION_SECRET JWT_SECRET BACKUP_SECRET PASSWORD_PEPPER \
               ANNOUNCEMENT_ENCRYPTION_KEY LDAP_ENCRYPTION_KEY LOG_ENCRYPTION_KEY \
               LOG_DIR MONGODB_URI; do
      if env_has_key "$key"; then
        if [[ "$key" == "LOG_DIR" ]]; then
          local logdir
          logdir="$(grep '^LOG_DIR=' "${INSTALL_DIR}/.env" | cut -d= -f2-)"
          if [[ "$logdir" == "/var/log/foodmood" ]]; then
            log_pass ".env: LOG_DIR=/var/log/foodmood"
          else
            log_warn ".env: LOG_DIR=${logdir} — recommended /var/log/foodmood"
          fi
        else
          env_key_ok "$key" || true
        fi
      else
        log_fail ".env: ${key} is missing"
      fi
    done
  fi

  log_info "Checking services..."
  check_service "$SERVICE_NAME"
  check_service mongod
  verify_mongodb_security
  verify_privileged_helper
  verify_network_exposure

  log_info "Checking runtime..."
  check_node_version
  http_health

  if [[ -f "${INSTALL_DIR}/package.json" ]]; then
    local ver
    ver="$(python3 -c 'import json; print(json.load(open("'"${INSTALL_DIR}/package.json"'", encoding="utf-8"))["version"])' 2>/dev/null || echo '?')"
    log_pass "Installed version: v${ver}"
  fi

  echo ""
  echo -e "${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
  echo -e "  ${GREEN}Pass:${NC} ${PASS}   ${RED}Fail:${NC} ${FAIL}   ${YELLOW}Warn:${NC} ${WARN}"
  echo -e "${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"

  if [[ "$FAIL" -eq 0 ]]; then
    echo ""
    echo -e "${GREEN}${BOLD}  ✓ ACCEPT — install passed technical verification${NC}"
    echo -e "  Go-live checklist: ${INSTALL_DIR}/docs/LINUX-DEPLOYMENT.md"
    echo ""
    exit 0
  fi

  echo ""
  echo -e "${RED}${BOLD}  ✗ REJECT — ${FAIL} issue(s) must be fixed before go-live${NC}"
  echo -e "  Service log: sudo journalctl -u ${SERVICE_NAME} -n 40 --no-pager"
  echo ""
  exit 1
}

main "$@"
