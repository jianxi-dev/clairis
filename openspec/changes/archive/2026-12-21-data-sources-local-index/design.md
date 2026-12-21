# design — data-sources-local-index

> 输入：spec issue #2923（含 `## 输入对账（22 条）`；用户 2026-12-20 确认：全按默认）；`docs/requirements/data-sources-local-index/{requirements,input-package}.md`；总方案 §4.1 / §4.2 / §5.1 / §5.1.1 / §5.1.2 / §5.2 / §5.3 / §7.1 / §8.2 / §8.3 / §16.2 / §16.5；现行 `document-service` / `navigation` / `ai-agent` / `ai-entry` 规格；已归档 `viewer-document-foundations` / `format-fidelity-a` / `agent-citations-suggestions`。基线 main `7d481d73`（worktree `clairis-format-viewer`）。

## Context

- 现状（一手证据见 input-package）：`search_documents` / `list_recent_documents` 从 `dirs::home_dir()` 起扫（`search.rs:265`、`recent.rs:208`），`MAX_SCAN_FILES = 20_000` / `MAX_DEPTH = 7` / `MATCH_READ_LIMIT = 64KB`（`search.rs:14,20,22`）；`DOC_EXTENSIONS` 已含 docx/xlsx/pptx（`file.rs:55-57`）；`config.rs` 已落 `DERIVED_INDEX_DIR = "index"` / `USER_STATE_DIR = "user-state"` / `SOURCE_CONFIG_FILE = "sources.json"`（`:551-555`）与 `clear_data_at` 三作用域（`:612`），但 `snapshot_user` 只快照 `user/settings.json`（`:1356`）；`document_service.rs` 已有 `issue_handle(path, root)` / `outline_via_handle` / `read_units_via_handle` / `canonicalize_document`（realpath + 越界拒绝）；`ai_agent.rs` `tool_schemas()` 11 工具、`dispatch_tool` 句柄模式、`collect_evidence_value` / `parse_citations`；`Cargo.toml` 无 `rusqlite`，`Cargo.lock` 已有 `glob 0.3.3`。
- 前端：`railView.ts` `RAIL_SECTIONS` = 现在/收藏/最近/分类（`:76`）、`RAIL_WIDTH_PX = 280`（`:13`）、`RAIL_KIND_ORDER` 含 docx/xlsx/pptx（`:105`）；`aiViewSpec.ts` `RAIL_PINNED_WIDTH_MIN/MAX = 240/360`（`:62-63`）；`stores/index.ts` `railState: "collapsed"` / `railSection: "recent"`（`:617,624`）；`ReadingRail.tsx` `pinnedAndRecentOnly` 过滤（`:1248`）；`SettingsView.tsx` 只有清数据三作用域（`:1915`），无数据源列表；`contextSnapshot.ts:111` 把 `documentHandle.id` 当 `sourceId`、`evidence.ts:92` 硬编码 `"local-doc"`；`AgentSidebar.tsx:234` 证据卡 `sourceId: "local-doc"`。
- 规格矛盾：`ai-agent` AI-1 写死 11 工具；`ai-agent`「当前文档结构与证据卡工具」明确 `workspace_search` / `table_query` 不在第一波启用；`navigation` 阅读空间竖排栏段含「现在」；`document-service` 派生索引分层未含 `index.sqlite` 具体语义；`docs/design/system/spec.md` 无数据源浏览栏条款。
- 约束：中文优先；模式切换不 remount；新 CSS 禁裸 `px`；`cm-*` CSS manifest；API key 只存 keyring；新增 Tauri 命令须 `npm run acl:fix` + `lib.rs` 注册；UI 验收 `npm run tauri dev` 真机项标注；SQLite 使用 tuna sparse mirror，`rusqlite` bundled 编译需验证 FTS5。

## Goals / Non-Goals

**Goals**

- 数据源可管理：`sources.json` 存储 / 校验 / 快照 / 源命令 / fail-closed 解析链；设置页可增删改查；源命令绝不改 / 删源文件。
- 左栏升级为数据源文档浏览栏：切换条 + 资料树 + 源内搜索 + 默认态 / 隐藏记忆；无 source 回退现有行为。
- 本地索引可用：SQLite 单写者 + CJK FTS5 + 同步 / 提取 + 状态 / 健康 / 重建；benchmark 先行门槛。
- 工作区搜索与问答：`workspace_search` + Agent 工具 11→14 + 源模式 + 引用定位；单源默认、显式全源。
- AI scope 一致：rail 与 Agent 共享 source scope；快照 `sourceId` / `docKey` 语义修正。
- 设计条款与勘误同步；数据面六栏机检。

**Non-Goals**

- 向量 / 混合检索（embedding、RRF、向量列）——见「向量后置设计（本 change 不做）」。
- PPTX / EXCALIDRAW 问答（`format-fidelity-b`）；浏览器 Agent 6a / 6b；插件调用入口；多 brain / 远程共享；Office / PDF 写路径；多 OS 窗口；逐 token 流式回答。

## Decisions

### D1 `sources.json` 存储与 schema

- 路径：`config::source_config_path(base) = base/user/sources.json`（已存在，`config.rs:568`）。schema（camelCase）：
  ```json
  { "schemaVersion": 1, "sources": [ { "id": "hse-project", "name": "HSE 项目", "roots": ["/Users/x/proj"], "excludeGlobs": ["**/node_modules/**"], "default": true, "archivedAt": null, "createdAt": "2026-12-20T..." } ] }
  ```
- 校验：`id` slug `[a-z0-9][a-z0-9-]{0,63}` 且唯一；`name` 1..=100；`roots` ≥1，每条 `fs::canonicalize` 后须存在且为目录；`excludeGlobs` 为非空字符串数组（可空数组）；至多一个 `default: true`。首个 active source 自动 default；设置 default 时清其他源的 default。
- 写路径：每次变更前 `snapshot_sources(base)` → `snapshots/sources-<timestamp>.json`（前缀 `sources-`，与 `settings-` / `migration-` 分离；保留最近 10 份；复用 `config.rs` 的快照目录与 prune 语义）；原子写（temp + rename，复用 `config::atomic_write`）。损坏文件（JSON 解析失败 / schema 不符）→ 结构化错误（`source_config_corrupt`），**不覆盖**，提示用户修复或清「数据源配置」作用域。
- 命令：`source_list` / `source_add(path, name?)`（path 来自 UI 目录对话框，永不暴露给 Agent）/ `source_update(id, name?/excludeGlobs?/default?/archived?)`（roots 不可变，重新校验）/ `source_archive(id)`（置 archivedAt，停索引并删该源索引行，文件不动，幂等）/ `source_remove(id)`（删配置 + 索引行，文件不动，UI 确认）/ `source_list_dir(sourceId, relPath?)`（源内目录列举，拒遍历 / symlink 逃逸，不暴露给 Agent）/ `document_open_view(sourceId, relPath)`（源内 realpath + `issue_handle(path, Some(root))` TOCTOU 句柄，返回 handle / path / format；新 UI 打开流程改用此命令，不再走 `open_file_direct`）。
- 替代方案：复用 `AppConfig` 加字段——被否，`sources.json` 是独立用户配置文件，与设置三层分离更清晰，且清数据作用域已独立。

### D2 同源唯一性与重叠归属

- 同 canonical root 不得属两个 active source；注册 / 更新时若新 roots 与任何未归档 source 的 roots 重叠（相等或嵌套父子）→ 拒绝，返回 `source_overlap` 并点名冲突 source id。归档 source 不参与阻塞。
- 文档归属 = active source roots 最长前缀匹配（等长取先注册者，注册时已拒重叠故不会等长）。
- 无自动合并 UI；用户须显式归档 / 移除冲突源后再注册。
- 替代方案：自动合并 / 静默忽略——被否，fail-closed 与「不静默换源」原则。

### D3 fail-closed 解析链

- 顺序：① 调用方显式 `source_id` / `source_ids`（Agent 工具参数 / UI scope）；② 当前文档句柄所属 source（最长前缀；仅当前文档只读 / 问答 / suggestion 动作）；③ 会话所选 source（仅同会话可见，不污染其他请求）；④ 配置默认 source；⑤ 唯一可用 active source；⑥ 否则 `source_required`。
- 未知显式 id → `source_missing`；归档 → `source_archived`；**绝不扫 home、绝不回退不存在的 `default`**。
- 全源：仅 UI 显式选「全部数据源」或调用方显式传 `sourceIds`（≤8、去重、>8 返回校验错误）；跨源结果带 sourceId + sourceName 并按源分组 / 标注。
- 替代方案：默认全源 / 静默回落——被否，总方案 §5.1 明确 fail-closed。

### D4 设置页数据源管理

- 设置→数据与备份新增「数据源」区：列表行含 名称 / roots / 默认标记 / 状态（五态）/ 已索引 / 失败 / 待处理 / lastSyncedAt / 错误摘要；操作：添加（系统目录对话框）、设默认、重建 / 重新扫描、归档 / 移除（移除需确认卡）。
- 现有「清数据」三作用域不变；清「数据源配置」删 `user/sources.json`（已有语义，本 change 后真正有内容）。
- 状态点五态：`unindexed` 未索引 / `indexing` 索引中 / `ready` 就绪 / `partial_failed` 部分失败 / `archived` 已归档；颜色 SHALL 复用既有语义 token，映射为 `unindexed` → `--app-text-3`、`indexing` → `--app-accent`、`ready` → `--app-text-2`、`partial_failed` → `--app-danger`、`archived` → `--app-text-4`，SHALL NOT 新增色 token（规划期曾误引两个不存在的 success / warning token，已修正为上述既有 token）。

### D5 左栏切换条 / 段 / 资料树

- 顶部数据源切换条：当前源名 + 状态点 + 下拉（可用源 / 全部数据源 / 添加数据源… / 管理数据源 / 在 Finder 显示根目录 / 重新扫描重建）。
- 段：有 source 时 = 资料（默认）/ 最近 / 收藏 / 分类（无「现在」）；无 source 时回退现有 现在/收藏/最近/分类（默认最近）。`pinnedAndRecentOnly` 兼容分支不得意外丢掉「资料」——实现时把「资料」视为与「最近」同级的保留项，或在有 source 时禁用该过滤（design 记录决策）。
- 资料 = 当前源目录树：根目录第一层自动展开，展开态按源持久化 `localStorage["biaoyue.railTree.<sourceId>"]`；深层懒加载 `source_list_dir`；文件行沿用既有密度 / 图标 / 摘要 / 阅读进度 / 收藏 / 悬停预览 / 打开分屏。
- 源内搜索：占位「搜索当前数据源…」，调 `workspace_search`（单源）；无 source 时回退现有 `search_documents`；`⌘P` 全局搜索仍跨源（显式搜索行为），两者不混淆。

### D6 左栏默认态 / 宽度 / 隐藏记忆

- 初始 `railState` = `pinned` 当 窗口内宽 ≥960px 且（有当前 source 或首次进入工作区）；窄窗（<960px）自动折叠；无 hover 边缘自动显示；手动隐藏记忆 `localStorage["biaoyue.railHidden"]=1`（手动展开清除）；pinned 默认 280px、范围 240–360 不变；悬停浮层宽度跟随 pinned。
- `railPinHidden`（旧固定隐藏，`⌘⇧X`）语义保留：固定隐藏优先于自动显示；本 change 不废弃该键，只在 design 记录两者优先级（固定隐藏 > 手动隐藏记忆 > 自动显示）。
- 替代方案：废弃 `railPinHidden`——被否，避免破坏既有快捷键语义；本 change 只新增自动显示逻辑。

### D7 索引核心（SQLite 单写者 + schema v1）

- 依赖：`rusqlite`（bundled；若 bundled 无 FTS5 则启用 `bundled-sqlite` 或所需 feature；1.1 先验证）。DB `index/index.sqlite`（`derived_index_dir(base)`）。
- PRAGMA：`journal_mode=WAL`、`busy_timeout=5000`、`user_version=1`。版本不符 / 损坏 → 建临时新库 → 原子替换（删旧 WAL/SHM）。
- 单写者：Rust 启动一个索引 worker 线程，独占写连接，经 channel 队列服务命令；前端 / Agent 只发命令 / 读结果。崩溃恢复后 worker 先校验 schema / 未完成事务再重建。
- schema v1：`sources_state(id, name, status, last_synced_at, indexed_count, failed_count, pending_count)`、`documents(doc_key PK, source_id, kind, rel_path, revision_sha256, mtime, size, status, error, indexed_at)`、`units(unit_id PK, doc_key, kind, anchor, parent_id, heading_path, text, order_index, char_start, char_end)`、`chunks(id, doc_key, unit_id, heading_path, table_header, text)` + **独立 FTS5 表**（`chunks_fts`，`tokenize='unicode61'`，列 `title/path/body` + UNINDEXED `doc_key/source_id/chunk_id`；1.1 实测 standalone 2.57× 达标，非外部内容表）。
- `docKey = "<source_id>:<normalized_rel_path>"`；`unit_id` 由 `docKey + revision + anchor + order_index` 确定性派生（hash 前缀，非裸自增）。
- `clear_data(derivedIndex)` 删 `index/`（含 `index.sqlite` / WAL / SHM），绝不删 `user-state/` 或 `sources.json`。
- 替代方案：PGLite / postgres 双引擎——被否，总方案 §5.2 明确单引擎 SQLite。

### D8 同步 / 提取

- 扫描 active source roots，跳过 hidden / heavy 目录（复用 `recent.rs:38` `is_heavy_dir` 口径）与 excludeGlobs；无 symlink 逃逸（realpath 后校验在 root 内）。
- 变更检测：`(realpath, mtime, size)`；变更时算 sha256 revision；记录跳过 / 错误原因 `unsupported` / `too_large` / `corrupt` / `unreadable`。
- 提取：文本类（md/markdown/html/txt/code）全文；DOCX 结构单元（复用 `docx_viewer` 结构）；XLSX 有界模型（sheet / range 单元；继承 §16.2 界约束：约 256 行/块、单区间 ≤100k 单元格、等待 ≤750ms、可取消；fail-closed）；DRAWIO 页；不支持（pdf / 媒体等）记为 failed / skipped。
- 文本单文件读上限 2 MiB（复用 `SOURCE_READ_ONLY_LIMIT` 精神）。
- 目录变更 debounce 合批：**未引 `notify`（无 OS 文件系统监听）**；实现为 worker 内 300ms 静默窗口合批的 rescan 队列：`IndexService::request_rescan` 非阻塞入队，debounce 线程在 300ms 窗口内合并请求（任一全源请求 → 全源一次；否则按唯一 source id 各一次），再派发 `IndexCommand::Rescan` 给独占写 worker。触发点：启动对账一次、`source_add` / `source_update`（归档态走 `drop_source`）/ `source_archive` / `source_remove` 挂钩（经 `app.try_state`，state 缺失即 no-op）、显式 `index_rescan` / `index_rebuild` 命令。**限制**：源文件的外部增删改不会自动触发，须在下次显式 rescan / rebuild（或重启对账）时才被索引；无 OS watcher。
- 命令：`index_status(sourceId?)` 返回 status + counts + lastSyncedAt + ≤20 条错误摘要；`index_rebuild(sourceId?)` / `index_rescan(sourceId?)`。
- 提取范围与上限（3.1 落地）：文本类（md/markdown/html/txt/code 等 40+ 扩展名）全文，HTML 去标签复用 `recent::strip_html_tags`；DOCX 结构单元（`docx_viewer::read_docx_structure`）；XLSX 有界模型（`xlsx_viewer::parse_xlsx_document`，单 sheet ≤2048 行 / ≤100k 单元格，超出截断）；DRAWIO 页（`drawio_viewer::parse_drawio_pages_document`）；不支持（pdf / 媒体等）记 `unsupported`。单文件读上限 2 MiB；单文档 ≤4096 单元 / ≤8192 块，超出 `truncated`。扫描 ≤50k 文件 / 深度 ≤12。

### D9 CJK FTS5 与 benchmark 门槛

- 规范化（索引 / 查询前纯 Rust）：CJK 字符逐字空格分隔；Latin / 数字词小写；标点 → 空格；查询转 FTS5 phrase（如 `"隐 患"`）。不写自定义 C tokenizer。
- 单测：1/2/3 字中文、中英混合、标点、繁体 / 异体。
- benchmark（1.1 先行，硬门槛）：10 万页合成中文语料；阈值 = 索引大小 ≤3× 源文本、1/2/3 字中文查询必中、p95 查询延迟 ≤200ms、构建 ≤10min；原始数字落 `.artifacts/data-sources-local-index/fts5-benchmark.md`；不达标 → 改 bigram / 分层策略并重测；**无向量兜底**。
- 3.1 实现前必须通过 1.1。

### D10 `workspace_search` 命令

- 参数：`{query, sourceId?, sourceIds?, allSources?, kinds?, time?, limit?}`；无路径参数。
- 作用域：走 D3 解析链（单源默认；`allSources` / `sourceIds` 显式；≤8）。
- 执行：有索引 → FTS5 BM25；无索引 → 有界源内扫描（复用 D8 扫描器，限源 roots，绝不 home）。
- 结果：`{sourceId, sourceName, docKey, kind, title, relPath, folderPath, excerpt, matchedIn, score}`，按 score / mtime 排序；limit 默认 30、最大 100；归档 / 缺失 → 结构化错误。
- `search_documents`（home 扫描）保留给既有全局 `⌘P`，`workspace_search` 绝不调用它。

### D11 Agent 工具 11→14 与源模式

- 新增：`source_list`（id / name / status / default / archived；无路径）、`workspace_search`（schema: query, sourceId?, sourceIds? ≤8, allSources?, kinds?, limit?；无路径；结果包 `evidenceId` + `sourceRef` 供 `[[ev:ID]]` 校验）、`table_query`（schema: sourceId, docKey, sheet, range?, maxRows?；无路径；仅已索引 xlsx；读缓存值无公式引擎；区间 ≤100k 单元格否则 `range_too_large`；≤256 行 / 次否则 `truncated:true`；返回 evidenceId / sourceRef + locator `{sheet, range}`；非 xlsx → `table_query_xlsx_only`）。
- `doc_outline` / `doc_read_units` 接受 `handleId`（既有）**或** `sourceId` + `docKey`（已索引文档，无路径）；`path` 字段一律拒绝。
- 工具集 11→14；MODIFIED AI-1 + `tool_schemas()` 单测（`tool_schemas_cover_eleven_tools` → 14）。
- 证据包装：`workspace_search` / `table_query` 结果须经 `collect_evidence_value` 收 `{evidenceId, sourceRef}` 进白名单，引用 chip 可校验。

### D12 AI scope 与上下文快照修正

- rail 与 AI 共享所选 source scope：store 新增 `currentSourceId: string | null | "all"`（不持久化；启动取显式 / 默认 / 唯一）。
- `run_agent_turn` 接受可选 source scope（`sourceId?` / `allSources?`）。
- 快照 `sourceId` / `docKey`：当前文档属已注册 source 时取真实 source id / 真实 docKey（`"<source_id>:<rel_path>"`）；临时句柄 id 仍留 `documentHandle.id`，**绝不**写进 `sourceId`（修 `contextSnapshot.ts:111` / `makeSourceRef` / 测试；`local-doc` 占位仅用于真正临时文档）。
- Agent 侧栏 context chip 显示当前源名或「全部数据源」；无 source 时隐藏。
- 规格：`ai-agent` delta（AI-1 / 工具）+ `ai-entry` delta MODIFIED `右侧 Agent 边栏会话模型`（source chip）。

### D13 工作区问答端到端

- 在所选源作用域提问 → Agent 调 `source_list` / `workspace_search` / `table_query`（或 `doc_read_units` 源模式）→ 引用 chip → 点击经 `document_open_view(sourceId, relPath)` 打开源文档并定位 locator（Markdown 标题 / DOCX `blockKey` / XLSX `sheet+range` / DRAWIO 页）；未知锚点降级顶部 + 提示。
- 全程遵守单源隔离与显式全源；跨源结果按源分组 / 标注。

### D14 benchmark / 验证 / 真机

- 1.1 先行；6.1 记录 QG-6 集成 checkpoint（每 ≤4 票：合并当前 main → 构建 → 浏览器打开一次 → 记录「用户现在能看到什么」）；ui-surface 票 `state-coverage.json` ≥4 态；WKWebView 相关项标「需真机确认」。

### D15 设计条款与勘误

- `docs/design/system/spec.md` 新增 `### 7.10 数据源文档浏览栏`（唯一数值来源）：`--rail-source-bar-height: 32px`、`--rail-tree-indent: 16px`、`--rail-status-dot: 6px`、`--rail-auto-show-min-width: 960px`；状态点复用既有语义 token；状态含义（五态）。
- `docs/design/approved/README.md` 勘误索引补两行：`layout-portal` §4（源浏览器段 / 树 / 默认钉住）、§13（sources 配置 / 展开 / 隐藏记忆存储；旧 views json 已有勘误）。

### D16 数据面六栏落点

见下节 `## 数据面`；票面 `**数据面**` 字段按 `openspec/config.yaml` tasks 规则声明。

## 数据面

> 触发信号：`DATA_SURFACE_PATHS` 含 `src-tauri/src/config.rs` / `src/components/SettingsView.tsx`；`DATA_SURFACE_KEYWORDS` 含「数据文件 / 配置项 / 白名单 / 菜单项」。本 change 触及配置字段 / 数据文件 / 设置面板，六栏如下。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | `design-system:§7.10` | 数据源文档浏览栏条款 | 源切换条 / 目录树缩进 / 状态点 / 自动显示窗口阈值只在此定义；票面视觉锚点引用 `design-system:§7.10` |
| 存储 | `src-tauri/src/sources.rs` | `sources.json` | `user/sources.json` 原子写；写前快照 `snapshots/sources-*.json` 保留最近 10 份；`schemaVersion=1` |
| 校验 | `src-tauri/src/sources.rs` | `source_overlap` | id / name / roots / excludeGlobs / default 校验 + realpath 归一并拒绝重叠 / 越界；结构化 `source_overlap` / `source_required` / `source_missing` / `source_archived` |
| 桥接 | `src/lib/dataSources.ts` | `listSources` | 前端 sources / scope 封装：调用 `source_list` / `workspace_search`，映射错误 kind；Agent 上下文与 rail 共享 |
| 消费 | `src/components/SettingsView.tsx` | `source-management` | 设置→数据与备份数据源列表 / 添加目录 / 默认 / 归档 / 移除 / 重建；`ReadingRail` 顶部切换条与资料树读同一 scope |
| 回滚 | `snapshots/sources-*.json` | `snapshot_sources` | 写前快照保留最近 10 份；损坏 / 缺失回落无源（不猜、不扫描）；清数据按确认卡作用域 |

`./scripts/cw-data-surface.sh new data-sources-local-index` 的原始输出（G0 阶段二）见下：

```
==> 数据面六栏（new）: data-sources-local-index
  ✅ 六栏齐全
```

## 判定面（面 × 状态）

| 消费面 | 首开 | 切换 / 交互 | 取消 / 关闭 | 重启 | 备注 |
|---|---|---|---|---|---|
| 数据源切换条 | 有 source 时显示当前源名 + 状态点 | 下拉切源 / 全部数据源 / 添加 / 管理 / Finder / 重建 | —— | 启动取显式 / 默认 / 唯一 | 无 source 隐藏 |
| 资料目录树 | 有 source 时默认「资料」段，首层展开 | 展开 / 折叠（按源持久化）/ 懒加载深层 | —— | 展开态按源恢复 | `pinnedAndRecentOnly` 不丢资料 |
| 源内搜索 | 占位「搜索当前数据源…」 | 输入即搜（`workspace_search`） | × 清除 / Esc 先清后收 | —— | 无 source 回退 `search_documents`；`⌘P` 仍全局 |
| 设置数据源管理 | 列表 + 状态 / 计数 / 错误摘要 | 添加 / 设默认 / 重建 / 归档 / 移除（确认） | 取消无副作用 | —— | 清数据三作用域不变 |
| 索引状态 / 健康 | `index_status` 五态 + 计数 | 重建 / 重新扫描 | —— | worker 崩溃恢复后校验再重建 | 单写者；损坏原子替换 |
| `workspace_search` | 单源默认 | 显式全源 / sourceIds ≤8 | 归档 / 缺失结构化错误 | —— | 绝不扫 home |
| Agent 工具 11→14 | `source_list` / `workspace_search` / `table_query` | `doc_outline` / `doc_read_units` 源模式 | `path` 一律拒绝 | —— | 结果包 evidenceId + sourceRef |
| AI scope chip | 有 source 时显示源名 / 全部数据源 | 切源 / 切全部 | 无 source 隐藏 | 不持久化 | 快照 sourceId / docKey 真实取值 |
| 工作区问答引用 | 引用 chip | 点击 → `document_open_view` 定位 | 未知锚点降级顶部 + 提示 | —— | 单源隔离 / 显式全源 |
| 左栏默认态 | ≥960px 且有 source 或首进 → 显示 | 手动隐藏记忆 | 窄窗自动折叠 | 宽度记忆（240–360） | `railPinHidden` 优先 |

## Migration Plan

- `sources.json`：新文件，无历史迁移；损坏 / 缺失回落无源（不猜、不扫描）。
- `index/index.sqlite`：新库，无历史迁移；`user_version` 不符 / 损坏 → 建临时新库原子替换。
- `clear_data`：既有三作用域不变；清 `derivedIndex` 删 `index/`（含 `index.sqlite`），清 `sourceConfig` 删 `user/sources.json`，清 `userState` 删 `user-state/`。
- 快照：新增 `snapshots/sources-*.json`（前缀 `sources-`），与 `settings-` / `migration-` 共存；保留最近 10 份。
- 前端持久化：`localStorage["biaoyue.railTree.<sourceId>"]`（展开态）、`localStorage["biaoyue.railHidden"]`（手动隐藏）；`railState` / `railSection` 既有持久化不变；`railPinHidden` 语义保留。
- 规格：delta 合并后 sync 到主规格；`docs/design/system/spec.md` §7.10 与 approved 勘误随 change 落地。
- 回滚：`git revert <merge-commit>`；`sources.json` 写前快照可手动恢复；`index/` 可整体删除重建。

## 向量后置设计（本 change 不做）

首版仅 FTS5 BM25。后续若数据源规模与评测证明需要，再加 embedding：

- 支持用户 API key 或本地 Ollama；模型与维度记录在每个向量行上，不跨模型混用；换模型只重建向量列。
- 混合检索参考 RRF / 结构过滤 / source-aware 排序 + 覆盖与缺口提示；不引入向量服务与 Postgres。
- embedding 是用户显式 opt-in（避免未经同意把文档发云端）；无 key 时纯关键词可用。
- 本 change 的 schema v1 不为向量预留列；若未来加向量，走 `user_version` 升级 + 重建，不在旧库上做高风险 DDL。

## Risks / Trade-offs

| 风险 | 处置 |
|---|---|
| `rusqlite` bundled 编译 / FTS5 可用性 | 1.1 先验证；bundled 无 FTS5 则启用所需 feature；不达标改 bigram / 分层 |
| 10 万页 benchmark 不达标 | 1.1 硬门槛；不达标改 bigram / 分层并重测；无向量兜底 |
| 单写者 worker 崩溃 / 锁争用 | WAL + `busy_timeout=5000`；崩溃恢复先校验 schema / 未完成事务再重建；损坏原子替换 |
| `sources.json` 损坏被覆盖 | 结构化错误 `source_config_corrupt`，不覆盖；提示修复或清作用域 |
| 重叠 source 误注册 | `source_overlap` 点名冲突源；归档源不阻塞；无自动合并 |
| fail-closed 过严导致体验差 | 解析链提供唯一源自动选中；错误可读并给注册 / 选择入口 |
| 左栏默认态改动影响既有用户 | ≥960px 且有 source 或首进才显示；窄窗折叠；手动隐藏记忆；`railPinHidden` 优先 |
| 快照 `sources-` 与 `settings-` 混淆 | 前缀分离；prune 独立；`list_snapshots` 不含 sources 快照（或按需扩展，实现时定） |
| `sourceId` 语义修正影响既有引用 | 临时句柄场景保留 `local-doc` 占位；源场景写真实值；e2e 覆盖两口径 |
| XLSX 索引读取超大 | 继承 §16.2 界约束（256 行/块、≤100k 单元格、750ms、可取消）；fail-closed |
| WKWebView 渲染 / 焦点差异 | headless 只作防退化守卫；交付说明标「需真机确认」清单（6.1 汇总） |
| 大 change（14 票）集成漂移 | 按依赖顺序串行；每完成 ≤4 票做 QG-6 集成 checkpoint；6.1 全链汇验 |

## Open Questions

- 无阻塞性开放问题（输入对账 #2923 已逐条处置；用户 2026-12-20 确认：全按默认）。**已闭环**：`index.sqlite` FTS5 表形态 = **独立 FTS5 表**（1.1 benchmark 实测 2.57× 达标，非外部内容表，见 `.artifacts/data-sources-local-index/fts5-benchmark.md` §7）；debounce 实现 = **worker 内 300ms 合批 rescan 队列**（未引 `notify`，无 OS watcher；外部文件变更需下次显式 rescan/rebuild，见 D8 限制）。
