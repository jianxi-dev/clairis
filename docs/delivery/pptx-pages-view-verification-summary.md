---
title: PPTX 查看器页面浏览体验增强汇验记录
type: delivery
status: accepted
last_updated: 2026-12-28
source_of_truth: supporting
---

# PPTX 查看器页面浏览体验增强汇验记录（pptx-pages-view 2.1 / #3308）

> 汇验基线：`origin/main` `a15849a1`（1.1–1.4 全部合并后）。headless 证据为防退化守卫；WKWebView 真机项见同目录 `pptx-pages-view-real-device-checklist.md`，全部标注「需真机确认」。
> change：`pptx-pages-view`；spec issue #3302；合并 PR：#3329（1.1）/ #3333（1.2）/ #3336（1.3）/ #3337（1.4）。

## 汇验门禁（实测，2026-12-28）

| 门禁 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 0 错误 |
| `npx eslint src/` | 0 错误（115 既有 warnings，其中 4 条可自动修复） |
| `node scripts/check-px.mjs` | 通过（1020 处，基线 1021） |
| `bash scripts/css-manifest-check.sh` | 通过（141 declared / 283 defined） |
| `npx vitest run`（全量，`npm test`） | **324 files / 4370 passed / 0 failed** |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib` | **1435 passed / 0 failed** |
| `npm run build` | 通过（42.38s） |
| `openspec validate --strict pptx-pages-view` | valid |
| `./scripts/cw-conformance.sh verify pptx-pages-view` | 通过 |
| `./scripts/cw-data-surface.sh new pptx-pages-view` | 六栏齐全（无数据面配置字段） |
| `./scripts/cw-tickets-check.sh --change pptx-pages-view --live` | C1 / C11 / C12 全过 |

## e2e 覆盖

PPTX / 查看器 e2e（`PW_DEV_PORT=1440`、`--workers=1`，6 个 spec）：**31 passed / 0 failed（53.0s）**。

- `pptx-pages-view.spec.ts` 13 条
- `pptx-zoom.spec.ts` 4 条
- `pptx-round3.spec.ts` / `pptx-round4.spec.ts` / `pptx-device-fixes.spec.ts` / `pptx-arrow-image-tab.spec.ts` 其余 14 条

其中 `pptx-pages-view.spec.ts` 含 1.1–1.4 全部新增 8 条 e2e 场景：

- **1.1**：宽窗格只读作用域全幅 + 画布 960px 基准且水平居中；窄窗格画布缩到可用宽无横向滚动、恢复宽窗格回到 960px；⌘+ 放大到 121% 画布 960×1.21 且横向滚动、⌘0 回到 960px；切页 / 卸载无残留监听。
- **1.2**：幻灯片浏览页网格与分区（有分区按 `p14:sectionLst` 分组）；无分区平铺（分组标题数 = 0）；多选四态与选中边框（单击 / Ctrl / Shift / 空白拖拽圈选 + accent 边框）；双击页回到阅读视图并定位到该页。
- **1.3**：缩略图多选与共享选中集（Ctrl / Shift 不切页不滚动、切到幻灯片浏览仍同集）；缩略图栏拖拽圈选 + 空白点击清除。
- **1.4**：选中第 2、4 页复制（⌘C 与按钮），多页按页序含全部内容；未选中不劫持 ⌘C + 无文本提示（role=alert）。

> 已知基线：`e2e/tauri/format-readonly-xlsx-pptx.spec.ts` 全量有 4 条预存在失败（第 67 / 108 / 1154 / 1289 行；已用临时 worktree 在 `origin/main` `98d9a146` 复现，与本次 change 无关）。

## QG-5 证据

每票 4 态 state-coverage 全 passed；2.1 汇总 4 态（截图由 `.artifacts/3304..3307` 复制）。

| 票 | 状态（state-coverage） | 证据路径 | 探针标记 |
| --- | --- | --- | --- |
| 1.1（#3304） | wide-960 / narrow-fit / zoom-121 / reset-100 | `.artifacts/3304/state-coverage.json` | `PROBE_3304` |
| 1.2（#3305） | sorter-sections / sorter-flat / sorter-multiselect / sorter-return-reading | `.artifacts/3305/state-coverage.json` | `PROBE_3305` |
| 1.3（#3306） | thumbs-single / thumbs-shared-sorter / thumbs-multiselect / thumbs-marquee | `.artifacts/3306/state-coverage.json` | `PROBE_3306` |
| 1.4（#3307） | copy-selected / copy-copied / copy-sorter-button / copy-empty-alert | `.artifacts/3307/state-coverage.json` | `PROBE_3307` |
| 2.1 汇总（#3308） | wide-960 / sorter-sections / thumbs-multiselect / copy-copied | `.artifacts/3308/state-coverage.json` | — |

## 1.1–1.4 交付汇总

- **1.1 页面宽度自适应**（PR #3329）：PPTX 只读作用域去 1200px 居中列宽上限、全幅铺满窗格；幻灯片 100% 基准显示宽 960px 且水平居中；窗格变窄（<960px）自动等比缩到可用宽、无横向滚动，恢复宽窗格回到 960px；⌘+ / ⌘- / ⌘0 与 Ctrl+滚轮 / 捏合缩放均以 100% = 960px 为基准。视觉锚点 `ledger:pptx 页面基准宽与全幅`。
- **1.2 幻灯片浏览视图 + 分区 + 多选 + 边框**（PR #3333）：工具条「幻灯片浏览」打开页网格（页码 + 缩略图，有 `p14:sectionLst` 时按分区标题分组、无分区平铺）；单击 / Ctrl / Shift / 空白拖拽圈选四态多选，选中页以 accent 边框线标示；双击页回到阅读视图并平滑滚动定位到该页；退出无残留。视觉锚点 `ledger:pptx 幻灯片浏览与多选选中态`。
- **1.3 缩略图多选**（PR #3336）：左侧缩略图栏支持单击单选切页、Ctrl / ⌘ 跳选、Shift 连选、空白拖拽圈选；与幻灯片浏览共享同一选中集；多选不切页不滚动；选中边框与当前页 `is-active` 标记可叠加。视觉锚点 `ledger:pptx 幻灯片浏览与多选选中态`。
- **1.4 复制选中页全部内容**（PR #3337）：⌘C / 复制按钮把所选页全部可读文本（标题 / 正文 / 形状 / 表格 / 图表）写入系统剪贴板，多页按页序以「第 N 页」分隔；未选中时 ⌘C 不劫持原生复制；纯图片无文本页给出可读提示且不写剪贴板；复制成功显示「已复制」约 1.5s 后复位。

## 未交付 / 后续

- **#5 发送到 AI 窗口**：未交付。用户明确「后续考虑」，本期仅预留选中模型与文本序列化扩展点（`pptxPageText` 纯函数复用），不实现发送链路。

## 已知基线 / 回归

- **无本次 change 引入的功能回归**：1.1–1.4 实现均通过全量 tsc / eslint / vitest / cargo / build / e2e 回归。
- `e2e/tauri/format-readonly-xlsx-pptx.spec.ts` 4 条失败为预存在基线（`98d9a146` 可复现），与本 change 无关；本 change 修改的缩放断言用例通过。
- 数据面：无新增配置字段 / 数据文件（`design.md ## 数据面` 六栏表已说明，选中集为组件内存态）。

## 真机待确认

见 `pptx-pages-view-real-device-checklist.md`（同内容副本 `.artifacts/pptx-pages-view/real-device-checklist.md`）。headless 无法覆盖 WKWebView 的滚动锚定、`calc(min())` 实机布局、mac 键盘 Ctrl/⌘ 与触控板捏合、系统剪贴板真实写入、演示全屏工具条等，全部条目标注「需真机确认」。

## 汇验结论

- 4 张已交付票（1.1–1.4）全部通过验收锚点 **A-1.1 / A-1.2 / A-2.1 / A-2.2 / A-2.3 / A-3.1 / A-4.1 / A-4.2**。
- **A-5.1 满足**：e2e 全绿且新增用例 8 条（≥6）；QG-5 独立探针通过（每票 4 态 + 2.1 汇总 4 态）；真机清单 `.artifacts/pptx-pages-view/real-device-checklist.md` 存在、非空且含「需真机确认」。
- 票数 5 < 6，未强制 QG-6 集成 checkpoint，以本全量汇验 + 摘要代之。
