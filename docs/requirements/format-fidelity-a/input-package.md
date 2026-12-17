# 需求输入包 — format-fidelity-a

## 来源可追溯

- 定稿设计文档：`docs/design/explorations/format-viewers-and-document-agent-strategy.md`（最终方案 v3 + GenOffice 修订 §16，Codex 三轮终审通过）。本 change 对应 §8.1 第一波第 2 项；依据 §3（五格式方案表）、§3.1（XLSX 首版样式矩阵）、§9（spike 清单 1/2）、§16.2（GenOffice 修订：XLSX 有界流式 / DOCX 块锚点）。
- 规格票：GitHub issue #2787（需求定义面与对账锚点）。
- 输入对账：#2787 的 `## 输入对账` 评论（八条，逐条有处置）。
- 前序 change：`viewer-document-foundations`（2026-12-17 归档）落了 `document_service.rs` 受控读取通路、`.viewer-scope` 样式隔离、`.viewer-scope table` 横向滚动、依赖审计规（#2771 的 `docs/delivery/format-viewers-dependency-audit.md`）；更早的 `format-readonly-{docx,xlsx-pptx,diagrams}` 落了最小只读渲染。
- 基线：`feat/fidelity-a-planning`（= main `4d72a647`）。

## 空白显式化

- 无遗留 `open-question`：DOCX citation spike 失败降级路径（§9-1 已定）、XLSX 虚拟网格实现方式（§16.2 虚拟滚动优先）、DRAWIO 本地打包（§3 离线判定门）均由对账表 #1–#7 给出处置。
- **明确不做**：PPTX / EXCALIDRAW（`format-fidelity-b`）；编辑 / 存回；公式引擎重算；透视表 / 条件格式全量 / 数据验证 / 切片器 / 图表 / 图片外链 / 跨簿引用 / 打印分页；高保真转换包（LibreOffice headless）；数据源管理 / 索引 / 搜索。
- **不阻断的空白**：真实业务样本夹具（先合成夹具，真实样本后补——对账 #8）；DOCX citation spike 的结果（先行验证，未过即降级——降级路径已定，不阻断拆票）。

## 一手证据

现状缺口（在本 worktree `feat/fidelity-a-planning` = main `4d72a647` 实测）：

- **DOCX**：`src-tauri/src/docx_viewer.rs` 解析受控节点（Paragraph/Heading/Table/List，`heading_level()` :252），**无样式表**（不读 `word/styles.xml`）、**无编号恢复**（`w:numPr` 只判列表）、**无合并单元格**（Table 无 colspan/rowspan）、**无图片 / 页眉页脚**；`DocxViewer.tsx` 渲染 `.viewer-scope docx-readonly`（#2767 已隔离）。
- **XLSX**：`src-tauri/src/xlsx_viewer.rs` 解析 workbook / sharedStrings / worksheets，`XlsxCellKind: Text|Number|Bool|Empty`（:255-264），**无 styles.xml**、**无列宽 / 行高**（XlsxCell 无尺寸字段）、**无合并**、**无冻结 / 隐藏**；`XlsxViewer.tsx` 渲染 `.table-wrap > table`（#2767 已落横向滚动 + `.xlsx-cell { min-width: 6em }`，但列宽仍非原文件值）。
- **DRAWIO**：`src-tauri/src/drawio_viewer.rs` 解析 `mxCell` 为 `DrawioNode/Edge`（仅 id/label/x/y/w/h），**无 style 解析**（style 串仅用于判 vertex）、**无压缩 diagram 解码**、**无多页**；`DrawioViewer.tsx` 自研 SVG（rect/line/text），官方 shape / 拐点正交边缺失。
- **依赖**：`package.json` / `package-lock.json` 无 docx-preview；`drawio viewer.min.js` 未引入（#2771 审计确认「无远程资源、无第三方渲染库」）。
- **基座可复用**：`document_service.rs`（#2764：canonical/realpath/TOCTOU）、`.viewer-scope`（#2767）、`e2e/fixtures/viewers/` 夹具目录（#2770）、`docs/delivery/format-viewers-dependency-audit.md` 审计规（#2771）。
- **spike 现状**：docx-preview 未引入，citation DOM 对齐 spike **未跑**——本 change 先跑 spike 再拆实现票（对账 #3 处置）。

## 冲突显式

1. **DOCX「图片可读」与「零执行 / 无远程资源」口径**：§3 验收「图片可读」、§二「不加载 word/media/*」。裁决：**本地嵌入图**（word/media 内的图，经受控通路以 data URI / 本地协议展示）计入「图片可读」；远程图片资源（http 外链）禁——两者不矛盾，票面按此口径验收。
2. **XLSX「虚拟网格」与「虚拟滚动」措辞**：§3 写「虚拟网格」、§16.2 写「分块流式 + 有界稀疏视口」。裁决：**虚拟滚动（视口渲染）优先**，分块流式（Rust 侧按需出块）为保真网格的性能手段，二者同票落地。
3. **DRAWIO viewer.min.js 与自研 SVG 的关系**：§3 为「本地打包官方 viewer 在 sandbox iframe 渲染」。裁决：**替换**自研 SVG（官方 viewer 为唯一 drawio 渲染路径），自研 SVG 保留在 git 历史可回退。
4. **spike 未过即降级的验收口径**：§9-1 明确「验收按降级路径判定」。裁决：拆票时 spike 先行（独立小票），spike 通过才拆 DOCX citation 锚点票；spike 失败则 DOCX 降级票替代（仅读取 / 选中提取），**不阻塞 XLSX / DRAWIO 票**。

## 验收锚点

见 `openspec/changes/format-fidelity-a/anchors.md`：`A-1.x`…（`exact` / `state-machine`）。来源为本输入包 `file:line`、`#2787` 规格条目、定稿方案 §3 / §3.1 / §9、GenOffice §16.2 与本次实测。锚点门与一致性制品在 G0 阶段二 / G0-POST 由 `./scripts/cw-conformance.sh generate|lock|verify` 机检；DRAWIO 官方渲染与 XLSX 样式的感知级判定按 `perceptual` 锚点建 `baseline/`（三格式共用验证基线，G0 程序化生成）。
