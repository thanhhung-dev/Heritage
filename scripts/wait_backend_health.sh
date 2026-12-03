#!/bin/sh
set -eu
i=0
while [ "$i" -lt 30 ]; do
  i=$((i + 1))
  status=$(docker inspect heritage-backend --format '{{.State.Health.Status}}')
  echo "t=$((i * 10))s health=$status"
  if [ "$status" = healthy ]; then
    curl -fsS -m 8 http://127.0.0.1:8000/api/health
    echo
    exit 0
  fi
  if [ "$status" = unhealthy ]; then
    docker logs heritage-backend --tail 20
    exit 1
  fi
  sleep 10
done
docker logs heritage-backend --tail 20
exit 1
