#!/bin/bash
# Biaoyue — mandatory pre-handoff verification
# Run before handing code to the user. All steps must pass.
set -e

echo "═══════════════════════════════════════"
echo "  Biaoyue Verification Suite"
echo "═══════════════════════════════════════"

FAIL=0

# 1. TypeScript
echo ""
echo "── 1. TypeScript ──"
if npx tsc --noEmit; then
  echo "  ✅ TypeScript"
else
  echo "  ❌ TypeScript errors"
  FAIL=1
fi

# 1b. ESLint
echo ""
echo "── 1b. ESLint ──"
if npx eslint src/ --max-warnings 50; then
  echo "  ✅ ESLint"
else
  echo "  ❌ ESLint errors"
  FAIL=1
fi

# 1c. App ACL manifest（应用命令白名单与 generate_handler! 对账）
echo ""
echo "── 1c. App ACL Manifest ──"
if node scripts/check-app-acl.mjs --check; then
  echo "  ✅ App ACL manifest"
else
  echo "  ❌ App ACL manifest failures"
  FAIL=1
fi

# 2. Unit tests
echo ""
echo "── 2. Unit Tests ──"
if npm test -- --reporter=verbose 2>&1 | tail -3; then
  echo "  ✅ Unit tests"
else
  echo "  ❌ Unit test failures"
  FAIL=1
fi

# 3. CSS manifest
echo ""
echo "── 3. CSS Manifest ──"
if bash scripts/css-manifest-check.sh; then
  echo "  ✅ CSS manifest"
else
  echo "  ❌ CSS manifest failures"
  FAIL=1
fi

# 3b. Docs Governance Gate
echo ""
echo "── 3b. Docs Governance Gate ──"
if npm run docs:check; then
  echo "  ✅ Docs governance gate"
else
  echo "  ❌ Docs governance gate failures"
  FAIL=1
fi

# 3c. Token Gate
echo ""
echo "── 3c. Token Gate ──"
if node scripts/check-tokens.mjs; then
  echo "  ✅ Token gate"
else
  echo "  ❌ Token gate failures"
  FAIL=1
fi

# 3d. Interaction Gate
echo ""
echo "── 3d. Interaction Gate ──"
if node scripts/check-interaction.mjs; then
  echo "  ✅ Interaction gate"
else
  echo "  ❌ Interaction gate failures"
  FAIL=1
fi

# 3e. Icon Gate
echo ""
echo "── 3e. Icon Gate ──"
if node scripts/check-icons.mjs; then
  echo "  ✅ Icon gate"
else
  echo "  ❌ Icon gate failures"
  FAIL=1
fi

# 3f. Surface Constants Gate
echo ""
echo "── 3f. Surface Constants Gate ──"
if node scripts/check-surface-constants.mjs; then
  echo "  ✅ Surface constants gate"
else
  echo "  ❌ Surface constants gate failures"
  FAIL=1
fi

# 3f. Surface Constants Gate
echo ""
echo "── 3f. Surface Constants Gate ──"
if node scripts/check-surface-constants.mjs; then
  echo "  ✅ Surface constants gate"
else
  echo "  ❌ Surface constants gate failures"
  FAIL=1
fi

# 3g. Px Gate
echo ""
echo "── 3g. Px Gate ──"
if node scripts/check-px.mjs; then
  echo "  ✅ Px gate"
else
  echo "  ❌ Px gate failures"
  FAIL=1
fi

# 4. Rust
echo ""
echo "── 4. Rust ──"
if cargo check --manifest-path src-tauri/Cargo.toml 2>&1 | grep -q "Finished"; then
  echo "  ✅ Rust compilation"
else
  echo "  ❌ Rust errors"
  FAIL=1
fi

# 5. E2E Browser (UI layout)
echo ""
echo "── 5. E2E 端口校验 ──"
# reuseExistingServer 会复用端口上别的检出留下的 dev server（跑错代码），开跑前校验占用者 cwd。
E2E_PORT="${PW_DEV_PORT:-1424}"
echo "  dev server 端口：${E2E_PORT}"
echo "  当前工作目录：$(pwd)"
PORT_PID="$(lsof -ti:"${E2E_PORT}" 2>/dev/null | head -1 || true)"
if [ -n "${PORT_PID}" ]; then
  PORT_CWD="$(lsof -p "${PORT_PID}" 2>/dev/null | awk '$4=="cwd"{print $NF}' | head -1 || true)"
  echo "  端口已被 PID ${PORT_PID} 占用，其 cwd：${PORT_CWD:-未知}"
  if [ "${PORT_CWD}" != "$(pwd)" ]; then
    echo "  ❌ 端口 ${E2E_PORT} 上的 dev server 不属于当前工作区（${PORT_CWD}）。"
    echo "     reuseExistingServer 会复用它 → 测试将跑在别的检出上。"
    echo "     处置：换端口重跑（PW_DEV_PORT=<空闲端口> bash scripts/verify.sh），"
    echo "     或先停掉该进程（kill ${PORT_PID}）。"
    FAIL=1
  else
    echo "  ✅ 端口占用者属于当前工作区，可安全复用。"
  fi
else
  echo "  端口空闲，Playwright 将自行启动 dev server。"
fi

echo ""
echo "── 5b. E2E Browser (UI layout) ──"
if npx playwright test --reporter=dot 2>&1; then
  echo "  ✅ E2E Browser"
else
  echo "  ❌ E2E Browser failures"
  FAIL=1
fi

# 6. E2E Tauri Mock (file operations)
echo ""
echo "── 6. E2E Tauri Mock (9 file-op tests) ──"
if npx playwright test --config=playwright.tauri.config.ts --reporter=dot 2>&1; then
  echo "  ✅ E2E Tauri Mock"
else
  echo "  ❌ E2E Tauri Mock failures"
  FAIL=1
fi

echo ""
echo "═══════════════════════════════════════"
if [ $FAIL -eq 0 ]; then
  echo "  ✅ ALL CHECKS PASSED — Ready for handoff"
else
  echo "  ❌ $FAIL check(s) failed — Fix before handoff"
fi
echo "═══════════════════════════════════════"
exit $FAIL
