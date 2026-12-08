#!/usr/bin/env bash
# End-to-end smoke test against a running stack (docker compose up). Uploads a document, waits
# for ingestion, runs a hybrid search, and asks a question through the chat SSE endpoint, both
# directly against the API and through the web container's proxy.
#
# The chat check expects LLM_PROVIDER=fake: it asserts on the fake model's marker so it can run
# without an API key.
set -euo pipefail

API="${API_URL:-http://127.0.0.1:4100}"
WEB="${WEB_URL:-http://127.0.0.1:5180}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

json_field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=process.argv[1].split(".").reduce((o,k)=>o?.[k],JSON.parse(s));console.log(typeof v==="object"?JSON.stringify(v):v)})' "$1"; }

echo "==> health"
health="$(curl -fsS "$API/api/health")"
echo "$health"
provider="$(echo "$health" | json_field llm.provider)"

echo "==> upload"
cat >"$WORK/smoke-runbook.md" <<MD
# Smoke Runbook $(date +%s%N)

## Backups

The orchard database is backed up every night at 01:30 UTC and backups are kept for 45 days.

## Error codes

Error QX-981 means the cold-storage bucket rejected the upload.
MD
upload="$(curl -fsS -F "file=@$WORK/smoke-runbook.md;type=text/markdown" "$API/api/documents")"
id="$(echo "$upload" | json_field document.id)"
[[ -n "$id" ]] || fail "upload returned no document id: $upload"
echo "document $id"

echo "==> wait for ingestion"
status=""
for _ in $(seq 1 60); do
  status="$(curl -fsS "$API/api/documents/$id" | json_field document.status)"
  [[ "$status" == "ready" || "$status" == "failed" ]] && break
  sleep 1
done
[[ "$status" == "ready" ]] || fail "document status is '$status'"
echo "ready"

echo "==> hybrid search"
search="$(curl -fsS -H 'Content-Type: application/json' -d '{"query":"what does QX-981 mean","mode":"hybrid","limit":3}' "$API/api/search")"
echo "$search" | json_field results.0.text | grep -q "QX-981" || fail "search did not return the QX-981 chunk: $search"
echo "top hit contains QX-981"

echo "==> chat (SSE)"
chat="$(curl -fsS -N -H 'Content-Type: application/json' -d '{"message":"How long are orchard database backups kept?"}' "$API/api/chat")"
for event in meta sources delta done; do
  grep -q "^event: $event$" <<<"$chat" || fail "chat stream has no '$event' event: $chat"
done
if [[ "$provider" == "fake" ]]; then
  grep -q '\[fake LLM, not Claude\]' <<<"$chat" || fail "expected the fake model's marker in: $chat"
  grep -q '45 days' <<<"$chat" || fail "expected the backup retention in the answer: $chat"
  grep -q '"grounded":true' <<<"$chat" || fail "expected a grounded answer: $chat"
fi
echo "chat streamed meta, sources, delta and done"

echo "==> not in documents"
offtopic="$(curl -fsS -N -H 'Content-Type: application/json' -d '{"message":"What is the best sourdough hydration?"}' "$API/api/chat")"
grep -q '"grounded":false' <<<"$offtopic" || fail "expected an ungrounded answer for an off-topic question: $offtopic"
echo "off-topic question was not answered from the documents"

echo "==> web proxy"
curl -fsS "$WEB/" | grep -q '<div id="root">' || fail "web did not serve index.html"
curl -fsS "$WEB/api/health" | grep -q '"status":"ok"' || fail "web did not proxy /api"
proxied="$(curl -fsS -N -H 'Content-Type: application/json' -d '{"message":"When are orchard backups taken?"}' "$WEB/api/chat")"
grep -q "^event: done$" <<<"$proxied" || fail "chat through the web proxy did not finish: $proxied"
echo "web serves the app and proxies the API, including SSE"

echo "==> cleanup"
curl -fsS -X DELETE -o /dev/null -w '%{http_code}\n' "$API/api/documents/$id" | grep -q 204 || fail "delete failed"
echo "OK"
