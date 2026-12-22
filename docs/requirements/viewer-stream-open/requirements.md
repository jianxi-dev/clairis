# requirements.md — viewer-stream-open

> 需求定义面见 spec issue [#3086](https://github.com/jianxi-dev/clairis/issues/3086)。四要素映射，供 OpenSpec proposal 输入；承接已归档 change `viewer-open-performance`（spec issue #3035，33MB docx 首屏 ≤12s 口径）的遗留痛点。

## What（做什么）

1. **docx 流式切片真流式（方案 B）**：Rust quick-xml 按顶层块切 `document.xml`（≈3MB/片）→ 每片独立小 zip（styles/numbering/settings/theme 全量 + 该片 rels 引用媒体）→ 前端首片 `renderAsync` 全保真渲染即**首帧 ≤1.5s**，后续片 idle 逐片挂载 + 滚动补片，完整 ≤8s；切片失败回退全量渲染。
2. **编号跨片连续**：跨片自动编号/标题编号重启错号先实验验证（合成跨片编号文档），再落地修复（CSS counter 接续或 Rust 预计算 offset）；styles 重复注入与页眉页脚跨片一致性并入实验。
3. **全格式秒开定标**：pdf 应用内首帧实测（探针环境超时不再作数）+ 大 pptx / 大 xlsx 合成实测，按「首帧全保真 ≤1.5s」口径出逐格式台账与缺口处置（达标收档 / 小缺口并入本 change / 大缺口另立 change）；markdown / 图片复核 A-8 降级即可。
4. **A-21 口径修订**：「首屏 ≤12s（parseAsync 硬底豁免 longtask）」废止 → 首帧全保真 ≤1.5s / 完整 ≤8s / 全程无 >1s longtask / 回退态。

## Why（为什么）

用户反馈「需要真正秒开」并裁决「**#1 首帧要全保真**」（原默认简化快照首帧被否），随后扩范围「**不光是 docx 要秒开，其他文件也要秒开**」。现状：33MB docx 全量 `renderAsync` 首屏 6.4–9.8s、3s 白等（`.artifacts/perf-baseline/BASELINE.md`）；docx-preview 导出 `parseAsync`/`renderDocument`（parse/render 可分离，2026-12-22 实查 node_modules）；Rust quick-xml 1.29MB XML 4.6ms → 45.7MB ≈175ms（rust-results.json）；pdf 应用内从未实测（探针 >30s 超时）。

## Scope（范围）

- **Rust**：`src-tauri/src/docx_viewer.rs` 新增 `docx_stream_manifest` / `docx_stream_slice`（lib.rs 注册）；不改既有全量路径（回退依赖它）。
- **前端**：`src/components/Content/DocxViewer.tsx`、`src/lib/docxRender.ts`（逐片容器、调度、滚动补片、逐片管线复用、回退接线）。
- **测量**：`.artifacts/perf-baseline/`（流式对比脚本 + `format-first-frame.md` 台账 + pdf/大 pptx/大 xlsx 原始 JSON）。
- **规格**：`reading` delta（MODIFIED A-21）；合并后 sync 主规格。
- **验证**：Rust 单测 + vitest + Playwright e2e（渐现/滚动补片/编号连续/回退态）+ WKWebView 真机（标注「需真机确认」）。
- **数据面**：无（`./scripts/cw-data-surface.sh new viewer-stream-open` 已跑 SKIP）。

## Non-goals（明确不做）

- 不改 pptx / xlsx / pdf / html / markdown 的实现本体（2.1 定标票只测不改）。
- 不做自研 docx 渲染器、不做 Worker 解析（DOMParser 无 DOM 环境）。
- 不改变 docx 预览安全模型（DOMPurify 白名单、零执行、图片 data URL）。
- 不新增配置项 / 数据面字段（切片大小为常量）。

## 需求输入包（L-1 五契约）

- **来源可追溯**：用户消息「按默认，#1 首帧要全保真」「不光是docx要秒开，其他文件也要秒开」（2026-12-22 会话）；实测 `.artifacts/perf-baseline/{BASELINE.md,rust-results.json,docx-results.json}`。
- **空白显式化**：`open-question: pdf 应用内首帧数字未知（探针环境限制）`——阻断 pdf 修复规格条目，2.1 定标票先出数再立修复票；`open-question: 编号跨片修复方案（候选 a/b）`——由 1.3 实验票裁决，回写 design D3 台账。
- **一手证据**：BASELINE.md 分阶段耗时、rust-results.json structureMs、node_modules docx-preview 导出实查。
- **冲突显式**：对账 #2 原默认（简化快照首帧）与 #1 用户裁决（全保真）冲突，以裁决为准废弃快照；对账 #6 由「只做 docx」扩为全格式，原「不做」处置作废。
- **验收锚点**：`openspec/changes/viewer-stream-open/anchors.md`（R-1..R-4 → A-21 MODIFIED；conformance.json 已 generate + lock）。
