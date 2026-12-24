# requirements.md — pptx-real-device-fixes

> 本 change 由用户 2026-12-24 真机测试反馈直接驱动（本地流程，无 GitHub spec issue / 票）。输入对账见文末「输入对账（3 条）」。本 change 叠加在未合并的 `feat/format-fidelity-c`（分支 `fix/pptx-real-device-fixes`，基线 81e4203a）之上，同一 worktree。

## What（做什么）

1. **内嵌图片在桌面端可见**：前端 `PptxViewer.tsx` 的 `usePptxImageMap` 把 `resolve_pptx_image` 返回的临时缓存**绝对路径**直接塞进 `<img src>`，WebView 把 `/var/folders/...` 当相对 URL 解析 → 404 → 破图（用户看到「? 图标」）。修复两处：`src-tauri/tauri.conf.json` 的 `assetProtocol.scope` 增 `"$TEMP/**"`；前端经 `convertFileSrc(resolved)` 转成 asset URL 后再交给 `<img src>`。后端提取逻辑本身正常（探针实测大冢 slide1 有 image shapes，`image_entry=ppt/media/image15.png` / `image16.png`），**后端零改动**。
2. **结构化页表格文本不重复倾倒**：上一轮 #3012 的 `uncoveredSlideText` / `shapeTexts` 只读 `shape.paragraphs`，未计入 `shape.table.rows[].cells[].paragraphs`，表格页（如安擎 slide3）把表格单元格文字当成「未被覆盖的 blocks」在画布下方重复倾倒。修复：`shapeTexts` 复用既有段落文本 helper 并入表格单元格段落，表格 / 形状已覆盖的文字不再渲染为 `pptx-block`；真正未被覆盖的 blocks 与纯文本回退行为不变。
3. **结构节点不产生「未知元素 · 暂不支持」占位条**：`walk_sp_tree` 遍历 `spTree` 子节点时，把结构元素 `p:nvGrpSpPr` / `p:grpSpPr` 归入 unknown 分支，每页固定产出 2 条 `unknown-element` 诊断 / 占位（探针实测 60 份样本中真实未识别元素为空，该 2 条是唯一来源）。修复：`walk_sp_tree` 跳过 `nvGrpSpPr` / `grpSpPr`（不产生诊断 / 占位）；真实未知元素的诊断与占位保留。

## Why（为什么）

用户 2026-12-24 真机测试反馈（`npm run tauri dev` 实机）三项可视缺陷：

- **图片破图**：大冢制药封面 / 右上 logo、安擎右上 logo 均显示为破图「?」。根因是 asset protocol 通路未接通：`resolve_pptx_image` 返回的是 `temp_dir/biaoyue-pptx-media/<hash>.<ext>` 形式的绝对路径（`src-tauri/src/pptx_viewer.rs:1262`），而 `tauri.conf.json` 的 `assetProtocol.scope` 未含 `$TEMP/**`，且前端未调 `convertFileSrc`。该问题自 #3054（模型 JSON 瘦身、图片改按需加载，commit `cade5e61`）引入 imageEntry 直连路径起就存在。
- **表格页「变成文字」**：表格页在画布下方重复倾倒单元格文字，视觉上「表格变成了文字」。#3012 的覆盖集只读形状段落，表格单元格段落不在覆盖集内。
- **占位条噪音**：每页固定出现 2 条「未知元素 · 暂不支持」诊断 / 占位，但 60 份真实样本中并无真实未识别元素，属结构节点误报。

## Scope（范围）

- **前端**：`src/components/Content/PptxViewer.tsx`（`usePptxImageMap` 存 asset URL；`shapeTexts` 并入表格单元格段落）。
- **配置**：`src-tauri/tauri.conf.json`（`assetProtocol.scope` 增 `"$TEMP/**"`）。
- **后端**：`src-tauri/src/pptx_render.rs`（`walk_sp_tree` 跳过 `nvGrpSpPr` / `grpSpPr`）。
- **测试**：`src/__tests__/**`（图片 asset URL、表格去重、结构节点诊断计数）、`cargo test`（`walk_sp_tree` 诊断）、`e2e/tauri`（多页签 + 方向键复现护栏）。
- **制品**：`openspec/changes/pptx-real-device-fixes/**`、`docs/requirements/pptx-real-device-fixes/requirements.md`。
- **规格**：`reading` delta（ADDED 三条 requirement）；合并后 sync 主规格。
- **数据面**：无新增配置字段 / 存储；`assetProtocol.scope` 是安全白名单而非用户数据面（见 design `## 数据面`）。

## Non-goals（明确不做）

- 不改后端图片提取逻辑（`resolve_pptx_image` / `extract_pptx_entry` 行为不变，仅前端消费方式与 scope 变）。
- 不改 #3012 已确定的覆盖判定语义（折叠空白后相等），只把表格单元格段落并入覆盖集。
- 不移除真实未知元素的诊断 / 占位（只跳过 `nvGrpSpPr` / `grpSpPr` 两个结构节点）。
- **不声称已修复方向键翻页异常**：该条尚未复现，记为未决项（见下）。
- 不改 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）。

## 需求输入包（五要点）

- **来源**：用户 2026-12-24 真机测试反馈（`npm run tauri dev`，样本含大冢制药、安擎）；Atlas 已核查的方向键路径清单；`openspec/changes/pptx-element-coverage/sample-ledger.md`（2026-12-23 实扫 60 份 / 59 可读）。
- **空白显式**：`open-question: 方向键翻页异常尚未复现`——Atlas 已核查 PptxViewer 非演示 handler、PresentationOverlay capture handler、App 全局 keybindings、TabBar，均无把 `ArrowRight` 映射到切换页签 / 文档的逻辑；mock e2e 的单页签键盘翻页通过。需用户提供最短复现步骤（哪个文件、按前焦点在哪、结果停在哪个页签）后再另开修复。
- **一手证据**：`src-tauri/src/pptx_viewer.rs:1262` `let cache_dir = std::env::temp_dir().join("biaoyue-pptx-media");`；`src-tauri/tauri.conf.json:59-70` `assetProtocol.scope` 现含 `$HOME/**`、`$APPDATA/**`、`$APPLOCALDATA/**`、`$APPCONFIG/**`、`$APPCACHE/**`、`/Volumes/**`、`/Users/Shared/**`、`/private/tmp/**`，**无 `$TEMP/**`**；`src/components/Content/PptxViewer.tsx:1765` `invoke<string>("resolve_pptx_image", ...)` → `:1838` `imageSrcMap?.get(shape.imageEntry)` → `:1281` `const src = shape.image ?? imageSrc ?? null` 直入 `<img src>`；`src/components/Content/PptxViewer.tsx:1655` `shapeTexts` 只读 `shape.paragraphs`；`src-tauri/src/pptx_render.rs:2626-2645` unknown 分支对 `nvGrpSpPr` / `grpSpPr` 产出 `unknown-element`。
- **冲突**：无。三条修复与既有设计（#3012 覆盖判定、L2 零执行边界、asset protocol 通路）一致；`$TEMP/**` 白名单放宽的安全说明见 design D1。
- **验收锚点**：`openspec/changes/pptx-real-device-fixes/anchors.md`（R-1..R-3）；`conformance.json` / `conformance.lock` 由 `./scripts/cw-conformance.sh generate|lock|verify` 生成。

## 输入对账（3 条）

| # | 功能模块 | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 冲突/疑点 | 处置 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 图片不显示（破图 ?） | 「大冢制药封面/右上 logo、安擎右上 logo 均破图」 | `resolve_pptx_image` 返回的临时缓存绝对路径经 `convertFileSrc` 转 asset URL 后再渲染；`assetProtocol.scope` 增 `$TEMP/**`；后端提取不变 | ★`convertFileSrc` + `$TEMP/**`（另一解：改用 `buildAssetUrl` 保留目录结构） | 无（`buildAssetUrl` 用于 HTML 内相对引用，图片单文件用 `convertFileSrc` 即可） | 做票 |
| 2 | 表格页「变成文字」 | 「表格页把所有表格单元格文字当未覆盖 blocks 在画布下方重复倾倒」 | `shapeTexts` 复用段落 helper 并入 `table.rows[].cells[].paragraphs`，表格 / 形状已覆盖的文字不再渲染 `pptx-block` | ★并入表格单元格段落（另一解：整表文本拼一条） | chart / diagram 文字本就不从 slide blocks 来，不计入 | 做票 |
| 3 | 「未知元素 · 暂不支持」占位条 | 「每页固定 2 条，探针实测真实未识别元素为空」 | `walk_sp_tree` 跳过 `p:nvGrpSpPr` / `p:grpSpPr`，不产生诊断 / 占位；真实未知元素诊断保留 | ★跳过两个结构节点（另一解：只跳过 `nvGrpSpPr`） | 无 | 做票 |

确认：用户 2026-12-24 真机测试反馈（大冢制药 / 安擎样本，`npm run tauri dev`）。

## 未决项（open-question）

**方向键翻页异常**：用户报告「演示 / 非演示按右方向键，PPT 变成另一个 Markdown 文档，无法翻页」，附截图显示另一个 Markdown 页签（Seeyon Workload Estimator）被激活。Atlas 已核查以下路径，均无 `ArrowRight` → 切换页签 / 文档的映射：

- `PptxViewer.tsx:2461` 非演示 handler：`ArrowRight` / `PageDown` → `goToSlide(activeIndex + 1)`，且前置守卫 `e.defaultPrevented` + 修饰键 + 可编辑元素 + 「活动页签不是本文件」；
- `Presentation.tsx:85` 演示 capture handler：`ArrowRight` → `goNext()`（仅演示态）；
- `src/lib/keybindings/resolver.ts:243` 只做 `ArrowRight` → `→` 的显示名映射，无页签切换；
- `TabBar` 无 `ArrowRight` 相关逻辑；
- mock e2e 单页签键盘翻页通过。

结论：**尚未复现**，本 change 不声称修复该条根因。前端补「多页签（md + pptx）+ 方向键」e2e 复现护栏；若仍不能复现，需用户提供最短复现步骤（哪个文件、按前焦点、结果页签）后再另开修复。
