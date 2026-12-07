#!/usr/bin/env bash
# FreshBar Week 14 verification: API, Security, Persistence, Failure/Recovery.
# Usage: ./scripts/verify-w14.sh [BASE_URL] [SHIFT_API_KEY]
#   COMPOSE_FILE=compose.prod.yaml ./scripts/verify-w14.sh http://127.0.0.1:8081 "$SHIFT_API_KEY"
# Run from the repo root on the machine that runs the containers.
set -u
cd "$(dirname "$0")/.."

BASE="${1:-http://localhost:8081}"
KEY="${2:-${SHIFT_API_KEY:-freshbar-dev-pin}}"
COMPOSE_FILE="${COMPOSE_FILE:-compose.yaml}"
LOG="w14-verification-log.txt"
DC="docker compose -f $COMPOSE_FILE"
PASS=0; FAIL=0

exec > >(tee "$LOG") 2>&1

ok()   { echo "  [PASS] $1"; PASS=$((PASS+1)); }
bad()  { echo "  [FAIL] $1"; FAIL=$((FAIL+1)); }
check() { # check "label" expected actual
  if [ "$2" = "$3" ]; then ok "$1 (got $3)"; else bad "$1 (expected $2, got $3)"; fi
}
code()  { curl -s -o /dev/null -m 10 -w '%{http_code}' "$@"; }
wait_healthy() { # wait until nginx can reach both services
  for _ in $(seq 1 40); do
    [ "$(code "$BASE/health/stock")" = 200 ] && [ "$(code "$BASE/health/alerts")" = 200 ] && return 0
    sleep 2
  done
  return 1
}
jget() { sed -n "s/.*\"$1\":\"\{0,1\}\([^\",}]*\).*/\1/p" | head -1; }

echo "=== FreshBar Week 14 Verification ==="
echo "Time:    $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "Host:    $(hostname)"
echo "Target:  $BASE   Compose: $COMPOSE_FILE"
wait_healthy || { echo "Stack not healthy at $BASE"; exit 2; }
AUTH=(-H "X-API-Key: $KEY" -H "Content-Type: application/json")

echo; echo "--- Suite A: API CRUD & Alerts ---"
EXP=$(date -u -d "+2 days" +%F 2>/dev/null || date -u -v+2d +%F)
RES=$(curl -s -m 10 -w '\n%{http_code}' -X POST "$BASE/stock" "${AUTH[@]}" \
  -d "{\"itemName\":\"W14 Test Milk\",\"category\":\"DAIRY\",\"storageZone\":\"CHILLER\",\"qty\":1,\"parLevel\":5,\"unit\":\"carton\",\"expiryDate\":\"$EXP\"}")
check "POST /stock" 201 "$(echo "$RES" | tail -1)"
ID=$(echo "$RES" | head -1 | jget batchId)
echo "  created batchId=$ID"
check "GET /stock" 200 "$(code "$BASE/stock")"
check "PUT /stock/$ID" 200 "$(code -X PUT "$BASE/stock/$ID" "${AUTH[@]}" -d '{"qty":8}')"
ALERTS=$(curl -s -m 10 "$BASE/alerts")
check "GET /alerts" 200 "$(code "$BASE/alerts")"
echo "$ALERTS" | grep -q '"fefoUseFirst"' && ok "alerts payload has fefoUseFirst/belowPar/expired" || bad "alerts payload shape"
echo "  alerts summary: $(echo "$ALERTS" | grep -o '"summary":{[^}]*}')"
check "DELETE /stock/$ID" 200 "$(code -X DELETE "$BASE/stock/$ID" "${AUTH[@]}")"
check "DELETE again -> not found" 404 "$(code -X DELETE "$BASE/stock/$ID" "${AUTH[@]}")"

echo; echo "--- Suite B: Security ---"
check "POST without X-API-Key" 401 "$(code -X POST "$BASE/stock" -H 'Content-Type: application/json' -d '{"itemName":"x"}')"
check "POST with wrong X-API-Key" 401 "$(code -X POST "$BASE/stock" -H 'X-API-Key: wrong' -H 'Content-Type: application/json' -d '{"itemName":"x"}')"
check "POST invalid category" 400 "$(code -X POST "$BASE/stock" "${AUTH[@]}" -d '{"itemName":"x","category":"BAD"}')"
check "POST malformed JSON" 400 "$(code -X POST "$BASE/stock" "${AUTH[@]}" -d '{oops')"
check "GET stays public (read-only)" 200 "$(code "$BASE/stock")"
HDRS=$(curl -sI -m 10 "$BASE/")
for h in X-Content-Type-Options X-Frame-Options Referrer-Policy Content-Security-Policy; do
  echo "$HDRS" | grep -qi "^$h:" && ok "header $h present" || bad "header $h missing"
done
echo "$HDRS" | grep -qiE '^server: nginx/[0-9]' && bad "Nginx version leaked" || ok "Nginx version hidden"
for s in freshbar-stock-service freshbar-alert-service; do
  check "$s runs as" node "$(docker exec $s whoami 2>/dev/null)"
done
for p in 3001 3002; do
  c=$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:$p/health"); [ "$c" = 000 ] && ok "host port :$p not published (connection refused)" || bad "host port :$p reachable (HTTP $c)"
done
docker ps --filter name=freshbar --format '  {{.Names}}: {{.Status}}'

echo; echo "--- Suite C: Data Persistence ---"
MR=$(curl -s -m 10 -X POST "$BASE/stock" "${AUTH[@]}" -d '{"itemName":"W14 Persistence Marker","category":"SYRUP","storageZone":"BAR","qty":3,"parLevel":1,"unit":"bottle","expiryDate":"2030-01-01"}')
MID=$(echo "$MR" | jget batchId); echo "  marker batchId=$MID"
[ -n "$MID" ] && ok "marker batch created" || bad "marker batch created"
has_marker() { curl -s -m 10 "$BASE/stock" | grep -q "$MID"; }
$DC restart >/dev/null 2>&1; wait_healthy
has_marker && ok "marker present after 'docker compose restart'" || bad "marker lost after restart"
$DC down >/dev/null 2>&1; $DC up -d >/dev/null 2>&1; wait_healthy
has_marker && ok "marker present after 'docker compose down' + 'up -d' (volume kept)" || bad "marker lost after down/up"

echo; echo "--- Suite D: Failure & Recovery ---"
docker stop freshbar-alert-service >/dev/null
sleep 2
c=$(code "$BASE/alerts"); [ "$c" != 200 ] && ok "alerts unavailable while alert-service stopped (HTTP $c)" || bad "alerts still 200 while stopped"
check "nginx gateway still up" 200 "$(code "$BASE/")"
check "stock writes still work (isolated failure)" 201 "$(code -X POST "$BASE/stock" "${AUTH[@]}" -d '{"itemName":"W14 During Outage","category":"BEANS","storageZone":"DRY_STORE","qty":2,"parLevel":1,"unit":"bag","expiryDate":"2030-01-01"}')"
docker start freshbar-alert-service >/dev/null
wait_healthy && ok "alert-service recovered" || bad "alert-service did not recover"
check "GET /alerts after recovery" 200 "$(code "$BASE/alerts")"

# cleanup test data
for id in $MID; do curl -s -o /dev/null -m 10 -X DELETE "$BASE/stock/$id" "${AUTH[@]}"; done
OUT=$(curl -s -m 10 "$BASE/stock" | grep -o '"batchId":"[^"]*","itemName":"W14 During Outage"' | sed 's/"batchId":"\([^"]*\)".*/\1/')
for id in $OUT; do curl -s -o /dev/null -m 10 -X DELETE "$BASE/stock/$id" "${AUTH[@]}"; done

echo; echo "=== RESULT: $PASS passed, $FAIL failed ==="
[ "$FAIL" -eq 0 ] && echo "ALL SUITES PASS" || echo "SOME CHECKS FAILED"
[ "$FAIL" -eq 0 ]
