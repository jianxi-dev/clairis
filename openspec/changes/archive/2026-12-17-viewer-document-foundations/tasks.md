> 垂直切片（QG-7）：每票做完用户能看到点东西。每行 `｜` 后为票面元数据（数据面 / 粒度 / 视觉锚点 / 接线归属），供 to-tickets 继承（C8/C10 机检）。
> 1 task = 1 ticket。数据面票面字段按 `openspec/config.yaml` tasks 规则声明本票负责的落点。

## 1. 左栏与标题栏（shell）

- [x] 1.1 阅读空间左栏收敛为显示/隐藏两态：删除 12px `rail-edge` 边缘条与鼠标滑入唤出/hover 计时；`railState` 由 `collapsed|hover|pinned` 收敛为 `collapsed|pinned`；默认宽度 240→280 且可拖拽持久化；`⌘\` 切换显示/隐藏；旧值 `hover` 读时归一为 `collapsed`。｜数据面: 消费｜粒度: 用户可见交付物｜视觉锚点: design-system:§布局; design-system:§图标｜接线归属: 无新增导出（改 `stores/index.ts` `railState` + `ReadingRail.tsx` + `shortcuts.ts`）
- [x] 1.2 标题栏左右栏切换图标：红绿灯右侧避让区内落全局 `panelLeft` 图标（点击/`⌘\` 切左栏，展开高亮），窗格最右侧落全局唯一 `panelRight` 图标（点击/`⌘⇧A` 切右侧 Agent 边栏）；图标走 icons 数据面注册；全场景可见、不压红绿灯/页签。｜数据面: 消费｜粒度: 用户可见交付物｜视觉锚点: design-system:§图标｜接线归属: 无新增导出（改 `PaneTreeView.tsx` 控件位 + `App.tsx` 命令处理）｜Blocked by: 1.1

## 2. 文档服务与存储（安全底座）

- [x] 2.1 临时 `DocumentHandle` 只读边界：用户经界面打开文件时宿主签发句柄（canonical 路径 + 文件身份 + 内容 sha256 revision），只读、只对当前文档；新增受控读取命令族（句柄形态），打开流程接入该服务；realpath 归一 + 拒绝符号链接逃逸/越界 + 打开后按文件身份复核（反 TOCTOU）；破坏性测试断言越权读被拒。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: —｜接线归属: 打开流程（`stores/index.ts` 打开文件路径）接入 `document_service`，由本票负责接线｜无 UI 锚点（no-visible）
- [x] 2.2 存储分层与清数据作用域：派生索引与用户状态（建议/证据/数据源配置）分目录分文件；「清数据」入口区分三作用域（派生索引 / 用户状态 / 数据源配置）并分别确认；清派生索引 SHALL NOT 删用户状态。｜数据面: 消费｜粒度: 用户可见交付物｜视觉锚点: design-system:§设置｜接线归属: 无新增导出（设置入口 + 命令）
- [x] 2.3 `SourceRef` 结构契约：Rust 结构（camelCase 序列化）与前端 TS 接口字段逐一对齐（`sourceId/docKey/kind/title/locator{sheet,range,headingPath,slide,shapeId,unitId}/quote/revision/capturedAt`）；`docKey` 持久身份、`revision` 单独记。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: —｜接线归属: 无新增导出（契约类型）

## 3. 格式查看外壳

- [x] 3.1 六格式只读 view 样式隔离：各 view 独立样式作用域（不再共用 `.preview-content` 通用排版）；修正「表格强制撑满宽度」，Excel 横向排布；drawio/SVG 走独立 sandbox iframe；docx 关 altChunk/远程资源/脚本 + DOM 净化；per-viewer CSP（不全局收紧 HTML 预览）。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§阅读排版｜接线归属: 无新增导出（改六 `*Viewer.tsx` + `reader.css`）
- [x] 3.2 docx 宏检测：`detect_docx` 与解包补 `word/vbaProject.bin` 检测，命中拒绝/告警，不静默当纯文本；对齐 xlsx/pptx 实现。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: —｜接线归属: 无新增导出（改 `docx_viewer.rs`）

## 4. 类型可见性

- [x] 4.1 Office 类型在阅读空间与文件面可见：前端 `fileType.ts`（`FileTypeKind`/`EXT`/`TYPE_COLORS`）+ `railView.ts`（`RAIL_KIND_ORDER`/`RAIL_KIND_LABELS`）+ 两套图标表（`ui/icons.ts` + `editors/icons.ts` + `resources/icons.default.json`）与 Rust `DOC_EXTENSIONS` 同步补齐 docx/xlsx/pptx（与 `BINARY_EXTENSIONS` 口径一致）；Office 文档进入最近/分类/搜索/打开框；同步既有 Rust 单测（`doc_extensions_*`）。｜数据面: 规格,存储,校验,桥接,消费,回滚｜粒度: 用户可见交付物｜视觉锚点: design-system:§图标与类型色｜接线归属: 无新增导出（类型表 + 图标面 + `file.rs`）

## 5. 测试、审计与规格

- [x] 5.1 六格式只读 view e2e + 夹具样本：新增 `e2e/*viewer*.spec.ts`（docx/xlsx/pptx/xmind/excalidraw/drawio 打开→渲染→损坏→不可保存），补 `e2e/fixtures/` 六格式样本；断言计算样式/文本，走真实渲染。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: —｜接线归属: 无新增导出｜Blocked by: 3.1, 4.1
- [x] 5.2 第三方渲染依赖审计：审计现有渲染/解析依赖的 license / 版本 / sha256 / 运行时资源，产出审计账，并为后续 docx-preview / drawio viewer / Excalidraw 立同一审计规（离线渲染不得依赖远程资源）。｜数据面: 无｜粒度: 用户可见交付物（文档）｜视觉锚点: —｜接线归属: 无新增导出｜no-ui-impact
- [x] 5.3 规格同步：把设计稿 `docs/design/approved/layout-portal/spec.md` §4（阅读空间三态→两态）、§7（AI 双形态 shell 相关）与 `docs/design/system/spec.md`（Office 类型色/图标）同步为现状；本 change 的 openspec delta 随归档并入主规格。｜数据面: 无｜粒度: 用户可见交付物（文档）｜视觉锚点: —｜接线归属: 无新增导出｜no-ui-impact｜Blocked by: 1.1, 1.2, 4.1
