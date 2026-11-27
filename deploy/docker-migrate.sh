#!/usr/bin/env bash
set -euo pipefail

# Export SOURCE_MONGODB_URI for the existing, still-running MongoDB first.
# This script never stops or writes to the source database.
cd "$(dirname "$0")/.."
for program in docker mongodump; do
  command -v "$program" >/dev/null || { echo "Missing command: $program" >&2; exit 1; }
done
[[ -f .env && -f .env.docker ]] || { echo "Create .env and .env.docker first" >&2; exit 1; }
[[ -n "${SOURCE_MONGODB_URI:-}" ]] || { echo "Set SOURCE_MONGODB_URI to the current database URI" >&2; exit 1; }
source_db="${SOURCE_DB:-food_ordering}"
[[ "$source_db" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "Invalid SOURCE_DB" >&2; exit 1; }

mkdir -p .docker-backups
chmod 700 .docker-backups
archive=".docker-backups/pre-docker-$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
echo "Creating a full MongoDB archive at $archive"
mongodump --uri "$SOURCE_MONGODB_URI" --db "$source_db" --archive="$archive" --gzip
[[ -s "$archive" ]] || { echo "Backup is empty; aborting" >&2; exit 1; }
chmod 600 "$archive"

compose=(docker compose --env-file .env.docker)
"${compose[@]}" up -d --wait mongo
"${compose[@]}" exec -T mongo sh -ec '
  test "${MONGO_DB:-food_ordering}" = "$1" || { echo "Source and target database names differ" >&2; exit 1; }
  mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval \
    "if (db.getSiblingDB(process.env.MONGO_DB || \"food_ordering\").getCollectionNames().filter(n => !n.startsWith(\"system.\")).length) quit(2)"
' sh "$source_db" || { echo "Target database is not empty or MongoDB is unavailable; archive preserved at $archive" >&2; exit 1; }

echo "Restoring into the empty Docker database"
"${compose[@]}" exec -T mongo sh -c 'exec mongorestore --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --archive --gzip --stopOnError' < "$archive"
echo "Migration completed. Backup: $archive. The source database was not modified."
echo "Now start app and nginx with docker compose --env-file .env.docker up -d --build"
