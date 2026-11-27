#!/bin/sh
# Fix ownership of the writable runtime paths (host bind mounts), then drop root
# and run the application as the unprivileged "node" user.
set -eu

for dir in backend/public/uploads backend/storage backend/logs .cache; do
  mkdir -p "/opt/food/$dir"
  if [ "$(stat -c %U "/opt/food/$dir")" != "node" ]; then
    chown -R node:node "/opt/food/$dir"
  fi
done
# The app updates .env from the superadmin settings page.
if [ -f /opt/food/.env ] && [ "$(stat -c %U /opt/food/.env)" != "node" ]; then
  chown node:node /opt/food/.env
  chmod 600 /opt/food/.env
fi

exec setpriv --reuid=node --regid=node --init-groups --inh-caps=-all --bounding-set=-all -- "$@"
