# 任务 — pptx-real-device-fixes

> 1 任务 = 1 票；本 change 由用户 2026-12-24 真机测试反馈直接驱动（本地流程，无 GitHub 票）。
> 验收锚点：`openspec/changes/pptx-real-device-fixes/anchors.md`（R-1..R-3）。
> 依赖：本 change 叠加在未合并的 `feat/format-fidelity-c`（分支 `fix/pptx-real-device-fixes` @ 81e4203a）之上，同一 worktree。任务 1（图片）与任务 3（结构节点）可并行；任务 2（表格去重）依赖 #3012 的 `uncoveredSlideText`（已在基线内）；任务 4（回归收口 + 方向键复现护栏）依赖前三项。
> 无数据面（见 design.md `## 数据面`）：`assetProtocol.scope` 为安全白名单而非用户数据面，不新增配置字段 / 存储。

## 1. 图片 asset URL

**数据面**: 无

- [x] 1.1 `src-tauri/tauri.conf.json` 的 `assetProtocol.scope` 增 `"$TEMP/**"`（现含 `$HOME/**` / `$APPDATA/**` / `$APPLOCALDATA/**` / `$APPCONFIG/**` / `$APPCACHE/**` / `/Volumes/**` / `/Users/Shared/**` / `/private/tmp/**`）
- [x] 1.2 前端 `PptxViewer.tsx` 的 `usePptxImageMap` 存 `convertFileSrc(resolved)` 后的 asset URL（`invoke` 返回绝对路径后转换，失败仍记 null）；`<img src>` 用转换后的 URL
- [x] 1.3 后端 `resolve_pptx_image` / `extract_pptx_entry` 不动
- [x] 1.4 AC：单测断言 `[data-testid="pptx-image"]` 的 `src` 以 `asset://` 开头（非裸绝对路径）；`resolve_pptx_image` 失败时前端不崩、其余形状照常渲染

## 2. 表格文本去重

**数据面**: 无

- [x] 2.1 前端 `PptxViewer.tsx` 的 `shapeTexts` 复用既有段落文本 helper，并入 `shape.table.rows[].cells[].paragraphs`（整形状全文 + 每段折叠文本）
- [x] 2.2 `uncoveredSlideText` 的覆盖集随之包含表格单元格段落；表格 / 形状已覆盖的文字不再渲染 `pptx-block`
- [x] 2.3 纯文本回退（`TextSlideFallback`）与缩略图行为不变；chart / diagram 文字不计入覆盖集
- [x] 2.4 AC：单测覆盖「表格页单元格文字不再渲染为 `pptx-block`」「真正未覆盖的 block 仍渲染」「纯文本回退不变」

## 3. 结构节点跳过未知元素

**数据面**: 无

- [x] 3.1 后端 `src-tauri/src/pptx_render.rs` 的 `walk_sp_tree` 在 `other` 分支前跳过 `nvGrpSpPr` / `grpSpPr`（`child.local()` 判定，不产生诊断 / 占位）
- [x] 3.2 真实未知元素仍走 `unknown-element` 诊断 + 占位，行为不变
- [x] 3.3 AC：`cargo test` 覆盖「含 `nvGrpSpPr` / `grpSpPr` 的 spTree 不产 `unknown-element`」「真实未知元素仍产诊断」；正常演示页诊断数不再恒为 2

## 4. 回归收口 + 方向键复现护栏

**数据面**: 无

- [x] 4.1 `npx tsc --noEmit`、`npx eslint src/`、`cargo test --manifest-path src-tauri/Cargo.toml` 全绿
- [x] 4.2 前端单测（图片 asset URL / 表格去重 / 结构节点诊断计数）与 Rust 单测通过
- [x] 4.3 e2e 补「多页签（md + pptx）+ 方向键」复现护栏（`e2e/tauri`，mock 桥）；若仍不能复现用户报告的「按右方向键切到另一 Markdown 页签」，记为未决项并保留护栏
- [x] 4.4 AC：`./scripts/cw-conformance.sh generate|lock|verify pptx-real-device-fixes`、`./scripts/cw-data-surface.sh new pptx-real-device-fixes`、`npm run docs:check` 全部 exit 0

## 验证记录

- `npx tsc --noEmit` 通过；`npm run build` 通过
- `npm test`：311 files / **4199 tests passed**（含 PptxViewer 55 passed：图片 asset URL、表格文本去重、既有用例）
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`：**1328 passed / 0 failed**（pptx 71 passed，含新 `structural_group_props_are_not_reported_as_unknown`）
- e2e 全文件 `e2e/tauri/format-readonly-xlsx-pptx.spec.ts`：**24 passed / 4 failed**；4 条失败均为既有基线（打开 .xlsx 路由 / 打开 .pptx 路由 / pptx normAutofit / PPTX 四态全链，base `2b6e17f5` 同样失败），非本 change 引入；本次新增/修改的「表格页不重复倾倒」「多页签方向键护栏」「未被形状覆盖标题/文本块」「结构化 pptx 幻灯片」用例全部通过
- 机检：`cw-conformance.sh verify pptx-real-device-fixes`、`cw-data-surface.sh new pptx-real-device-fixes`（六栏齐全）、`npm run docs:check` 全部 exit 0
- 真机待确认：图片 asset URL + `$TEMP/**` scope 需重开 `npm run tauri dev` 手点复核（大冢制药封面/右上 logo、安擎右上 logo）；方向键「变成另一 Markdown 文档」在 mock 多页签护栏下**未复现**（见 design D4 open-question），待用户提供最短复现步骤
