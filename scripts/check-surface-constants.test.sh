#!/usr/bin/env bash
# 反棘轮门禁的自测：注入违规 / 未登记 / 计数上涨必须退 1；登记项删除必须放行。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cat > "$TMP/bad.ts" <<'EOF'
const MENU = [{ id: "a", label: "A" }];
EOF
cat > "$TMP/two.ts" <<'EOF'
const MENU = [
  { id: "a", label: "A" },
  { id: "b", label: "B" },
];
EOF
cat > "$TMP/good.ts" <<'EOF'
const X = 1;
EOF
echo '{"files":{}}' > "$TMP/empty.json"
printf '{"files":{"%s":{"MENU":1}}}\n' "$TMP/bad.ts" > "$TMP/one.json"
printf '{"files":{"%s":{"MENU":1}}}\n' "$TMP/good.ts" > "$TMP/stale.json"

run() {
  node "$ROOT/scripts/check-surface-constants.mjs" "$@"
}

if run --no-baseline "$TMP/bad.ts" >/dev/null 2>&1; then
  echo "❌ 违规 fixture 未被拦截"
  exit 1
fi

run --no-baseline "$TMP/good.ts" >/dev/null

if run --baseline "$TMP/empty.json" "$TMP/bad.ts" >/dev/null 2>&1; then
  echo "❌ 未登记常量未被拦截"
  exit 1
fi

run --baseline "$TMP/one.json" "$TMP/bad.ts" >/dev/null

if run --baseline "$TMP/one.json" "$TMP/two.ts" >/dev/null 2>&1; then
  echo "❌ 计数上涨未被拦截"
  exit 1
fi

run --baseline "$TMP/stale.json" "$TMP/good.ts" >/dev/null

echo "✅ 反棘轮门禁自测通过（违规 / 未登记 / 上涨 / 删除）"
