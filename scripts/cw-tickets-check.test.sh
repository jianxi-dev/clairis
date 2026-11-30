#!/usr/bin/env bash
# =============================================================================
# cw-tickets-check.test.sh —— C11 输入对账 / C12 交付对账 的表格解析回归
#
# 为什么需要这组用例（2026-11-30 事故）:
#   1) 七列成为新规范后，C11 仍按固定下标取「第 5 列 = 处置」。七列表里第 5 列
#      是「歧义点/候选」——候选留空时误报「处置列为空」（假红），处置写「待确认」
#      时反而放行（假绿），暂缓理由从未被校验。
#   2) C12 的 `交付对账豁免: 尚无代码合并` 一旦写进 spec issue 就永久生效：
#      #1846/#1854/#1859 合并后仍判 OK_EXEMPT，交付对账表长期不被校验
#      （用户反馈「对账表有时候出不来」）。
#   3) 交付对账表行间夹空行时，Markdown 会断成多张表；C12 只看行内容，看不出来。
#
# 本测试用假 gh 离线复现上述形态，不依赖网络与真实看板。
# 用法: bash scripts/cw-tickets-check.test.sh   退 0 = 全部通过
# =============================================================================
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$HERE/cw-tickets-check.sh"
PASS=0
FAIL=0
TMP=""

cleanup() { [[ -n "$TMP" && -d "$TMP" ]] && rm -rf "$TMP"; }
trap cleanup EXIT

ok()   { printf '  ✅ %s\n' "$1"; PASS=$((PASS + 1)); }
fail() { printf '  ❌ %s\n' "$1"; FAIL=$((FAIL + 1)); }

# 在临时仓库里跑真实脚本：REPO_ROOT 由脚本自身路径推导，故复制脚本 + conf 即可。
setup_repo() {
  TMP="$(mktemp -d)"
  mkdir -p "$TMP/scripts" "$TMP/bin" "$TMP/openspec/changes/t1"
  cp "$SRC" "$TMP/scripts/cw-tickets-check.sh"
  chmod +x "$TMP/scripts/cw-tickets-check.sh"
  cat > "$TMP/.change-workflow.conf" <<'CONF'
REPO="local/test"
INPUT_ALIGNMENT_SINCE="2026-01-01"
DELIVERY_ALIGNMENT_SINCE="2026-01-01"
CONF
  printf '%s\n' '- [ ] 1.1 示例票' > "$TMP/openspec/changes/t1/tasks.md"

  # 假 gh：issue list 区分 --state closed；issue view 原样吐 fixture。
  cat > "$TMP/bin/gh" <<'GH'
#!/usr/bin/env bash
case "$1 $2" in
  "issue list")
    if printf '%s' "$*" | grep -q -- '--state closed'; then
      cat "${FIX_CLOSED:?}"
    else
      cat "${FIX_LIST:?}"
    fi ;;
  "issue view") cat "${FIX_VIEW:?}" ;;
  *) echo "unexpected gh args: $*" >&2; exit 1 ;;
esac
GH
  chmod +x "$TMP/bin/gh"

  # 子票 + spec issue（Parent 指向 #100）
  cat > "$TMP/list.json" <<'LIST'
[{"number":101,"title":"[change=t1/1.1] 示例票","body":"**Parent**: #100"},
 {"number":100,"title":"[change=t1] 示例 spec","body":""}]
LIST
  printf '[]\n' > "$TMP/closed-none.json"
  printf '[]\n' > "$TMP/list-empty.json"
  cat > "$TMP/closed-one.json" <<'CLOSED'
[{"number":101,"title":"[change=t1/1.1] 示例票"}]
CLOSED
}

# mk_view <out> <comment-body>：gh issue view 的 comments 是 [{body:...}] 形状
mk_view() {
  printf '%s' "$2" | python3 -c 'import json,sys; print(json.dumps({"body":"","comments":[{"body":sys.stdin.read()}],"createdAt":"2026-02-01T00:00:00Z"}))' > "$1"
}

# run_case <名称> <view> <closed> <必须出现> [必须不出现]
run_case() {
  local name="$1" view="$2" closed="$3" expect="$4" unexpect="${5:-}" list="${6:-$TMP/list.json}" out=""
  FIX_VIEW="$view" FIX_LIST="$list" FIX_CLOSED="$closed" \
    PATH="$TMP/bin:$PATH" \
    "$TMP/scripts/cw-tickets-check.sh" --change t1 --live > "$TMP/out.txt" 2>&1 || true
  out="$(cat "$TMP/out.txt")"
  if printf '%s' "$out" | grep -qF -- "$expect" \
     && { [[ -z "$unexpect" ]] || ! printf '%s' "$out" | grep -qF -- "$unexpect"; }; then
    ok "$name"
  else
    fail "$name"
    printf '     期望包含: %s\n' "$expect"
    [[ -n "$unexpect" ]] && printf '     期望不含: %s\n' "$unexpect"
    sed 's/^/     | /' "$TMP/out.txt"
  fi
}

setup_repo

# ---- C11 -------------------------------------------------------------------
# 1) 七列表：候选留空、处置已填 → 必须按处置列判定为通过（旧实现误报「处置列为空」）
mk_view "$TMP/v1.json" '## 输入对账

| # | 功能模块 | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 冲突/疑点 | 处置 |
|---|---|---|---|---|---|---|
| 1 | 页签条 | 加宽一个指针 | 16→32px | | — | 做票 |

确认：全按默认'
run_case "C11 七列表：候选留空不应误判处置列为空" "$TMP/v1.json" "$TMP/closed-none.json" "输入对账表已确认"

# 2) 七列表：处置列写「待确认」→ 必须判未确认（旧实现读错列，假绿）
mk_view "$TMP/v2.json" '## 输入对账

| # | 功能模块 | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 冲突/疑点 | 处置 |
|---|---|---|---|---|---|---|
| 1 | 页签条 | 加宽一个指针 | 16→32px | ★+16px | — | 待确认 |

确认：全按默认'
run_case "C11 七列表：处置=待确认必须判未确认" "$TMP/v2.json" "$TMP/closed-none.json" "未确认不得拆票"

# 3) 七列表：暂缓缺理由 → 必须判结构不合格
mk_view "$TMP/v3.json" '## 输入对账

| # | 功能模块 | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 冲突/疑点 | 处置 |
|---|---|---|---|---|---|---|
| 1 | 页签条 | 加宽一个指针 | 16→32px | ★+16px | — | 暂缓 |

确认：全按默认'
run_case "C11 七列表：暂缓必须带理由" "$TMP/v3.json" "$TMP/closed-none.json" "暂缓缺理由"

# 4) 标题带括注（实践常见）→ 不应判 MISSING
mk_view "$TMP/v4.json" '## 输入对账（34 条）

| # | 功能模块 | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 冲突/疑点 | 处置 |
|---|---|---|---|---|---|---|
| 1 | 页签条 | 加宽一个指针 | 16→32px | ★+16px | — | 做票 |

确认：全按默认'
run_case "C11 标题带括注仍应识别" "$TMP/v4.json" "$TMP/closed-none.json" "输入对账表已确认"

# 5) 五列旧表 → 继续兼容
mk_view "$TMP/v5.json" '## 输入对账

| # | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 处置 |
|---|---|---|---|---|
| 1 | 加宽一个指针 | 16→32px | ★+16px | 做票 |

确认：全按默认'
run_case "C11 五列旧表兼容" "$TMP/v5.json" "$TMP/closed-none.json" "输入对账表已确认"

# 6) 同一功能模块出现在非相邻行 → 必须判结构不合格
mk_view "$TMP/v6.json" '## 输入对账

| # | 功能模块 | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 冲突/疑点 | 处置 |
|---|---|---|---|---|---|---|
| 1 | 页签条 | 加宽 | 16→32 | ★+16 | — | 做票 |
| 2 | 徽标 | 换图标 | 回车图标 | ★图标 | — | 做票 |
| 3 | 页签条 | 再宽 | 32→40 | ★+8 | — | 做票 |

确认：全按默认'
run_case "C11 同模块行必须相邻" "$TMP/v6.json" "$TMP/closed-none.json" "同模块行不相邻"

# ---- C12 -------------------------------------------------------------------
# 7) 已合并票 + 豁免行 → 豁免必须失效（旧实现永久 OK_EXEMPT）
mk_view "$TMP/v7.json" '## 阶段进度汇报

交付对账豁免: 本 change 处于拆票阶段，尚无代码合并。'
run_case "C12 已有合并票时豁免失效" "$TMP/v7.json" "$TMP/closed-one.json" "已有合并票"

# 8) 无合并票 + 豁免行 → 仍然允许
run_case "C12 无合并票时豁免仍然有效" "$TMP/v7.json" "$TMP/closed-none.json" "已显式豁免交付对账"

# 9) 交付对账表行间夹空行 → 必须判结构不合格
mk_view "$TMP/v9.json" '## 交付对账

| # | 功能模块 | 交付功能点（新增 / 调整 / 优化） | 状态 |
|---|---|---|---|
| 1 | 页签条 | 页签加宽 16px | 已交付 |

| 2 | 徽标 | 回车图标 | 已交付 |'
run_case "C12 表内空行必须拒绝" "$TMP/v9.json" "$TMP/closed-one.json" "空行"

# 10) 正常四列表 → 合规
mk_view "$TMP/v10.json" '## 交付对账

| # | 功能模块 | 交付功能点（新增 / 调整 / 优化） | 状态 |
|---|---|---|---|
| 1 | 页签条 | 页签加宽 16px | 已交付 |
| 2 | 徽标 | 回车图标 | 已交付 |'
run_case "C12 正常四列表合规" "$TMP/v10.json" "$TMP/closed-one.json" "交付对账表结构合规"

# 11) 残留的 G0 豁免行 + 已有合并票 + 正常表 → 有表即以表为准，不得被豁免盖掉
mk_view "$TMP/v11.json" '交付对账豁免: 拆票阶段，尚无代码合并。

## 交付对账

| # | 功能模块 | 交付功能点（新增 / 调整 / 优化） | 状态 |
|---|---|---|---|
| 1 | 页签条 | 页签加宽 16px | 已交付 |'
run_case "C12 有表时残留豁免不得盖掉表" "$TMP/v11.json" "$TMP/closed-one.json" "交付对账表结构合规"

# 12) 票数为 0（新建 change / gh 列表未覆盖）时 bash 3.2 空数组不得崩，C11/C12 仍要跑
run_case "C1 空票列表不得崩（bash 3.2 unbound）" "$TMP/v1.json" "$TMP/closed-none.json" "缺失: tasks.md 有 1.1" "unbound variable" "$TMP/list-empty.json"

printf '\n%s 通过 / %s 失败\n' "$PASS" "$FAIL"
[[ "$FAIL" -eq 0 ]]
