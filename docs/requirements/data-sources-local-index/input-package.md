# 需求输入包 — data-sources-local-index

## 来源可追溯

- 总方案（定稿设计稿，explorations 第 6 层）：`docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.2 第二波第 1 项 + §4.1（新文件/权限边界）/ §4.2（存储分层）/ §5.1（数据源模型与 fail-closed 解析链）/ §5.1.1（左侧阅读空间升级为数据源文档浏览栏）/ §5.1.2（左右边栏开关与 Agent 窗口精简）/ §5.2（本地检索与索引，单引擎 SQLite + CJK FTS5 + 10 万页 benchmark）/ §5.3（`SourceRef` 与稳定身份）/ §6（浏览器 Agent，本 change 不做）/ §7.1（Agent 循环升级：`source_list` / `workspace_search` / `table_query`）/ §8.3（验收标准）/ §9.4 / §9.5 / §16.2（XLSX 有界契约）/ §16.5（与各 change 的关系）。
- 用户消息（本会话）：先指示「已完成了第一波 3 个 change，继续后面的 change」并指向 `docs/design/explorations/format-viewers-and-document-agent-strategy.md`；随后「核对第一波收尾，开始第二波」。
- 规格票：GitHub issue #2923（需求定义面与对账锚点）。
- 输入对账：#2923 的 `## 输入对账（22 条）` 评论（22 条逐条有处置；用户确认待回复，见文末「确认」行）。
- 前序 change（均已归档，main `7d481d73`）：
  - `viewer-document-foundations`（2026-12-17）：`document_service.rs` 临时 `DocumentHandle` 只读边界；`SourceRef` 契约；`user-state/` / `index/` / `user/sources.json` 分层与清数据三作用域；左右栏图标与 `⌘\` / `⌘⇧A` shell；Office 类型可见。
  - `format-fidelity-a`（2026-12-18）：DOCX `blockKey`、XLSX 模型 + 虚拟网格、DRAWIO 多页。
  - `agent-citations-suggestions`（2026-12-19）：右侧 Agent 边栏会话模型、工具治理（11 工具）、`doc_outline` / `doc_read_units` 句柄模式、证据包 / 证据卡、Markdown Pending Suggestion 事务、引用 chip。
- 基线：worktree `/Users/mason/ToHighs/clairis-format-viewer`，分支 `feat/data-sources-local-index-planning`，`HEAD = origin/main = 7d481d73`。

## 空白显式化

- **无遗留 `open-question`**：22 条对账条目全部给出 ★ 默认；用户确认待回复（`确认：待用户回复（建议：全按默认）`），G0-POST 拆票前须获用户一句话确认。
- **已裁定的默认口径**（详见 #2923 对账表）：
  - 变更不拆（单 change）；1.1 FTS5 benchmark 与 1.2 设计条款为先行票。
  - `sources.json` schema `{schemaVersion:1, sources:[{id,name,roots,excludeGlobs,default?,archivedAt?,createdAt}]}`（camelCase）；`user/sources.json` 原子写 + 写前快照 `snapshots/sources-<timestamp>.json` 保留最近 10 份；损坏文件报结构化错误且不覆盖。
  - 同源唯一性：同 canonical root 不得属两个 active source；与任何未归档 source 重叠（相等 / 嵌套父子）拒绝并返回 `source_overlap`；归档 source 不阻塞；不做自动合并 UI；文档归属 = active source roots 最长前缀。
  - fail-closed 解析链顺序：显式 `source_id`/`source_ids` → 当前文档句柄所属 source（最长前缀，仅当前文档动作）→ 会话所选 source → 配置默认 → 唯一可用 active source → `source_required`；未知 id → `source_missing`；归档 → `source_archived`；绝不扫 home、绝不回退不存在的 `default`。
  - 全源显式：仅 UI 选「全部数据源」或显式 `sourceIds`（≤8、去重、>8 校验错误）；跨源结果带 sourceId + sourceName 并按源分组 / 标注。
  - 左栏：顶部数据源切换条（当前源名 + 状态点 + 下拉）；段 = 资料（默认）/ 最近 / 收藏 / 分类（有 source 时，无「现在」）；无 source 回退现有 现在/收藏/最近/分类（默认最近）；资料 = 当前源目录树，首层自动展开并按源持久化，深层懒加载；源内搜索占位「搜索当前数据源…」。
  - 左栏默认态：窗口内宽 ≥960px 且（有当前 source 或首次进入工作区）默认显示；窄窗自动折叠、无 hover 自动展开；手动隐藏记忆 `localStorage["biaoyue.railHidden"]=1`；pinned 默认 280px、范围 240–360 不变；`railPinHidden`（旧固定隐藏）语义保留不冲突。
  - 索引：`rusqlite`（bundled，FTS5）+ `index/index.sqlite`；`PRAGMA journal_mode=WAL`、`busy_timeout=5000`、`user_version=1`；版本不符 / 损坏 → 建临时新库原子替换（删旧 WAL/SHM）；单 Rust worker 线程独占写连接、通道队列；schema v1 四表 + FTS5 预分词表；`docKey = "<source_id>:<normalized_rel_path>"`；`unit_id` 由 docKey+revision+anchor+order 确定性派生（hash 前缀，非裸自增）；`clear_data(derivedIndex)` 删 `index/`，绝不删 `user-state/` 或 `sources.json`。
  - 同步 / 提取：按 `(realpath, mtime, size)` 比对，变更时算 sha256 revision；跳过 hidden/heavy 目录与 excludeGlobs；无 symlink 逃逸；记录 `unsupported` / `too_large` / `corrupt` / `unreadable`；文本类全文、DOCX 结构单元、XLSX 有界模型、DRAWIO 页；文本单文件读上限 2 MiB；目录变更 debounce 合批；XLSX 索引读取继承 §16.2 界约束与取消语义。
  - CJK FTS5：索引 / 查询前纯 Rust 规范化（CJK 逐字空格分隔、Latin/数字小写、标点转空格、查询转 FTS5 phrase `"隐 患"`）；单测覆盖 1/2/3 字中文、中英混合、标点、繁体 / 异体；benchmark 门槛 1.1：10 万页合成中文语料，索引大小 ≤3× 源文本、1/2/3 字查询必中、p95 查询延迟 ≤200ms、构建 ≤10min；不达标改 bigram / 分层并重测；无向量兜底。
  - `workspace_search`：`{query, sourceId?, sourceIds?, allSources?, kinds?, time?, limit?}`；作用域走解析链（单源默认；全源 / sourceIds 显式；≤8）；有索引走 FTS5 BM25，无索引回退有界源内扫描；绝不扫 home；结果 `{sourceId, sourceName, docKey, kind, title, relPath, folderPath, excerpt, matchedIn, score}`；limit 默认 30、最大 100；归档 / 缺失结构化错误；无路径参数。
  - Agent 工具 11→14：新增 `source_list`（无路径）、`workspace_search`（无路径，结果包 `evidenceId` + `sourceRef` 供 `[[ev:ID]]` 校验）、`table_query`（仅已索引 xlsx，读缓存值无公式引擎，区间 ≤100k 单元格否则 `range_too_large`，≤256 行 / 次否则 `truncated:true`，非 xlsx → `table_query_xlsx_only`）；`doc_outline` / `doc_read_units` 接受 `handleId` 或 `sourceId` + `docKey`；`path` 字段一律拒绝。
  - AI scope：rail 与 AI 共享所选 source scope（`currentSourceId: string | null | "all"`，不持久化）；`run_agent_turn` 接受可选 source scope；快照 `sourceId` / `docKey` 在当前文档属已注册 source 时取真实值；临时句柄 id 仍留 `documentHandle.id`，绝不写进 `sourceId`；Agent 侧栏显示当前源名或「全部数据源」，无源时隐藏。
  - 向量 / 混合检索后置：本 change 仅 FTS5 BM25，design.md 留「向量后置设计（本 change 不做）」段。
- **不阻断的空白**（实现前补齐、不阻塞拆票）：
  - 设计条款 `docs/design/system/spec.md` §7.10 数据源文档浏览栏（1.2 先补；票面视觉锚点引用条款号，不写裸像素）。
  - `sources.json` 快照文件名前缀 `sources-` 与 `settings-` / `migration-` 分离；快照目录沿用 `snapshots/`。
  - `index_status` 错误摘要上限 20 条；状态点五态 `unindexed` / `indexing` / `ready` / `partial_failed` / `archived`。
  - debounce 实现选型（`notify` 或 debounced rescan 队列）在 3.1 落地并在 design.md 记录。
  - WKWebView 相关项（字体 / 焦点 / 滚动 / 悬停）headless 只作防退化守卫，交付说明标「需真机确认」。

## 一手证据

现状核对（本 worktree `feat/data-sources-local-index-planning` = main `7d481d73` 实测）：

- **本机扫描 / 检索**：`src-tauri/src/commands/search.rs:14` `MAX_DEPTH = 7`、`:20` `MAX_SCAN_FILES = 20_000`、`:22` `MATCH_READ_LIMIT = 64 * 1024`、`:241` `collect_search_hits(home, ...)` 从 `dirs::home_dir()` 起扫（`:265`），`:45` `scan_documents` 跳过 `.` 开头与 heavy dir（`recent.rs:38` `is_heavy_dir`）；`src-tauri/src/commands/recent.rs:16` `SCAN_DIRS = ["Documents","Desktop","Downloads"]`、`:11` `MAX_DEPTH = 2`、`:12` `MAX_RESULTS = 50`、`:170` `collect_recent_documents(home)`。→ 现状是「扫 home」，本 change 的 `workspace_search` 绝不复用该路径。
- **文档扩展名**：`src-tauri/src/commands/file.rs:27` `DOC_EXTENSIONS` 已含 `docx` / `xlsx` / `pptx`（`:55-57`），`:73` `BINARY_EXTENSIONS` 含 `docx` / `xlsx` / `pptx`（`:76`）。
- **存储分层**：`src-tauri/src/config.rs:551` `DERIVED_INDEX_DIR = "index"`、`:553` `USER_STATE_DIR = "user-state"`、`:555` `SOURCE_CONFIG_FILE = "sources.json"`、`:558` `derived_index_dir(base)`、`:563` `user_state_dir(base)`、`:568` `source_config_path(base) = base/user/sources.json`、`:612` `clear_data_at(base, scope)` 三作用域（`derivedIndex` 删 `index/`、`userState` 删 `user-state/`、`sourceConfig` 删 `user/sources.json`，互不牵连）；`:492` `SNAPSHOT_PREFIX = "settings-"`、`:493` `SNAPSHOT_LIMIT = 10`、`:1356` `snapshot_user` 只快照 `user/settings.json`（**不快照 sources.json**）。
- **文档服务**：`src-tauri/src/document_service.rs:30` `DocumentHandle {id, canonicalPath, identity, revision, readonly}`、`:76` `SourceRef`、`:255` `issue_handle(path, root: Option<&Path>)`、`:283` `read_via_handle`、`:327` `read_text_via_handle`、`:339` `document_open_handle`、`:755` `outline_via_handle`、`:797` `read_units_via_handle`、`:861` `document_outline_handle`、`:872` `document_read_units_handle`；`canonicalize_document`（`:191`）已做 realpath 归一 + 父目录穿越拒绝 + root 越界拒绝。
- **Agent 工具**：`src-tauri/src/ai_agent.rs:344` `tool_schemas()` 11 个（`:349` `read_config` … `:533` `suggestion_list`）、`:904` `dispatch_tool`（`:1088` `doc_outline`/`doc_read_units` 句柄模式、`:1132` `suggestion_create`、`:1150` `suggestion_list`、未命中 → `未知工具`）、`:1206` `collect_evidence_value`（从工具结果收 `{evidenceId, sourceRef}`）、`:1242` `collect_evidence_from_tool_result`、`:1253` `parse_citations`、`:110` `AgentError`、`:15` `MAX_TURNS = 8`、`:2316` 单测 `tool_schemas_cover_eleven_tools`。`src-tauri/src/commands/ai_agent_cmd.rs:56` `run_agent_turn(app, messages, turn_id, evidence, handle_id, panel_id, tab_id)`。
- **依赖**：`src-tauri/Cargo.toml` 无 `rusqlite`；`src-tauri/Cargo.lock:1365` `glob 0.3.3` 已在锁文件（可提为直接依赖，不引入新版本）。系统 `sqlite3` 3.51.0 已实测 FTS5 可用（`隐 患` phrase 命中）。
- **前端类型 / 段**：`src/lib/railView.ts:13` `RAIL_WIDTH_PX = 280`、`:73` `RailSection = "now" | "pinned" | "recent" | "category"`、`:76` `RAIL_SECTIONS`（现在/收藏/最近/分类）、`:105` `RAIL_KIND_ORDER` 含 `docx` / `xlsx` / `pptx`、`:122` `RAIL_KIND_LABELS`；`src/lib/aiViewSpec.ts:62` `RAIL_PINNED_WIDTH_MIN = 240`、`:63` `RAIL_PINNED_WIDTH_MAX = 360`；`src/components/Rail/ReadingRail.tsx:1248` `railSections = viewSpec.pinnedAndRecentOnly ? filter(pinned|recent) : RAIL_SECTIONS`、`:1251` `activeSection` 回落 `railSections[0]`。
- **store 默认态**：`src/stores/index.ts:617` `railState: "collapsed"`、`:624` `railSection: "recent"`、`:380-398` `railState` / `railPinned` / `railSection` 字段、`:1706-1715` 归一与 `togglePin`。
- **设置页**：`src/components/SettingsView.tsx:1915` `CLEAR_SCOPES` 三项（`derivedIndex` / `userState` / `sourceConfig`）、`:4260` 「清数据」区、`:4269` `clear-scope-<id>`；**无数据源列表 / 添加 / 默认 / 归档 / 移除 UI**。
- **AI 前端 sourceId 语义冲突**：`src/lib/agent/contextSnapshot.ts:111` `...(tab.documentHandle?.id ? { sourceId: tab.documentHandle.id } : {})`（把句柄 id 当 sourceId）、`:110` `docKey: doc:${path}`；`src/lib/agent/evidence.ts:92` `makeSourceRef` 硬编码 `sourceId: "local-doc"`、`:93` `docKey: doc:${input.path}`；`src/components/ai/AgentSidebar.tsx:234` 证据卡 `sourceId: "local-doc"`；`src/hooks/useAiEntry.ts:187` `AgentCitation.sourceRef.sourceId`。
- **快捷键 / 设计**：`src/lib/shortcuts.ts:91` `global-reading-rail`（`⌘\`）、`:100` `global-rail-pin`（`⌘⌥\`，标注「两态收敛，与 ⌘\ 同义」）；`docs/design/system/spec.md:331` §7.9 右侧 Agent 边栏尺寸（**无数据源浏览栏条款**）；`docs/design/approved/layout-portal/spec.md:91` §4 阅读空间（三态旧稿）、`:266` §13 视图规格字段（`views/rail.json` 未实现，已有勘误）；`docs/design/approved/README.md:38` 勘误索引（`layout-portal` §4/§7/§11/§9.1 已登记）。
- **命令注册**：`src-tauri/src/lib.rs:605` `document_service::document_open_handle`、`:621` `list_recent_documents`、`:622` `search_documents`、`:669` `clear_data`、`:705` `run_agent_turn`、`:708` `sessions_save`、`:711` `evidence_save`。

## 冲突显式

1. **现状「扫 home」vs 本 change「源内」**：`search_documents` / `list_recent_documents` 从 `dirs::home_dir()` 起扫（`search.rs:265`、`recent.rs:208`）。裁决：`workspace_search` 绝不调用这两条路径，只按已注册 source roots 扫描 / 查询；`search_documents` 仅保留给既有全局 `⌘P` 搜索。
2. **`sources.json` 无快照**：`config.rs:1356` `snapshot_user` 只快照 `user/settings.json`。裁决：新增 `snapshot_sources`（写前快照 `snapshots/sources-<timestamp>.json`，保留最近 10 份，与 `settings-` / `migration-` 前缀分离）。
3. **`sourceId` 语义冲突**：`contextSnapshot.ts:111` 把 `documentHandle.id` 当 `sourceId`，`evidence.ts:92` 硬编码 `"local-doc"`。裁决：本 change 修 `contextSnapshot.ts` / `makeSourceRef` / 测试；真实 source 场景写真实 sourceId + 真实 docKey，临时句柄场景 `sourceId` 留 `"local-doc"` 占位、句柄 id 仍只在 `documentHandle.id`。
4. **`docKey` 两种口径**：现状 `doc:<absolute path>`（`contextSnapshot.ts:110`、`evidence.ts:93`）vs 本 change `"<source_id>:<normalized_rel_path>"`。裁决：源文档用 source 口径；临时句柄文档保留 `doc:<path>` 占位（不入索引），spec delta 写明两口径与适用边界。
5. **段口径**：现状 `RAIL_SECTIONS` 含「现在」（`railView.ts:76`），本 change 有 source 时改为「资料」且默认「资料」。裁决：有 source 时 `资料/最近/收藏/分类`（默认资料）；无 source 回退现有四段（默认最近）；`pinnedAndRecentOnly` 兼容分支不得意外丢掉「资料」。
6. **默认态口径**：现状 `railState: "collapsed"`（`stores/index.ts:617`），本 change 要求 ≥960px 且有 source 或首次进入时默认显示。裁决：改默认态逻辑（宽度阈值 + source / 首进判定），保留 `railPinHidden` 旧固定隐藏语义不冲突。
7. **AI-1 工具计数**：`ai-agent/spec.md:6` AI-1 写死 11 工具，本 change 增 3 个（`source_list` / `workspace_search` / `table_query`）→ 14。裁决：MODIFIED AI-1 同步工具集与 `tool_schemas()` 单测（`tool_schemas_cover_eleven_tools` 改名 / 改断言）。
8. **`workspace_search` / `table_query` 前波禁用**：`ai-agent/spec.md:154` 「当前文档结构与证据卡工具」明确 `workspace_search` / `table_query` 不在第一波启用。裁决：本 change MODIFIED 该条，改为「源模式下启用」，并把「不注册 source 也能读当前文档结构」的句柄模式保留。
9. **存储命名**：计划文 §4.2 写 `state/`（用户状态）与 `index.sqlite`；已落地为 `user-state/` 与 `index/`（`config.rs:551-555`）。裁决：统一用 `user-state/` 与 `index/index.sqlite`，spec delta 写明。
10. **清数据作用域**：现状三作用域已含「数据源配置」（`SettingsView.tsx:1915`），本 change 落 `sources.json` 后该作用域真正有内容；清 `derivedIndex` 删 `index/`（含 `index.sqlite`），绝不删 `user-state/` 与 `sources.json`。
11. **左栏悬停浮层**：`rail-hover-overlay` 已落「隐藏态入口 dwell 90ms 浮层唤出」（`navigation/spec.md` 左侧栏悬停浮层）。本 change 的「取消 hover 自动显示」指左缘滑入自动显示，不动入口 dwell 浮层（那是标题栏图标上的合法唤出路径）。裁决：design.md 写明两者边界，避免实现误删 dwell 浮层。
12. **benchmark 先行**：§5.2 要求 10 万页 benchmark 先行；未达标改 bigram / 分层。裁决：1.1 为硬门槛，3.1 实现前必须通过。

## 验收锚点

见 `openspec/changes/data-sources-local-index/anchors.md`（`A-<n>.<m>`，`exact` / `state-machine`；无原型 `baseline/`，本 change 不建 perceptual 锚点）。来源为本输入包 `file:line`、`#2923` 对账表 #1–#22、总方案 §4.1 / §4.2 / §5.1 / §5.1.1 / §5.1.2 / §5.2 / §5.3 / §7.1 / §8.3 / §16.2、现行规格与一手观察。锚点门与一致性制品在 G0 阶段二 / G0-POST 由 `./scripts/cw-conformance.sh generate|lock|verify` 机检。
