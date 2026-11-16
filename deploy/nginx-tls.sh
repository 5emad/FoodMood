#!/usr/bin/env bash
# Nginx HTTPS setup for FoodMood (internal IP + optional custom certificate).
# Sourced by deploy/install.sh, deploy/update.sh, deploy/apply-custom-ssl.sh

NGINX_SSL_DIR="/etc/nginx/ssl"
DEFAULT_TLS_CERT="${NGINX_SSL_DIR}/foodmood.crt"
DEFAULT_TLS_KEY="${NGINX_SSL_DIR}/foodmood.key"
NGINX_SITE="/etc/nginx/sites-available/food"

nginx_tls_set_env_kv() {
  local env_file="$1" key="$2" value="$3"
  if grep -q "^${key}=" "$env_file" 2>/dev/null; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$env_file"
  else
    echo "${key}=${value}" >> "$env_file"
  fi
}

custom_ssl_source_paths() {
  local install_dir="$1"
  local cert="${install_dir}/certs/ssl/custom.crt"
  local key="${install_dir}/certs/ssl/custom.key"
  if [[ -f "$cert" && -f "$key" ]]; then
    echo "$cert|$key"
    return 0
  fi
  return 1
}

install_custom_certificate_for_nginx() {
  local install_dir="$1"
  local src
  if ! src="$(custom_ssl_source_paths "$install_dir")"; then
    return 1
  fi
  local src_cert="${src%%|*}"
  local src_key="${src##*|}"
  mkdir -p "$NGINX_SSL_DIR"
  install -m 644 -o root -g root "$src_cert" "${NGINX_SSL_DIR}/foodmood.crt"
  local key_group="root"
  if getent group ssl-cert >/dev/null 2>&1; then
    key_group="ssl-cert"
  elif id www-data >/dev/null 2>&1; then
    key_group="www-data"
  fi
  install -m 640 -o root -g "$key_group" "$src_key" "${NGINX_SSL_DIR}/foodmood.key"
}

custom_ssl_paths() {
  local install_dir="$1"
  if custom_ssl_source_paths "$install_dir" >/dev/null; then
    echo "${NGINX_SSL_DIR}/foodmood.crt|${NGINX_SSL_DIR}/foodmood.key"
    return 0
  fi
  return 1
}

extract_cert_primary_host() {
  local cert="$1"
  local host=""
  host="$(openssl x509 -in "$cert" -noout -ext subjectAltName 2>/dev/null \
    | tr ',' '\n' | sed -n 's/.*DNS:\([^ ]*\).*/\1/p' | head -1 || true)"
  if [[ -n "$host" ]]; then
    echo "$host"
    return 0
  fi
  openssl x509 -in "$cert" -noout -subject 2>/dev/null \
    | sed -n 's/.*CN=\([^,/]*\).*/\1/p' | head -1
}

valid_canonical_dns_host() {
  local host="${1:-}"
  [[ ${#host} -le 253 && "$host" =~ ^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$ ]]
}

select_canonical_host() {
  local server_ip="$1" cert_path="$2" env_file="$3" configured_url="" configured_host="" cert_host=""
  configured_url="$(grep '^APP_URL=' "$env_file" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  configured_host="$(python3 - "$configured_url" <<'PY'
import sys
from urllib.parse import urlsplit
try:
    print(urlsplit(sys.argv[1]).hostname or '')
except ValueError:
    print('')
PY
)"
  if valid_canonical_dns_host "$configured_host" \
    && openssl x509 -in "$cert_path" -noout -checkhost "$configured_host" 2>/dev/null | grep -q 'does match certificate'; then
    echo "$configured_host"
    return
  fi
  cert_host="$(extract_cert_primary_host "$cert_path" 2>/dev/null || true)"
  if valid_canonical_dns_host "$cert_host" \
    && openssl x509 -in "$cert_path" -noout -checkhost "$cert_host" 2>/dev/null | grep -q 'does match certificate'; then
    echo "$cert_host"
    return
  fi
  echo "$server_ip"
}

verify_cert_key_match() {
  local cert="$1" key="$2"
  local cert_pub key_pub
  cert_pub="$(openssl x509 -in "$cert" -noout -pubkey 2>/dev/null | tr -d '\r')" || return 1
  key_pub="$(openssl pkey -in "$key" -pubout 2>/dev/null | tr -d '\r')" || return 1
  [[ -n "$cert_pub" && -n "$key_pub" && "$cert_pub" == "$key_pub" ]]
}

nginx_ssl_listen_args() {
  if command -v nginx >/dev/null 2>&1 && nginx -V 2>&1 | grep -qE 'http_v2_module|http2'; then
    echo "443 ssl http2"
    return 0
  fi
  echo "443 ssl"
}

cert_matches_server_ip() {
  local cert_path="$1"
  local server_ip="$2"
  openssl x509 -in "$cert_path" -noout -ext subjectAltName 2>/dev/null \
    | grep -q "IP Address:${server_ip}"
}

resolve_ssl_certificate_paths() {
  local install_dir="$1"
  local server_ip="$2"
  local custom
  local src_cert="${install_dir}/certs/ssl/custom.crt"
  local src_key="${install_dir}/certs/ssl/custom.key"
  if [[ -f "$src_cert" && -f "$src_key" ]] && verify_cert_key_match "$src_cert" "$src_key"; then
    if custom="$(custom_ssl_paths "$install_dir")"; then
      echo "${custom%%|*}|${custom##*|}|custom"
      return 0
    fi
  elif [[ -f "$src_cert" && -f "$src_key" ]]; then
    echo "Custom SSL certificate present but does not match private key — using fallback certificate" >&2
  fi
  ensure_self_signed_certificate "$server_ip"
  echo "${DEFAULT_TLS_CERT}|${DEFAULT_TLS_KEY}|self-signed"
}

ensure_ssl_storage_permissions() {
  local install_dir="$1"
  local app_user="${2:-foodapp}"
  mkdir -p "${install_dir}/certs/ssl/staging"
  chmod 755 "${install_dir}" 2>/dev/null || true
  chmod 755 "${install_dir}/certs" 2>/dev/null || true
  chmod 755 "${install_dir}/certs/ssl" 2>/dev/null || true
  if id "$app_user" >/dev/null 2>&1; then
    chown "$app_user:$app_user" "${install_dir}/certs" "${install_dir}/certs/ssl" "${install_dir}/certs/ssl/staging" 2>/dev/null || true
  fi
  chmod 700 "${install_dir}/certs/ssl/staging" 2>/dev/null || true
  if [[ -f "${install_dir}/certs/ssl/custom.crt" ]]; then
    chmod 644 "${install_dir}/certs/ssl/custom.crt" 2>/dev/null || true
    if id "$app_user" >/dev/null 2>&1; then
      chown "$app_user:$app_user" "${install_dir}/certs/ssl/custom.crt" 2>/dev/null || true
    fi
  fi
  if [[ -f "${install_dir}/certs/ssl/custom.key" ]]; then
    chmod 600 "${install_dir}/certs/ssl/custom.key" 2>/dev/null || true
    if id "$app_user" >/dev/null 2>&1; then
      chown "$app_user:$app_user" "${install_dir}/certs/ssl/custom.key" 2>/dev/null || true
    fi
  fi
}

ensure_self_signed_certificate() {
  local server_ip="$1"
  mkdir -p "$NGINX_SSL_DIR"

  if [[ -f "$DEFAULT_TLS_CERT" && -f "$DEFAULT_TLS_KEY" ]] \
    && cert_matches_server_ip "$DEFAULT_TLS_CERT" "$server_ip"; then
    return 0
  fi

  local openssl_cnf
  openssl_cnf="$(mktemp)"
  cat > "$openssl_cnf" <<EOF
[req]
distinguished_name=req_distinguished_name
x509_extensions=v3_req
prompt=no
[req_distinguished_name]
CN=${server_ip}
O=FoodMood
C=IR
[v3_req]
subjectAltName=IP:${server_ip},DNS:localhost
EOF

  openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
    -keyout "$DEFAULT_TLS_KEY" -out "$DEFAULT_TLS_CERT" \
    -config "$openssl_cnf" -extensions v3_req 2>/dev/null \
    || openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
      -keyout "$DEFAULT_TLS_KEY" -out "$DEFAULT_TLS_CERT" \
      -subj "/CN=${server_ip}/O=FoodMood/C=IR"

  rm -f "$openssl_cnf"
  chmod 644 "$DEFAULT_TLS_CERT"
  chmod 640 "$DEFAULT_TLS_KEY"
  chown root:root "$DEFAULT_TLS_CERT" "$DEFAULT_TLS_KEY"
  if getent group ssl-cert >/dev/null 2>&1; then
    chgrp ssl-cert "$DEFAULT_TLS_KEY"
  elif id www-data >/dev/null 2>&1; then
    chgrp www-data "$DEFAULT_TLS_KEY"
  fi
}

write_nginx_https_site() {
  local cert_path="$1"
  local key_path="$2"
  local install_dir="$3"
  local ssl_kind="${4:-self-signed}"
  local canonical_host="${5:-}"
  [[ -n "$canonical_host" ]] || return 1
  local public_root="${install_dir}/backend/public"
  local ssl_listen
  ssl_listen="$(nginx_ssl_listen_args)"
  cat > "$NGINX_SITE" <<EOF
# FoodMood — HTTPS reverse proxy (generated by deploy/nginx-tls.sh)
upstream foodmood_backend {
    server 127.0.0.1:3000;
    keepalive 32;
}

server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    server_tokens off;
    return 301 https://${canonical_host}\$request_uri;
}

server {
    listen ${ssl_listen} default_server;
    listen [::]:${ssl_listen} default_server;
    server_name ${canonical_host};
    server_tokens off;

    if (\$host != ${canonical_host}) {
        return 301 https://${canonical_host}\$request_uri;
    }

    ssl_certificate ${cert_path};
    ssl_certificate_key ${key_path};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers off;
    ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305:DHE-RSA-AES128-GCM-SHA256:DHE-RSA-AES256-GCM-SHA384;
    ssl_session_cache shared:SSL:50m;
    ssl_session_timeout 1d;
    ssl_session_tickets off;
    ssl_ecdh_curve auto;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;

    client_max_body_size 25M;
    sendfile on;
    tcp_nopush on;
    tcp_nodelay on;
    keepalive_timeout 65;

    gzip on;
    gzip_vary on;
    gzip_proxied any;
    gzip_comp_level 5;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml font/woff2;

    location /vendor/ {
        alias ${public_root}/vendor/;
        expires 7d;
        add_header Cache-Control "public, immutable";
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
        add_header X-Content-Type-Options nosniff always;
        add_header X-Frame-Options DENY always;
        access_log off;
    }

    location = /css/theme-vars.css {
        proxy_pass http://foodmood_backend;
        proxy_http_version 1.1;
        proxy_set_header Host ${canonical_host};
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Connection "";
    }

    location /css/ {
        alias ${public_root}/css/;
        expires 7d;
        add_header Cache-Control "public, immutable";
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
        add_header X-Content-Type-Options nosniff always;
        add_header X-Frame-Options DENY always;
        access_log off;
    }

    location /js/ {
        alias ${public_root}/js/;
        expires 7d;
        add_header Cache-Control "public, immutable";
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
        add_header X-Content-Type-Options nosniff always;
        add_header X-Frame-Options DENY always;
        access_log off;
    }

    location /assets/ {
        alias ${public_root}/spa/assets/;
        expires 7d;
        add_header Cache-Control "public, immutable";
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
        add_header X-Content-Type-Options nosniff always;
        add_header X-Frame-Options DENY always;
        access_log off;
    }

    location / {
        proxy_pass http://foodmood_backend;
        proxy_http_version 1.1;
        proxy_set_header Host ${canonical_host};
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-Host ${canonical_host};
        proxy_set_header X-Forwarded-Port 443;
        proxy_set_header Connection "";
        proxy_buffering on;
        proxy_buffers 16 16k;
        proxy_buffer_size 16k;
        proxy_read_timeout 120s;
        proxy_connect_timeout 10s;
        proxy_send_timeout 120s;
    }
}
EOF
  fix_install_permissions "$install_dir"
}

fix_install_permissions() {
  local install_dir="$1"
  [[ -d "$install_dir" ]] || return 0
  chmod 755 "$install_dir" 2>/dev/null || true
  if [[ -d "${install_dir}/backend/public" ]]; then
    find "${install_dir}/backend/public" -type d -exec chmod a+rx {} + 2>/dev/null || true
    find "${install_dir}/backend/public" -type f -exec chmod a+r {} + 2>/dev/null || true
  fi
}

nginx_listens_on() {
  local port="$1"
  ss -tln 2>/dev/null | grep -qE ":${port}[[:space:]]"
}

ensure_nginx_running() {
  systemctl enable nginx 2>/dev/null || true
  local test_out
  if ! test_out="$(nginx -t 2>&1)"; then
    echo "nginx config test failed:" >&2
    echo "$test_out" >&2
    return 1
  fi
  systemctl restart nginx
  if systemctl is-active --quiet nginx; then
    return 0
  fi
  echo "nginx failed to start — check: journalctl -u nginx -n 30" >&2
  return 1
}

reload_nginx_food_site() {
  ln -sf "$NGINX_SITE" /etc/nginx/sites-enabled/food
  rm -f /etc/nginx/sites-enabled/default
  ensure_nginx_running || return 1
  if ! nginx_listens_on 443; then
    echo "nginx is not listening on port 443 after restart" >&2
    echo "Config: ${NGINX_SITE}" >&2
    echo "Check SSL cert: ${DEFAULT_TLS_CERT}" >&2
    return 1
  fi
}

configure_app_https_env() {
  local server_ip="$1"
  local install_dir="$2"
  local app_user="$3"
  local canonical_host="${5:?canonical host required}"
  local env_file="${install_dir}/.env"
  local default_url="https://${server_ip}"
  local https_url="https://${canonical_host}"

  [[ -f "$env_file" ]] || return 0

  nginx_tls_set_env_kv "$env_file" "TRUST_TLS" "true"
  nginx_tls_set_env_kv "$env_file" "APP_URL" "$https_url"
  nginx_tls_set_env_kv "$env_file" "FORCE_APP_URL" "false"

  nginx_tls_set_env_kv "$env_file" "TRUSTED_PROXIES" "127.0.0.1,::1"
  nginx_tls_set_env_kv "$env_file" "WAF_TRUSTED_PROXIES" "127.0.0.1,::1"

  local allowed_origins="$https_url,${default_url}"
  local current_origins
  current_origins="$(grep '^ALLOWED_ORIGINS=' "$env_file" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  if [[ -n "$current_origins" ]]; then
    allowed_origins="${allowed_origins},${current_origins}"
  fi
  allowed_origins="$(echo "$allowed_origins" | tr ',' '\n' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' | awk 'NF && !seen[$0]++' | paste -sd, -)"
  nginx_tls_set_env_kv "$env_file" "ALLOWED_ORIGINS" "$allowed_origins"
  chown "${app_user}:${app_user}" "$env_file"
  chmod 600 "$env_file"

  local mongo_uri
  mongo_uri="$(grep '^MONGODB_URI=' "$env_file" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  if [[ -n "$mongo_uri" ]] && command -v mongosh >/dev/null 2>&1; then
    local mongo_url="${https_url}"
    mongosh "$mongo_uri" --quiet --eval \
      "db.appsettings.updateOne({key:'default'}, {\$set:{publicUrl:'${mongo_url}'}}, {upsert:true})" \
      >/dev/null 2>&1 || true
  fi
}

ensure_ufw_web_ports() {
  if command -v ufw >/dev/null 2>&1; then
    ufw allow 80/tcp comment 'HTTP redirect' >/dev/null 2>&1 || true
    ufw allow 443/tcp comment 'HTTPS / Nginx' >/dev/null 2>&1 || true
  fi
}

# Standard production install: HTTPS only, self-signed until panel upload.
configure_https_only() {
  local server_ip="$1"
  local install_dir="$2"
  local app_user="$3"
  local cert_path key_path ssl_kind resolved canonical_host

  if custom_ssl_source_paths "$install_dir" >/dev/null; then
    install_custom_certificate_for_nginx "$install_dir"
  fi

  resolved="$(resolve_ssl_certificate_paths "$install_dir" "$server_ip")"
  cert_path="${resolved%%|*}"
  resolved="${resolved#*|}"
  key_path="${resolved%%|*}"
  ssl_kind="${resolved#*|}"
  canonical_host="$(select_canonical_host "$server_ip" "$cert_path" "${install_dir}/.env")"

  local site_backup=""
  if [[ -f "$NGINX_SITE" ]]; then
    site_backup="$(mktemp)"
    cp -a "$NGINX_SITE" "$site_backup"
  fi

  write_nginx_https_site "$cert_path" "$key_path" "$install_dir" "$ssl_kind" "$canonical_host"
  if ! reload_nginx_food_site; then
    if [[ -n "$site_backup" && -f "$site_backup" ]]; then
      cp -a "$site_backup" "$NGINX_SITE"
      ensure_nginx_running >/dev/null 2>&1 || true
    fi
    rm -f "$site_backup"
    return 1
  fi
  rm -f "$site_backup"
  configure_app_https_env "$server_ip" "$install_dir" "$app_user" "$cert_path" "$canonical_host"
  ensure_ufw_web_ports
}

# Legacy alias
configure_standard_tls() {
  configure_https_only "$@"
}

configure_dual_stack() {
  configure_https_only "$@"
}

# Full TLS repair: permissions, nginx layout, custom cert (if valid), env sync.
repair_tls_deployment() {
  local server_ip="$1"
  local install_dir="$2"
  local app_user="$3"

  ensure_ssl_storage_permissions "$install_dir" "$app_user"

  # Never execute a script from the app-writable installation tree as root.
  configure_https_only "$server_ip" "$install_dir" "$app_user"
}

verify_https_only_deployment() {
  local server_ip="$1"
  local phase="${2:-full}"
  if [[ "$phase" != "full" && "$phase" != "prestart" ]]; then
    echo "Unknown HTTPS verification phase: ${phase}"
    return 2
  fi
  local configured_url="" canonical_host="" https_url=""
  local css_code redirect_location listen_443

  configured_url="$(grep '^APP_URL=' "${INSTALL_DIR:-/opt/food}/.env" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true)"
  canonical_host="$(python3 - "$configured_url" <<'PY'
import sys
from urllib.parse import urlsplit
try:
    print(urlsplit(sys.argv[1]).hostname or '')
except ValueError:
    print('')
PY
)"
  canonical_host="${canonical_host:-$server_ip}"
  https_url="https://${canonical_host}"

  listen_443="$(ss -tln 2>/dev/null | awk '$4 ~ /:443$/ {found=1} END{print found+0}')"
  if [[ "$listen_443" != "1" ]]; then
    echo "Port 443 is not listening"
    return 1
  fi

  redirect_location="$(curl -sI --noproxy '*' --max-time 10 --resolve "${server_ip}:80:127.0.0.1" "http://${server_ip}/login" 2>/dev/null \
    | tr -d '\r' | awk 'tolower($1)=="location:" {print $2; exit}')"
  if [[ "$redirect_location" != "${https_url}/login" ]]; then
    echo "HTTP redirect target is incorrect (expected ${https_url}/login, got ${redirect_location:-none})"
    return 1
  fi

  if [[ "$canonical_host" != "$server_ip" ]]; then
    redirect_location="$(curl -skI --noproxy '*' --max-time 10 --resolve "${server_ip}:443:127.0.0.1" "https://${server_ip}/login" 2>/dev/null \
      | tr -d '\r' | awk 'tolower($1)=="location:" {print $2; exit}')"
    if [[ "$redirect_location" != "${https_url}/login" ]]; then
      echo "HTTPS IP redirect target is incorrect (expected ${https_url}/login, got ${redirect_location:-none})"
      return 1
    fi
  fi

  css_code="$(curl -skf --noproxy '*' --resolve "${canonical_host}:443:127.0.0.1" -o /dev/null -w '%{http_code}' --max-time 15 "${https_url}/css/enterprise-theme.css" 2>/dev/null || true)"
  css_code="${css_code:-000}"
  if [[ "$css_code" != "200" ]]; then
    echo "HTTPS CSS check failed (${css_code})"
    return 1
  fi

  css_code="$(curl -skf --noproxy '*' --resolve "${canonical_host}:443:127.0.0.1" -o /dev/null -w '%{http_code}' --max-time 15 "${https_url}/vendor/fontawesome/css/all.min.css" 2>/dev/null || true)"
  css_code="${css_code:-000}"
  if [[ "$css_code" != "200" ]]; then
    echo "HTTPS vendor CSS check failed (${css_code})"
    return 1
  fi

  # The updater keeps Node stopped through its Nginx step. Dynamic CSS is
  # verified only after the application is restarted and healthy.
  if [[ "$phase" == "prestart" ]]; then
    return 0
  fi

  css_code="$(curl -skf --noproxy '*' --resolve "${canonical_host}:443:127.0.0.1" -o /dev/null -w '%{http_code}' --max-time 15 "${https_url}/css/theme-vars.css" 2>/dev/null || true)"
  css_code="${css_code:-000}"
  if [[ "$css_code" != "200" ]]; then
    echo "HTTPS theme-vars.css check failed (${css_code})"
    return 1
  fi

  return 0
}

verify_https_deployment() {
  verify_https_only_deployment "$@"
}

verify_dual_stack_deployment() {
  verify_https_only_deployment "$@"
}
