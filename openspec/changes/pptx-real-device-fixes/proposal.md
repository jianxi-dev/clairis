# Why

用户 2026-12-24 真机测试（`npm run tauri dev`，样本含大冢制药、安擎）反馈三项可视缺陷：

- **图片破图**：大冢制药封面 / 右上 logo、安擎右上 logo 均显示为破图「? 图标」。根因是 asset protocol 通路未接通——`PptxViewer.tsx` 的 `usePptxImageMap` 把 `resolve_pptx_image` 返回的临时缓存绝对路径（`temp_dir/biaoyue-pptx-media/<hash>.<ext>`）直接塞进 `<img src>`，WebView 把 `/var/folders/...` 当相对 URL → 404；且 `tauri.conf.json` 的 `assetProtocol.scope` 未含 `$TEMP/**`。后端提取本身正常（探针实测大冢 slide1 有 image shapes，`image_entry=ppt/media/image15.png` / `image16.png`）。
- **表格页「变成文字」**：#3012 的 `uncoveredSlideText` / `shapeTexts` 只读 `shape.paragraphs`，未计入 `shape.table.rows[].cells[].paragraphs`，表格页（如安擎 slide3）把单元格文字当未覆盖 blocks 在画布下方重复倾倒。
- **占位条噪音**：`walk_sp_tree` 把结构元素 `p:nvGrpSpPr` / `p:grpSpPr` 归入 unknown 分支，每页固定 2 条 `unknown-element` 诊断 / 占位；探针实测 60 份样本中真实未识别元素为空，该 2 条是唯一来源。

# What Changes

- **D1 图片 asset URL**：`src-tauri/tauri.conf.json` 的 `assetProtocol.scope` 增 `"$TEMP/**"`；前端 `usePptxImageMap` 存 `convertFileSrc(resolved)` 后的 asset URL（`asset://` 前缀），`<img src>` 用转换后的 URL。后端提取逻辑零改动（`resolve_pptx_image` / `extract_pptx_entry` 行为不变）。
- **D2 表格文本覆盖集**：`shapeTexts` 复用既有段落文本 helper，并入 `shape.table.rows[].cells[].paragraphs`；表格 / 形状已覆盖的文字不再渲染为 `pptx-block`；真正未被覆盖的 blocks 仍渲染；纯文本回退与缩略图不变。chart / diagram 文字本就不从 slide blocks 来，不计入覆盖集。
- **D3 结构节点跳过**：`walk_sp_tree` 跳过 `p:nvGrpSpPr` / `p:grpSpPr`（不产生诊断 / 占位）；真实未知元素的诊断与占位保留。任意正常演示页诊断数不再固定 +2。
- **D4 方向键未决**：用户报告的「按右方向键 PPT 变成另一个 Markdown 文档」尚未复现。Atlas 已核查 PptxViewer 非演示 handler、PresentationOverlay capture handler、App 全局 keybindings、TabBar，均无 `ArrowRight` → 切换页签 / 文档的映射；mock e2e 单页签键盘翻页通过。本 change 以 `open-question` 记录，前端补「多页签（md + pptx）+ 方向键」e2e 复现护栏；**不声称已修复此条根因**，需用户提供最短复现步骤后再另开修复。

# Capabilities

## Modified Capabilities

- `reading`：ADDED「pptx 内嵌图片在桌面端可见」「pptx 结构化页表格文本不重复倾倒」「pptx 结构节点不产生未知元素占位」三条 requirement（见 `specs/reading/spec.md`）。

# Impact

- 前端：`src/components/Content/PptxViewer.tsx`（`usePptxImageMap` 存 asset URL；`shapeTexts` 并入表格单元格段落）。
- 配置：`src-tauri/tauri.conf.json`（`assetProtocol.scope` 增 `"$TEMP/**"`）。
- 后端：`src-tauri/src/pptx_render.rs`（`walk_sp_tree` 跳过 `nvGrpSpPr` / `grpSpPr`）。
- 制品：`openspec/changes/pptx-real-device-fixes/**`、`docs/requirements/pptx-real-device-fixes/requirements.md`。
- 测试：`src/__tests__/**`（图片 asset URL / 表格去重 / 结构节点诊断计数）、`cargo test`（`walk_sp_tree` 诊断）、`e2e/tauri`（多页签 + 方向键复现护栏）。
- 不影响：后端图片提取逻辑（`resolve_pptx_image` / `extract_pptx_entry`）；#3012 覆盖判定语义（折叠空白后相等）；真实未知元素诊断；pptx 之外的格式查看器；`openspec/specs/` 主规格（只写 delta）。
- 数据面：无新增可配置面；`assetProtocol.scope` 为安全白名单而非用户数据面（见 design `## 数据面`）。
- 依赖：本 change 叠加在未合并的 `feat/format-fidelity-c`（分支 `fix/pptx-real-device-fixes` @ 81e4203a）之上，同一 worktree。
