#!/bin/sh
# First boot on an empty volume: start from the bundled snapshot (resumes
# ingestion at its saved cursor instead of replaying from the deployment block).
set -e
if [ ! -f /data/indexer.db ] && [ -f /app/seed/indexer.db ]; then
  cp /app/seed/indexer.db /data/indexer.db
  echo "seeded /data/indexer.db from the bundled snapshot"
fi
exec /app/proof402-indexer "$@"
