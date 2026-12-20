#!/usr/bin/env bash
# FTS5 10万页 benchmark 复跑脚本（ticket 1.1）
# 用法: bash run.sh [输出 db 路径]
# 依赖: cargo (rusqlite bundled 编译约 2-3 分钟，需 crates mirror)
set -euo pipefail
cd "$(dirname "$0")"
DB="${1:-bench.db}"
echo "== build =="
cargo build --release
echo "== run =="
./target/release/fts5-bench "$DB"
echo "== cleanup =="
rm -f "$DB" "$DB-wal" "$DB-shm"
echo "done"
