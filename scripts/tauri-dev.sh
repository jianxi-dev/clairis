#!/usr/bin/env bash
# tauri CLI 包装：让 `npm run tauri dev` 跟随 VITE_DEV_PORT（issue #3149）。
#
# 背景：vite.config.ts 读 VITE_DEV_PORT（默认 1420、strictPort），但
# src-tauri/tauri.conf.json 的 build.devUrl 硬编码 http://localhost:1420。
# 并行 worktree 用 session-worktree.sh 分配空闲端口后，vite 在 $VITE_DEV_PORT
# 就绪而 Tauri 仍等 1420，180s 超时。此前只能手工内联覆盖：
#   npm run tauri -- dev --config '{"build":{"devUrl":"http://localhost:1425"}}'
#
# 本包装在「$1 == dev 且 VITE_DEV_PORT 已设且 ≠ 1420 且参数未自带 --config」时
# 注入该 --config；其余情况（build / 无参数 / 自带 --config / VITE_DEV_PORT 未设
# 或非数字）原样透传。Tauri CLI 的 --config 接受内联 JSON 字符串（RFC 7396
# JSON Merge Patch），不支持环境变量插值，故用包装而非改 tauri.conf.json。
set -euo pipefail

# 切到仓库根：tauri CLI 以 cwd 定位 src-tauri/tauri.conf.json，且
# beforeDevCommand（npm run dev）需在仓库根执行。从任意 cwd 调用都成立。
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# tauri CLI 解析：优先 PATH 上的 tauri（npm run 时 node_modules/.bin 已入 PATH），
# 回退本地 node_modules/.bin，最后回退 npx。
if command -v tauri >/dev/null 2>&1; then
  TAURI_CMD=(tauri)
elif [[ -x "$ROOT_DIR/node_modules/.bin/tauri" ]]; then
  TAURI_CMD=("$ROOT_DIR/node_modules/.bin/tauri")
else
  TAURI_CMD=(npx --no-install tauri)
fi

# 参数中是否已自带 --config / -c（Tauri CLI 的 config 短选项）。
has_config=0
for arg in "$@"; do
  case "$arg" in
    --config|--config=*|-c|-c=?*) has_config=1; break ;;
  esac
done

# 是否需要注入 devUrl：$1 == dev，且 VITE_DEV_PORT 为正整数且 ≠ 1420。
# 与 vite.config.ts 的 `Number(process.env.VITE_DEV_PORT) || 1420` 对齐：
# 非数字 / 0 / 未设 → vite 回落 1420 → 无需注入。
port="${VITE_DEV_PORT:-}"
if [[ "${1:-}" == "dev" && "$has_config" == "0" \
  && "$port" =~ ^[0-9]+$ ]] && (( 10#$port > 0 )) && (( 10#$port != 1420 )); then
  exec "${TAURI_CMD[@]}" "$@" --config "{\"build\":{\"devUrl\":\"http://localhost:${port}\"}}"
fi

exec "${TAURI_CMD[@]}" "$@"