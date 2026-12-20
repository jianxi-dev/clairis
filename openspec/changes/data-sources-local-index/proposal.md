# proposal — data-sources-local-index

> 需求定义面：spec issue #2923（含 `## 输入对账（22 条）` 评论；用户确认待回复，见 `确认：待用户回复（建议：全按默认）`）；四要素：`docs/requirements/data-sources-local-index/requirements.md`；输入包（L-1 五契约）：`docs/requirements/data-sources-local-index/input-package.md`。

## Why

标月第一波已落临时 `DocumentHandle`、`SourceRef`、`user-state/` 分层、右侧 Agent 边栏与 11 工具，但**正式数据源、源内检索、本地索引、工作区搜索 / 问答仍缺位**：Agent 无法跨文档检索，左栏只能看「最近」与 home 扫描，用户无法把项目目录作为资料库浏览与问答。现状痛点（本 worktree `7d481d73` 实测）：`search_documents` / `list_recent_documents` 从 `dirs::home_dir()` 起扫（`search.rs:265`、`recent.rs:208`），既慢又可能扫到无关目录；左栏默认 `collapsed` + 默认段「最近」（`stores/index.ts:617,624`），看不到项目目录结构；设置页无数据源管理 UI；`sources.json` 无快照；`sourceId` 被句柄 id 占用（`contextSnapshot.ts:111`）。

总方案（`docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.2 第二波第 1 项，v7 终稿含 §16.2 XLSX 界约束）要求在第二波补齐：`sources.json` + 数据源命令 / 解析链（fail-closed）、设置页数据源管理 UI、左侧阅读空间升级为数据源文档浏览栏、SQLite 单写者索引 worker + CJK FTS5（10 万页 benchmark 先行门槛）、索引状态 / 健康 / 重建、工作区搜索与问答（单源默认、显式全源）、Agent 工具启用 `source_list` / `workspace_search` / `table_query` 并让 `doc_outline` / `doc_read_units` 支持 `sourceId + docKey`（工具 11→14）。前置三个 change（`viewer-document-foundations` / `format-fidelity-a` / `agent-citations-suggestions`）已归档，`DocumentHandle`、`SourceRef`、`user-state/` / `index/` / `user/sources.json` 分层、DOCX `blockKey` / XLSX 模型 / DRAWIO 页、右侧 Agent 边栏与工具治理均在 main（`7d481d73`）。

## What Changes

- **数据源模型与存储（`document-service`）**：`sources.json`（`user/sources.json`）schema `{schemaVersion:1, sources:[{id,name,roots,excludeGlobs,default?,archivedAt?,createdAt}]}`（camelCase）；校验 id slug `[a-z0-9][a-z0-9-]{0,63}` 唯一、name 1..=100、roots ≥1 且 `fs::canonicalize` 后为目录、excludeGlobs 非空串、至多一个 `default: true`；首个 active source 自动 default，设默认清其他；写前快照 `snapshots/sources-<timestamp>.json`（保留最近 10 份，与 `settings-` / `migration-` 前缀分离）+ 原子写；损坏文件报结构化错误且不覆盖。命令 `source_list` / `source_add(path, name?)`（path 来自 UI 目录对话框，永不暴露给 Agent）/ `source_update`（roots 不可变，重新校验）/ `source_archive`（置 archivedAt，停索引并删索引行，文件不动，幂等）/ `source_remove`（删配置 + 索引行，文件不动，UI 确认）/ `source_list_dir`（源内目录列举，拒遍历 / symlink 逃逸，不暴露给 Agent）/ `document_open_view(sourceId, relPath)`（源内 realpath + TOCTOU 句柄，新 UI 打开流程改用此命令）。源命令绝不修改 / 删除源文件；仅 `source_list` 暴露给 Agent。
- **同源唯一性与 fail-closed 解析链（`document-service`）**：同 canonical root 不得属两个 active source；与任何未归档 source 重叠（相等 / 嵌套父子）拒绝并返回 `source_overlap`（点名冲突 source id）；归档 source 不阻塞；无自动合并 UI；文档归属 = active roots 最长前缀。解析链顺序：显式 `source_id`/`source_ids` → 当前文档句柄所属 source（最长前缀，仅当前文档动作）→ 会话所选 source → 配置默认 → 唯一可用 active source → `source_required`；未知显式 id → `source_missing`；归档 → `source_archived`；绝不扫 home、绝不回退不存在的 `default`。全源仅 UI「全部数据源」或显式 `sourceIds`（≤8、去重、>8 校验错误）；跨源结果带 sourceId + sourceName 并按源分组 / 标注。
- **设置页数据源管理（`navigation`）**：设置→数据与备份新增数据源列表（名称 / roots / 默认 / 状态 / 已索引 / 失败 / 待处理 / lastSyncedAt / 错误摘要），支持添加（系统目录对话框）、设默认、重建 / 重新扫描、归档 / 移除；现有「清数据」三作用域不变。
- **左栏升级为数据源文档浏览栏（`navigation`）**：顶部数据源切换条（当前源名 + 状态点五态 `unindexed` / `indexing` / `ready` / `partial_failed` / `archived` + 下拉：可用源 / 全部数据源 / 添加数据源… / 管理数据源 / 在 Finder 显示根目录 / 重新扫描重建）；段 = 资料（默认）/ 最近 / 收藏 / 分类（有 source 时，无「现在」），无 source 回退现有四段（默认最近）；资料 = 当前源目录树（首层自动展开、按源持久化 `localStorage["biaoyue.railTree.<sourceId>"]`、深层懒加载 `source_list_dir`）；文件行沿用既有密度 / 图标 / 摘要 / 进度 / 收藏 / 悬停预览 / 打开分屏；源内搜索占位「搜索当前数据源…」。
- **左栏默认态 / 宽度 / 隐藏记忆（`navigation`）**：窗口内宽 ≥960px 且（有当前 source 或首次进入工作区）默认显示；窄窗自动折叠、无 hover 自动展开；手动隐藏记忆 `localStorage["biaoyue.railHidden"]=1`（手动展开清除）；pinned 默认 280px、范围 240–360 不变；`railPinHidden` 旧固定隐藏语义保留不冲突。
- **SQLite 单写者索引 + CJK FTS5（`document-service`）**：新增 `rusqlite`（bundled，FTS5）；DB `index/index.sqlite`；`PRAGMA journal_mode=WAL`、`busy_timeout=5000`、`user_version=1`；版本不符 / 损坏 → 建临时新库原子替换（删旧 WAL/SHM）；单 Rust worker 线程独占写连接 + 通道队列；schema v1（`sources_state` / `documents` / `units` / `chunks` + FTS5 预分词表）；`docKey = "<source_id>:<normalized_rel_path>"`；`unit_id` 由 docKey+revision+anchor+order 确定性派生（hash 前缀，非裸自增）；`clear_data(derivedIndex)` 删 `index/`，绝不删 `user-state/` 或 `sources.json`。
- **同步 / 提取（`document-service`）**：按 `(realpath, mtime, size)` 比对，变更算 sha256 revision；跳过 hidden / heavy 目录与 excludeGlobs；无 symlink 逃逸；记录 `unsupported` / `too_large` / `corrupt` / `unreadable`；文本类全文、DOCX 结构单元、XLSX 有界模型（继承 §16.2 界约束与取消语义）、DRAWIO 页；文本单文件读上限 2 MiB；目录变更 debounce 合批；命令 `index_status(sourceId?)` / `index_rebuild(sourceId?)` / `index_rescan(sourceId?)`。
- **CJK FTS5 与 benchmark 门槛（`document-service`）**：索引 / 查询前纯 Rust 规范化（CJK 逐字空格分隔、Latin / 数字小写、标点转空格、查询转 FTS5 phrase `"隐 患"`）；单测覆盖 1/2/3 字中文、中英混合、标点、繁体 / 异体；1.1 先行 benchmark：10 万页合成中文语料，索引大小 ≤3× 源文本、1/2/3 字查询必中、p95 查询延迟 ≤200ms、构建 ≤10min；不达标改 bigram / 分层并重测；无向量兜底。
- **工作区搜索（`ai-agent`）**：`workspace_search({query, sourceId?, sourceIds?, allSources?, kinds?, time?, limit?})`；作用域走解析链（单源默认；全源 / sourceIds 显式；≤8）；有索引走 FTS5 BM25，无索引回退有界源内扫描；绝不扫 home；结果 `{sourceId, sourceName, docKey, kind, title, relPath, folderPath, excerpt, matchedIn, score}`；limit 默认 30、最大 100；归档 / 缺失结构化错误；无路径参数。`search_documents`（home 扫描）仅保留给既有全局 `⌘P`。
- **Agent 工具 11→14 与源模式（`ai-agent`）**：新增 `source_list`（id / name / status / default / archived，无路径）、`workspace_search`（无路径，结果包 `evidenceId` + `sourceRef` 供 `[[ev:ID]]` 校验）、`table_query`（仅已索引 xlsx，读缓存值无公式引擎，区间 ≤100k 单元格否则 `range_too_large`，≤256 行 / 次否则 `truncated:true`，非 xlsx → `table_query_xlsx_only`）；`doc_outline` / `doc_read_units` 接受 `handleId` 或 `sourceId` + `docKey`；`path` 字段一律拒绝。
- **AI scope 与上下文快照修正（`ai-entry`）**：rail 与 AI 共享所选 source scope（`currentSourceId: string | null | "all"`，不持久化，启动取显式 / 默认 / 唯一）；`run_agent_turn` 接受可选 source scope；快照 `sourceId` / `docKey` 在当前文档属已注册 source 时取真实值，临时句柄 id 仍留 `documentHandle.id`、绝不写进 `sourceId`（修 `contextSnapshot.ts` / `makeSourceRef` / 测试）；Agent 侧栏显示当前源名或「全部数据源」，无源时隐藏。
- **工作区问答端到端（`ai-entry`）**：在所选源作用域提问 → Agent 调 `source_list` / `workspace_search` / `table_query`（或 `doc_read_units` 源模式）→ 引用 chip → 点击经 `document_open_view` 打开源文档并定位（Markdown 标题 / DOCX `blockKey` / XLSX `sheet+range` / DRAWIO 页）；未知锚点降级顶部 + 提示；全程遵守单源隔离与显式全源。
- **设计条款与勘误**：`docs/design/system/spec.md` 新增 `### 7.10 数据源文档浏览栏`（`--rail-source-bar-height: 32px` / `--rail-tree-indent: 16px` / `--rail-status-dot: 6px` / `--rail-auto-show-min-width: 960px`，状态点用语义 token）；`docs/design/approved/README.md` 勘误索引补 `layout-portal` §4 / §13 行。

## Capabilities

### New Capabilities

- （无）

### Modified Capabilities

- `document-service`：ADDED `数据源模型与 sources.json 存储`、`源命令与路径安全`、`同源唯一性与 fail-closed 解析链`、`SQLite 单写者索引与 CJK FTS5`、`索引同步与提取`、`索引状态与健康`；MODIFIED `派生索引与用户状态分层`（清 `derivedIndex` 删 `index/` 含 `index.sqlite`，绝不删 `user-state/` 与 `sources.json`）、`SourceRef 统一结构契约`（`docKey` 源口径 + 临时句柄占位口径）。
- `navigation`：ADDED `数据源文档浏览栏`（切换条 / 资料树 / 段口径 / 源内搜索）、`数据源管理设置区`；MODIFIED `阅读空间竖排栏`（有 source 时段 = 资料 / 最近 / 收藏 / 分类，默认资料；默认态 ≥960px 显示；隐藏记忆）。
- `ai-agent`：MODIFIED `AI-1 三工具与多轮循环`（工具集 11→14）、`当前文档结构与证据卡工具`（`doc_outline` / `doc_read_units` 支持 `sourceId + docKey`；`workspace_search` / `table_query` 启用）；ADDED `工作区搜索工具`、`数据源列举与表格查询工具`。
- `ai-entry`：MODIFIED `右侧 Agent 边栏会话模型`（数据源 chip 显示当前源名 / 全部数据源，无源隐藏；快照 `sourceId` / `docKey` 真实取值）；ADDED `工作区问答与引用定位`。

## Impact

- 规格：`openspec/specs/{document-service,navigation,ai-agent,ai-entry}/spec.md`（delta 在 change 内，合并后 sync）。`docs/design/system/spec.md` §7.10；`docs/design/approved/README.md` 勘误。
- 代码（Rust）：新增 `src-tauri/src/sources.rs`（存储 / 校验 / 快照 / 解析链 / `source_*` 命令 / `source_list_dir` / `document_open_view`）；新增索引 worker 模块（`rusqlite` + FTS5 + 同步 / 提取 + `index_status` / `index_rebuild` / `index_rescan`）；新增 `workspace_search` 命令（`src-tauri/src/commands/search.rs` 或新模块）；`src-tauri/src/ai_agent.rs` / `commands/ai_agent_cmd.rs`（工具 11→14、源模式、scope 透传、证据包装、`tool_schemas` 单测）；`src-tauri/src/document_service.rs`（`sourceId + docKey` 结构读）；`src-tauri/src/config.rs`（`snapshot_sources` / 快照前缀 / `clear_data` 语义确认）；`src-tauri/src/lib.rs` 注册 + `npm run acl:fix`。
- 代码（前端）：`src/lib/dataSources.ts`（新增，sources / scope 封装）；`src/components/SettingsView.tsx`（数据源管理 UI）；`src/components/Rail/ReadingRail.tsx` + `src/lib/railView.ts`（切换条 / 资料树 / 段口径 / 源内搜索）；`src/stores/index.ts`（`currentSourceId` + 默认态）；`src/components/ai/AgentSidebar.tsx` + `src/hooks/useAiEntry.ts` + `src/lib/agent/contextSnapshot.ts` + `src/lib/agent/evidence.ts`（source chip / 快照 sourceId 修正）；样式（token / rem，无裸 px）。
- 数据面：`sources.json` / `src-tauri/src/sources.rs` / `src/lib/dataSources.ts` / `src/components/SettingsView.tsx` / `snapshots/sources-*.json`；`design.md` `## 数据面` 六栏表；G0 阶段二 / G0-POST / G1 出口跑 `./scripts/cw-data-surface.sh new|tickets|diff data-sources-local-index`。
- 测试与证据：Rust 单测（校验 / 解析链 / CJK / benchmark）、vitest（`src/__tests__/**`）、Playwright e2e（`e2e/`，mock 桥）+ ui-surface 票 `.artifacts/<票号>/state-coverage.json` ≥4 态；benchmark 原始数字落 `.artifacts/data-sources-local-index/fts5-benchmark.md`；WKWebView 相关项标「需真机确认」。
- **明确不做**：向量 / 混合检索（design.md 留「向量后置设计（本 change 不做）」段）；PPTX / EXCALIDRAW 问答（`format-fidelity-b`）；浏览器 Agent 6a / 6b；插件调用入口；多 brain / 远程共享；Office / PDF 写路径；多 OS 窗口；逐 token 流式回答。
