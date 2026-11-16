#!/usr/bin/env bash
# Apply uploaded SSL certificate and reload Nginx.
# Panel: foodapp writes /tmp/foodmood-ssl-staging/upload.{crt,key} then:
#   sudo -n /usr/local/libexec/foodmood/apply-custom-ssl.sh
set -euo pipefail

INSTALL_DIR="/opt/food"
APP_USER="$(stat -c '%U' "${INSTALL_DIR}" 2>/dev/null || true)"
APP_USER="${APP_USER:-foodapp}"
SERVICE_NAME="foodmood"

CERT="${INSTALL_DIR}/certs/ssl/custom.crt"
KEY="${INSTALL_DIR}/certs/ssl/custom.key"
PANEL_STAGING="/tmp/foodmood-ssl-staging"
STAGING_CERT="${PANEL_STAGING}/upload.crt"
STAGING_KEY="${PANEL_STAGING}/upload.key"
LEGACY_STAGING_CERT="${INSTALL_DIR}/certs/ssl/staging/upload.crt"
LEGACY_STAGING_KEY="${INSTALL_DIR}/certs/ssl/staging/upload.key"

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "Run as root: sudo bash $0" >&2
  exit 1
fi

if [[ "${1:-}" == "--verify-access" && "$#" -eq 1 ]]; then
  echo "SSL apply helper ready"
  exit 0
fi
if [[ "$#" -ne 0 ]]; then
  echo "Unexpected arguments" >&2
  exit 2
fi

SOURCE_CERT="$CERT"
SOURCE_KEY="$KEY"
FROM_STAGING=0

if [[ -f "$STAGING_CERT" && -f "$STAGING_KEY" ]]; then
  SOURCE_CERT="$STAGING_CERT"
  SOURCE_KEY="$STAGING_KEY"
  FROM_STAGING=1
elif [[ -f "$LEGACY_STAGING_CERT" && -f "$LEGACY_STAGING_KEY" ]]; then
  SOURCE_CERT="$LEGACY_STAGING_CERT"
  SOURCE_KEY="$LEGACY_STAGING_KEY"
  FROM_STAGING=1
fi

if [[ ! -f "$SOURCE_CERT" || ! -f "$SOURCE_KEY" ]]; then
  echo "Missing certificate or private key file (panel staging or ${CERT})" >&2
  exit 1
fi

if ! openssl x509 -in "$SOURCE_CERT" -noout >/dev/null 2>&1; then
  echo "Invalid certificate file" >&2
  exit 1
fi

if ! openssl pkey -in "$SOURCE_KEY" -noout >/dev/null 2>&1; then
  if grep -q 'ENCRYPTED' "$SOURCE_KEY" 2>/dev/null; then
    echo "Private key is encrypted; upload an unencrypted PEM key" >&2
    exit 1
  fi
  echo "Invalid private key file" >&2
  exit 1
fi

# shellcheck source=/dev/null
source "$(dirname "$(realpath "$0")")/nginx-tls.sh"

if ! verify_cert_key_match "$SOURCE_CERT" "$SOURCE_KEY"; then
  echo "Certificate and private key do not match" >&2
  exit 1
fi

mkdir -p "${INSTALL_DIR}/certs/ssl"
ensure_ssl_storage_permissions "$INSTALL_DIR" "$APP_USER"

install -m 644 -o "${APP_USER}:${APP_USER}" "$SOURCE_CERT" "$CERT"
install -m 600 -o "${APP_USER}:${APP_USER}" "$SOURCE_KEY" "$KEY"

if [[ "$FROM_STAGING" == "1" ]]; then
  rm -f "$STAGING_CERT" "$STAGING_KEY" "$LEGACY_STAGING_CERT" "$LEGACY_STAGING_KEY" 2>/dev/null || true
fi

install_custom_certificate_for_nginx "$INSTALL_DIR"

detect_server_ip() {
  local ip
  ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  if [[ -z "$ip" ]]; then
    ip="127.0.0.1"
  fi
  echo "$ip"
}

SERVER_IP="$(detect_server_ip)"

if ! configure_dual_stack "$SERVER_IP" "$INSTALL_DIR" "$APP_USER"; then
  echo "nginx config test failed during SSL apply" >&2
  exit 1
fi

systemctl restart "$SERVICE_NAME" || {
  echo "foodmood service restart failed" >&2
  exit 1
}

CERT_HOST="$(extract_cert_primary_host "$CERT" 2>/dev/null || true)"
if [[ -n "$CERT_HOST" ]]; then
  echo "Custom SSL certificate applied for https://${CERT_HOST}"
else
  echo "Custom SSL certificate applied for https://${SERVER_IP}"
fi
