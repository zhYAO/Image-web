#!/usr/bin/env bash
set -euo pipefail

home=$(mktemp -d)
trap 'rm -rf "$home"' EXIT
cache=${DENO_DIR:-$home/cache}
config=../../functions/provider-diagnostics/deno.json
DENO_DIR="$cache" DENO_NO_UPDATE_CHECK=1 deno cache --config "$config" --frozen ./*.deno.ts

role=default
key="sb_secret_synthetic_${role}_not_real"
env -i PATH="$PATH" HOME="$home" DENO_DIR="$cache" DENO_NO_UPDATE_CHECK=1 \
  SUPABASE_URL=https://native-test.supabase.invalid \
  SUPABASE_SECRET_KEYS="{\"default\":\"$key\"}" \
  SUPABASE_PUBLISHABLE_KEYS='{"default":"sb_publishable_synthetic_not_real"}' \
  ZIMAGE_PROVIDER_DIAGNOSTICS_ENABLED=true \
  ZIMAGE_PROVIDER_DIAGNOSTICS_CAMPAIGN_ID=11111111-1111-4111-8111-111111111111 \
  ZIMAGE_OPENAI_ENABLED=true OPENAI_API_KEY=synthetic-openai \
  ZIMAGE_DOUBAO_EDGE_ENABLED=true ARK_API_KEY=synthetic-ark \
  ZIMAGE_DOUBAO_VISION_MODEL=synthetic-vision ZIMAGE_DOUBAO_CHAT_MODEL=synthetic-chat \
  deno test --config "$config" --frozen --cached-only \
    --allow-env --deny-net --no-prompt ./*.deno.ts
