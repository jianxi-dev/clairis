## Context

标月已能**只读打开** docx/xlsx/pptx/xmind/excalidraw/drawio（`format-readonly-*` 三个 change 于 2026-12-14 归档入 main），但基座这一层还是漏的。本 change 对应 `docs/design/explorations/format-viewers-and-document-agent-strategy.md`（最终方案 v3，Codex 三轮终审通过）§8.1 第一波第 1 项。当前状态（本 worktree `9a07e7e1` 实测）：

- 六格式只读 view 全部 `className="preview-content *-readonly"`，而 `*-readonly` 类在 `src/styles/` 内 **0 定义**——无样式隔离；`reader.css` 的 `.preview-content table { width: 100% }` 把 Excel 撑成竖排。
- 前端类型表 `FileTypeKind` 仅 11 种（无 docx/xlsx/pptx）；Rust `DOC_EXTENSIONS` 含 docx、不含 xlsx/pptx，`is_supported_document` 据此把 xlsx/pptx 排除在最近扫描/搜索之外。
- 左栏 `RailState = "collapsed" | "hover" | "pinned"`（三态），`RAIL_EDGE_PX = 12`、`RAIL_WIDTH_PX = 240`、默认段 `recent`；标题栏 `titleBarStyle: Overlay`，`PaneTreeView` 仅用 `WINDOW_CONTROLS_RESERVE_PX = 78` 留白、无面板切换图标。
- 文件命令（`open_file_direct` / `save_file` / `read_file_base64`）接受任意绝对路径；用户状态与派生索引未分层；`docx_viewer.rs::detect_docx` 无 `vbaProject.bin` 检测（xlsx/pptx 有）。

约束：Tauri 2 + WKWebView；模式切换用 CSS display 不 remount；`cm-*` 装饰类须同步 CSS（manifest 校验）；API key 只在 keyring；OpenSpec 产物中文优先。

## Goals / Non-Goals

**Goals:**

- 建立**安全可依**的文档只读边界：临时 `DocumentHandle`（canonical 路径 + 文件身份 + 内容 revision），新智能代码不再走任意路径命令。
- 落**存储分层**边界：可重建派生索引 vs 不可重建用户状态；清数据入口区分作用域。
- 六格式只读 view 有**独立样式作用域**，修表格撑满导致的 Excel 竖排；per-viewer CSP/sandbox。
- 左栏**两态**（显示/隐藏）+ 标题栏左/右栏图标；快捷键迁移。
- Office 类型在阅读空间**可见**（最近/分类/搜索/打开框）；docx 补宏检测。
- 落统一 `SourceRef` 结构契约；新增 viewer e2e + 夹具；现有依赖审计。

**Non-Goals:**

- 完整数据源管理、SQLite 索引、CJK FTS5、`workspace_search`/`table_query`（归 `data-sources-local-index`）。
- 格式保真的像素级升级（DOCX 锚点、XLSX 样式矩阵、DRAWIO 官方 viewer、PPTX 子集、EXCALIDRAW 导出）。
- Agent 结构化引用 / 取消 / 建议事务 / 右侧栏会话模型；浏览器 Agent；插件调用入口。
- 任何 Office/PDF/图表的写路径。

## Decisions

- **D1 临时 `DocumentHandle` 而非复用旧命令**：用户经界面打开文件时，宿主签发只读句柄（canonical 路径 + 文件身份如 dev/ino + 内容 sha256 revision），只对当前文档；新增独立命令族（`document_open_view` / `document_outline` / `document_read_units` 的句柄形态）。**不用**「给 `open_file_direct` 加白名单」——旧命令语义混杂、路径注入面大，且策略文档 §4.1 明确禁止 Agent 复用。
- **D2 存储分层**：派生索引（未来 `index.sqlite`，可清可重建）与用户状态（建议/证据/数据源配置，不可重建）分目录分文件；「清数据」入口三个作用域（派生索引 / 用户状态 / 数据源配置）分别确认。替代方案「合一存储」被否——清索引会连带清掉用户产物。
- **D3 样式隔离方式**：普通 viewer（docx/xlsx/pptx/xmind）用**独立 class 作用域**（各 `*-readonly` 类落到专属 CSS，不继承 `.preview-content` 通用排版）；drawio / SVG 用**独立 sandbox iframe**。替代方案「全部改 Shadow DOM / iframe」被否——会重写既有渲染器、成本过高且非本 change 目标。
- **D4 左栏两态**：`RailState` 收敛为 `collapsed | pinned`（复用现名，语义改为显示/隐藏），删除 `hover` 态与 12px 边缘条/hover 唤出计时；默认宽度 240 → 280，保留拖拽与记忆。替代方案「保留三态」被否——用户 §十四 明确要取消鼠标滑入唤出。
- **D5 左右栏图标**：标题栏红绿灯右侧（`window-controls-reserve` 区）落 `panelLeft` 图标；窗格最右侧落全局唯一 `panelRight` 图标；两图标走**数据面 icons 面**注册（非硬编码），保证可配置与一致。
- **D6 类型可见性**：`src/lib/fileType.ts`（`FileTypeKind` / `EXT` / `TYPE_COLORS`）、`src/lib/railView.ts`（`RAIL_KIND_ORDER` / `RAIL_KIND_LABELS`）、两套图标表（`src/ui/icons.ts` + `src/editors/icons.ts` + `resources/icons.default.json`）、Rust `DOC_EXTENSIONS` 同步补齐 docx/xlsx/pptx；`DOC_EXTENSIONS` 与 `BINARY_EXTENSIONS` 口径一致（Office 二进制品不 `read_to_string`）。
- **D7 `SourceRef` 契约**：字段 `sourceId / docKey / kind / title / locator{sheet,range,headingPath,slide,shapeId,unitId} / quote / revision / capturedAt`，Rust `#[serde(rename_all = "camelCase")]` 与前端 TS 接口字段名逐一对齐（避免两套漂移）；`docKey = source + 归一化相对路径`（持久身份），`revision` 单独记（stale 检测）。
- **D8 docx 宏检测**：`detect_docx` 与解包均加 `word/vbaProject.bin` 检测，命中即拒绝/告警，对齐 `xlsx_viewer` / `pptx_viewer` 的 `VBA_PROJECT_ENTRY` 实现。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2 | — | 新增 Office 类型图标/类型色须先有规范条款（§2 图标系统 + `--type-*`），再写码 |
| 存储 | src-tauri/src/resources/icons.default.json | `icons` | icons 面新增 docx/xlsx/pptx 项（键=类型名），未知键忽略 |
| 校验 | src-tauri/src/surfaces.rs | `validate_icon_item` | 图标项字段/类型校验，未知/缺字段过滤并聚合告警 |
| 桥接 | src/lib/dataSurfaces/store.ts | `getIconSpec` | 消费端按概念键取图标面定义，缺项回落 `ICONS`，无新硬编码常量 |
| 消费 | src/lib/fileType.ts | `TYPE_COLORS` | Office 类型色/图标由数据面提供；`RAIL_KIND_ORDER` 增三类型并显示于 chips |
| 回滚 | src-tauri/src/config.rs | `restore_surface_snapshot` | 写前快照，一步恢复图标/键位面 |

## 判定面（面 × 状态）

本能力用户的全部消费面与须覆盖状态：

| 消费面 | 首开 | 切换 | 关闭 | 重启 | 备注 |
|---|---|---|---|---|---|
| 阅读空间竖排栏（显示/隐藏两态、宽度、段） | 默认显示、280px | 点图标/`⌘\` 切换 | 隐藏后正文满宽 | 记忆用户选择 | 删 hover/12px 边缘条 |
| 标题栏左/右栏图标 | 全场景可见 | 点击切换 | — | — | 不压红绿灯/页签 |
| 六个只读 view（docx/xlsx/pptx/xmind/excalidraw/drawio） | 打开渲染 | 切 sheet/映射 | 关闭无残留 | 重开 | 损坏 → 可读错误 |
| 类型可见性 | 最近/分类列出 office | 搜索命中 | 打开框可选中 | — | 类型芯片 + 图标/色 |
| 清数据入口 | 三作用域分别确认 | 取消无副作用 | — | — | 清索引≠清用户状态 |

## Risks / Trade-offs

- **改左栏两态会动既有 e2e** → 列迁移清单：折叠态 `data-testid="rail-edge"` 断言、12px 宽度断言、「固定隐藏」`⌘⇧X` 用例；迁移为「显示/隐藏两态 + 图标切换」断言，旧语义用例删除并补新用例。
- **临时句柄的 realpath / TOCTOU** → 打开时 realpath 归一 + 打开后按文件身份（dev/ino + mtime + size）复核，拒绝符号链接逃逸与越界。
- **`DOC_EXTENSIONS` 加 xlsx/pptx 扩大最近扫描面** → 保持二进制品不 `read_to_string`（沿用 `BINARY_EXTENSIONS` 口径），扫描只建索引不解析。
- **样式隔离重写可能回归既有 view 视觉** → 以现有六个 `*Viewer.test.tsx` + 新增 e2e 作防退化守卫；先隔离后调样式。
- **两套图标表漂移** → 本 change 同时改 `src/ui/icons.ts` 与 `src/editors/icons.ts`（+ 默认面），e2e 断言图标 key 可辨。

## Migration Plan

- 快捷键迁移：`⌘\`（`global-reading-rail`）保持「显示/隐藏」切换；`⌘⌥\`（`global-rail-pin`）与 `⌘⇧X`（`global-rail-pin-hidden`）语义随 hover 取消废弃——在 `navigation` 规格与 `src/lib/shortcuts.ts` 写明迁移；`⌘⇧A` 由「AI 小窗」改为「切换右侧 Agent 边栏」（会话模型在后续 change 落地，本 change 先接 shell）。
- `railState` 持久值迁移：旧 `hover` → `collapsed`（读时归一）。
- 回滚：本 change 无 schema 迁移；代码回滚 `git revert` 即可；数据面改动走 `restore_surface_snapshot` 快照回退。

## Open Questions

- 无阻塞性开放问题（输入对账 #2760 已逐条处置）。`index.sqlite` 最终 schema、第三方新依赖 sha256 具体值留待第二波及保真 change，不影响本 change 拆票。
