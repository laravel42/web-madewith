#!/usr/bin/env bash
# Wait until the Neon AI Gateway answers a model again (after its daily spend limit resets),
# checking every 15 minutes with a tiny request, then exit 0 so a job can chain the real work:
#
#   bash workers/utils/wait-for-neon.sh amazon-ergo-1-0 && bun workers/utils/score-pages.mjs --model amazon-ergo-1-0 …
#
# Gives up (exit 1) after 36 hours.
set -u
MODEL="${1:-amazon-ergo-1-0}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
set -a; . <(grep -E '^NEON_AI_GATEWAY_(BASE_URL|TOKEN)=' "$ROOT/.env"); set +a
for i in $(seq 1 144); do
  code=$(curl -s -m 120 -o /dev/null -w '%{http_code}' "$NEON_AI_GATEWAY_BASE_URL/v1/chat/completions" \
    -H "Authorization: Bearer $NEON_AI_GATEWAY_TOKEN" -H 'content-type: application/json' \
    -d "{\"model\":\"$MODEL\",\"max_tokens\":16,\"messages\":[{\"role\":\"user\",\"content\":\"Say OK.\"}]}")
  if [ "$code" = "200" ]; then echo "$(date '+%F %T') Neon AI Gateway answers $MODEL again"; exit 0; fi
  echo "$(date '+%F %T') Neon AI Gateway: HTTP $code (daily limit?); next check in 15 minutes"
  sleep 900
done
echo "gave up after 36 hours"; exit 1
