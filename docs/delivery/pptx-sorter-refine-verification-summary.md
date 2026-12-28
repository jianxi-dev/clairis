---
title: PPTX 幻灯片浏览复测汇验记录
type: delivery
status: accepted
last_updated: 2026-12-28
source_of_truth: supporting
---

# PPTX 幻灯片浏览复测汇验记录（pptx-sorter-refine 2.1 / #3345）

> 汇验基线：`origin/main` `c72b1b9e`（1.1–1.4 全部合并后）。headless 证据为防退化守卫；WKWebView 真机项见同目录 `pptx-sorter-refine-real-device-checklist.md`，全部标注「需真机确认」。
> change：`pptx-sorter-refine`；spec issue #3340；合并 PR：#3349（1.1 缩放独立记忆）/ #3350（1.2 Esc+文案互换）/ #3353（1.4 单边框+单击替换）/ #3354（1.3 分组字号+整组选择）。

## 汇验门禁（实测，2026-12-28）

| 门禁 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 0 错误 |
| `npx eslint src/` | 0 错误（115 既有 warnings） |
| `node scripts/check-tokens.mjs` | 通过 |
| `node scripts/check-px.mjs` | 通过（1020 处，基线 1021） |
| `bash scripts/css-manifest-check.sh` | 通过（141 declared / 283 defined） |
| `npx vitest run`（全量） | **324 files / 4377 passed / 0 failed** |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib` | **1435 passed / 0 failed** |
| `npm run build` | 通过（14.93s） |
| PPTX e2e（`PW_DEV_PORT=1442`、`--workers=1`、6 个 spec：pptx-pages-view / pptx-zoom / round3 / round4 / device-fixes / arrow-image-tab） | **38 passed / 0 failed（1.2m）**；`pptx-pages-view.spec.ts` 20 条含本 change 新增 7 条 |
| `openspec validate --strict pptx-sorter-refine` | 通过 |
| `./scripts/cw-conformance.sh verify pptx-sorter-refine` | 通过 |
| `./scripts/cw-data-surface.sh new pptx-sorter-refine` | 六栏齐全（无新增可配置字段） |
| `./scripts/cw-tickets-check.sh --change pptx-sorter-refine --live` | 通过（C1/C11/C12） |

## 1.1–1.4 交付汇总

- **1.1 浏览态缩放（备选 A 独立记忆）**（PR #3349）：工具条 +/- 与 ⌘+/⌘-/⌘0、Ctrl+滚轮/捏合在浏览态作用于页网格（列宽基准 11.25rem × zoom，页码字号不缩放，自动换行保留）；浏览态与阅读态各自会话级记忆互不覆写；⌘0 复位当前视图 100%。
- **1.2 Esc 退出 + 文案互换**（PR #3350）：浏览态 Esc 回阅读视图且选中保留；开关文案普通态「幻灯片浏览」/浏览态「阅读视图」；演示全屏 Esc 优先。
- **1.4 单边框 + 单击替换**（PR #3353）：当前页去 accent 边框（soft 底色 + 页码高亮标记），选中页仅一条 outline 强调色边框，缩略图栏同规则；单击替换与空白清除无残留（根因：双边框现象本身，见 #3343 根因结论）。
- **1.3 分组标题字号 + 整组选择**（PR #3354）：分组标题 12px → 11px（台账行 `ledger:pptx 幻灯片浏览分组标题字号与整组选择`）；点击分组标题该组全部页并入选中集（不清空其他已选、重复点击不取消、忽略修饰键、anchor 落组首索引）；无分区平铺无此交互。

## QG-5 独立探针与多态证据

各票探针原始输出已贴对应票评论：

| 票 | PR | 探针要点 | state-coverage |
| --- | --- | --- | --- |
| #3341（1.1） | #3349 | zoom-base 180px → zoom-121 217.8px（页码 12.24px 不变）→ zoom-reset 180 → reading-isolated 960 → zoom-memory 1.21 | `.artifacts/3341/` 4 态 passed |
| #3342（1.2） | #3350 | label-reading-view {label:"阅读视图"} / esc-exit-keeps-selection {selectedCount:"已选 2 页"} / presentation-esc-priority | `.artifacts/3342/` 4 态 passed |
| #3343（1.4） | #3353 | single-border-sorter/thumbnail {outlineColor:accent, borderColor:rgba(0,0,0,0)} / blank-clear-no-residue | `.artifacts/3343/` 4 态 passed |
| #3344（1.3） | #3354 | group-select-union {fontSize:"11px", selected:[0,1,2,4], count:"已选 4 页"} | `.artifacts/3344/` 4 态 passed |
| 2.1 汇总（#3345） | 本票 | 四代表态 | `.artifacts/3345/state-coverage.json` 4 态 passed（zoom-125 / label-reading-view / single-border-sorter / group-select-union） |

## 未交付 / 后续

- 对账 6 条全部已交付；无未交付项。发送到 AI 窗口仍为上轮 change（#3302）的后续考虑项，不在本轮范围。

## 真机待确认

- 全部真机项见 `pptx-sorter-refine-real-device-checklist.md`（及 `.artifacts/pptx-sorter-refine/real-device-checklist.md`），所有条目均标注「需真机确认」。

## 汇验结论

- 4 张已交付票全部通过验收锚点 **A-1.1 / A-1.2 / A-2.1 / A-3.1 / A-3.2 / A-4.1 / A-4.2**。
- **A-5.1 满足**：e2e 全绿且新增用例 7 条（≥6）；QG-5 独立探针通过（每票 4 态 + 2.1 汇总 4 态）；真机清单 `.artifacts/pptx-sorter-refine/real-device-checklist.md` 存在、非空且含「需真机确认」。
- 票数 5 < 6，未强制 QG-6 集成 checkpoint，以本全量汇验 + 摘要代之。
