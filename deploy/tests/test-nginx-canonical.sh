#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$root/deploy/nginx-tls.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

openssl req -x509 -nodes -newkey rsa:2048 -days 1 \
  -keyout "$tmp/key.pem" -out "$tmp/cert.pem" \
  -subj '/CN=food.example.com' -addext 'subjectAltName=DNS:food.example.com' \
  >/dev/null 2>&1
printf 'APP_URL=https://food.example.com\n' > "$tmp/.env"

[[ "$(select_canonical_host 192.0.2.10 "$tmp/cert.pem" "$tmp/.env")" == 'food.example.com' ]]
printf 'APP_URL=https://attacker.example\n' > "$tmp/.env"
[[ "$(select_canonical_host 192.0.2.10 "$tmp/cert.pem" "$tmp/.env")" == 'food.example.com' ]]
[[ "$(select_canonical_host 192.0.2.10 "$tmp/missing.pem" "$tmp/.env")" == '192.0.2.10' ]]

NGINX_SITE="$tmp/food.conf"
nginx_ssl_listen_args() { echo '443 ssl'; }
fix_install_permissions() { :; }
write_nginx_https_site "$tmp/cert.pem" "$tmp/key.pem" "$tmp" custom food.example.com

grep -qF 'return 301 https://food.example.com$request_uri;' "$NGINX_SITE"
grep -qF 'if ($host != food.example.com)' "$NGINX_SITE"
grep -qF 'proxy_set_header Host food.example.com;' "$NGINX_SITE"
[[ "$(grep -cF 'add_header X-Content-Type-Options nosniff always;' "$NGINX_SITE")" -eq 5 ]]
if grep -qF 'https://$host' "$NGINX_SITE"; then
  echo 'Redirect still trusts the request Host header' >&2
  exit 1
fi

printf 'APP_URL=https://food.example.com\n' > "$tmp/.env"
INSTALL_DIR="$tmp"
ss() { printf 'LISTEN 0 511 0.0.0.0:443 0.0.0.0:*\n'; }
REDIRECT_HOST=food.example.com
THEME_CODE=200
curl() {
  case "$*" in
    *http://192.0.2.10/login*|*https://192.0.2.10/login*)
      printf 'HTTP/1.1 301 Moved Permanently\r\nLocation: https://%s/login\r\n' "$REDIRECT_HOST" ;;
    *'/css/theme-vars.css'*) printf '%s' "$THEME_CODE" ;;
    *) printf '200' ;;
  esac
}
verify_https_only_deployment 192.0.2.10
THEME_CODE=502
verify_https_only_deployment 192.0.2.10 prestart
if verify_https_only_deployment 192.0.2.10 >"$tmp/full-check.log" 2>&1; then
  echo 'Full HTTPS verification accepted an unavailable application' >&2
  exit 1
fi
grep -qF 'HTTPS theme-vars.css check failed (502)' "$tmp/full-check.log"
THEME_CODE=200
REDIRECT_HOST=attacker.example
if verify_https_only_deployment 192.0.2.10 >/dev/null 2>&1; then
  echo 'Verification accepted an incorrect redirect target' >&2
  exit 1
fi

source <(sed -n '/^verify_fonts_and_site() {/,/^}/p' "$root/deploy/lib.sh")
REDIRECT_HOST=food.example.com
: > "$tmp/curl-calls"
curl() {
  printf '%s\n' "$*" >> "$tmp/curl-calls"
  printf '200'
}
site_checks="$(verify_fonts_and_site 192.0.2.10)"
[[ "$site_checks" == *'https_login=200'* && "$site_checks" == *'https_css=200'* ]]
grep -qF 'https://food.example.com/login' "$tmp/curl-calls"
if grep -qF 'https://192.0.2.10/login' "$tmp/curl-calls"; then
  echo 'Public site probe still uses the IP after domain activation' >&2
  exit 1
fi

echo 'Nginx canonical host and redirect tests passed'
