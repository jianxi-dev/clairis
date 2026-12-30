#!/usr/bin/env bash
# tauri 开发运行包装：让 `npm run tauri dev` 跟随 VITE_DEV_PORT（issue #3149），
# 并在 dev 构建里关掉 release 专用的 `custom-protocol` 特性。
#
# 背景：vite.config.ts 读 VITE_DEV_PORT（默认 1420、strictPort），但
# src-tauri/tauri.conf.json 的 build.devUrl 硬编码 http://localhost:1420。
# 并行 worktree 用 session-worktree.sh 分配空闲端口后，vite 在 $VITE_DEV_PORT
# 就绪而 Tauri 仍等 1420，180s 超时。
#
# 为什么直接跑 cargo：`custom-protocol` 是 Tauri 判定 dev/release 的开关，
# Cargo.toml 把它列为 default（release 构建内嵌生产 dist，#3389）。CLI 的
# `tauri dev` 未暴露 `--no-default-features`，无法在 dev 侧关掉它——若默认
# 启用，dev 会去加载内嵌 dist 而不是 dev server（HMR/源码失效）。故这里
# 直接 `cargo run --no-default-features`，并接管 beforeDevCommand 与 devUrl。
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

port="${VITE_DEV_PORT:-}"
if [[ ! "$port" =~ ^[0-9]+$ ]] || (( 10#$port <= 0 )); then
  port=1420
fi

# beforeDevCommand（vite.config.ts 的 server.port 与 strictPort）。
VITE_DEV_PORT="$port" npm run dev &
DEV_SERVER_PID=$!

cleanup() {
  kill "$DEV_SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# devUrl 覆盖：Tauri 的 build.rs 读取 TAURI_CONFIG（JSON Merge Patch）。
export TAURI_CONFIG="{\"build\":{\"devUrl\":\"http://localhost:${port}\"}}"

# 关掉 default（含 custom-protocol），dev 继续走 dev server；其余参数透传。
cargo run --no-default-features --manifest-path src-tauri/Cargo.toml -- "$@"
