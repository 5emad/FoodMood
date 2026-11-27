# Docker deployment and data migration

The stack contains MongoDB 7, the Node/React application, and Nginx. MongoDB has no host port. The application has no host port. Nginx is the only public entry point. The database lives in `.docker-data/mongo`; uploads, receipts, logs, and PDF cache use persistent host directories. `docker compose down` does not delete these paths. Never run `docker compose down -v` or delete `.docker-data` to update the stack.

For a new installation with no existing database, skip the migration section. MongoDB creates the application user on first startup.

## Prepare

On the deployment host, install Docker Engine with Compose. Keep the existing `.env` and all of its encryption keys; changing these keys may make existing encrypted data unreadable. Copy `.env.docker.example` to `.env.docker`, replace both passwords with different, long, alphanumeric random values, and keep this file private (`chmod 600 .env.docker`). Use the same database name as the existing deployment. Do not reuse the existing MongoDB password unless you intend to.

Set `APP_URL` and `ALLOWED_ORIGINS` in `.env` to the actual public URL. For the default HTTP configuration use `http://...` and `TRUST_TLS=false`. For TLS use `https://...` and `TRUST_TLS=true`. Keep all other existing `.env` values, especially `SESSION_SECRET`, `JWT_SECRET`, `BACKUP_SECRET`, `PASSWORD_PEPPER`, and the encryption keys. Copy existing `backend/public/uploads`, `backend/storage`, `backend/logs`, and `certs` from an older installation into this checkout before starting containers. Keep their permissions writable by the app container. The app binds to port 3000 only inside Docker.

## Existing MongoDB migration

Use a maintenance window so writes stop while the backup is taken. Keep the current MongoDB service running during the dump. Install MongoDB Database Tools (`mongodump`) on the host. Export the original URI from the old `.env` as `SOURCE_MONGODB_URI` and run:

```bash
export SOURCE_MONGODB_URI='mongodb://olduser:oldpassword@127.0.0.1:27017/food_ordering?authSource=food_ordering'
bash deploy/docker-migrate.sh
```

`SOURCE_DB` defaults to `food_ordering`. The script writes a compressed archive to `.docker-backups`, starts only the Docker MongoDB service, refuses to restore into a nonempty target database, and leaves the old database untouched. Check the archive and the restored collection counts before switching traffic. If the script fails after a partial restore, preserve both databases and the archive; do not retry into that nonempty target. Investigate the error and restore to a fresh target directory.

Do not mount a live host MongoDB data directory directly into the container. A logical dump and restore avoids file format, platform, ownership, and running-process conflicts. The old `mongod` and the new container can coexist because Docker does not publish port 27017.

## Start

For HTTP:

```bash
docker compose --env-file .env.docker config -q
docker compose --env-file .env.docker up -d --build
docker compose --env-file .env.docker ps
```

For HTTPS, place `fullchain.pem` and `privkey.pem` in `certs/ssl`, set the HTTPS values in `.env`, then run:

```bash
docker compose --env-file .env.docker -f compose.yaml -f compose.tls.yaml config -q
docker compose --env-file .env.docker -f compose.yaml -f compose.tls.yaml up -d --build
```

Stop the old host Nginx and app service before starting Docker Nginx so ports 80 and 443 are free. Stop old MongoDB only after checking the restored data and successful application login. Keep the old database files and the archive until the new deployment has been verified and backed up. The certificate upload feature from the legacy host installer uses host systemd and does not reload container Nginx; in Docker, replace the mounted PEM files and run `docker compose --env-file .env.docker -f compose.yaml -f compose.tls.yaml restart nginx`.

For updates, keep the same `.env`, `.env.docker`, and data directories and run `docker compose --env-file .env.docker up -d --build`. Do not run the legacy `deploy/update.sh` on the Docker deployment. Back up both the MongoDB database and the persistent file directories before updates. The original host database remains a rollback source until new writes begin; once new writes begin, use a fresh Docker database backup for rollback.

## Hardening and resource limits (1.11)

- The app image contains production dependencies only and runs as the unprivileged `node` user. On start, the entrypoint fixes ownership of `backend/public/uploads`, `backend/storage`, `backend/logs`, `.cache` and `.env`, then drops to `node` with an empty capability set. Application code stays root-owned and read-only for the app user.
- All containers use `no-new-privileges`, PID limits and rotated JSON logs (5 × 10 MB). The app container drops every capability except the ones the entrypoint needs for the ownership fix.
- Default limits: app 1 GB / 1.5 CPU (Node heap 512 MB), MongoDB 1 GB / 1 CPU (WiredTiger cache 0.5 GB), Nginx 256 MB. Override them in `.env.docker` (`APP_MEM_LIMIT`, `APP_CPUS`, `APP_HEAP_MB`, `MONGO_MEM_LIMIT`, `MONGO_CPUS`, `MONGO_CACHE_GB`, `NGINX_MEM_LIMIT`, `MONGODB_MAX_POOL_SIZE`). Keep `MONGO_CACHE_GB` around half of `MONGO_MEM_LIMIT`.
- Nginx enables gzip, upstream keepalive, HTTP/2 and HSTS (TLS overlay) and hides its version.
- The PWA service worker needs HTTPS; use the TLS overlay in production so Android installation works.
