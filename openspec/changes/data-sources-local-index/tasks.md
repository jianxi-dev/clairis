> 垂直切片（QG-7）：每票做完用户能看到点东西（benchmark / 设计条款 / 结构层 / 汇验票单独成条、标 no-ui-impact 或结构层）。每行 `｜` 后为票面元数据（数据面 / 粒度 / 视觉锚点 / 接线归属 / Blocked by），供 to-tickets 继承（C8/C10 机检）。
> 1 task = 1 ticket。数据面票面字段按 `openspec/config.yaml` tasks 规则声明本票负责的落点；本 change 命中数据面信号（数据文件 / 配置项 / 白名单 / 菜单项 + `config.rs` / `SettingsView.tsx` 路径），六栏表见 design.md `## 数据面`。
> change 共 14 票（≥6）：QG-6 集成 checkpoint 每完成 ≤4 票执行一次（合并当前 main → 构建 → 浏览器打开一次 → 记录「用户现在能看到什么」），由 6.1 汇总记录。

## 1. 先行门槛与契约

- [ ] 1.1 FTS5 10 万页 benchmark 门槛（先行）：在 `rusqlite` bundled 上验证 FTS5 可用；构造 10 万页合成中文语料，测索引大小 / 1·2·3 字中文查询命中 / p95 查询延迟 / 构建时长；阈值 = 索引大小 ≤3× 源文本、1/2/3 字查询必中、p95 ≤200ms、构建 ≤10min；原始数字落 `.artifacts/data-sources-local-index/fts5-benchmark.md`；不达标改 bigram / 分层并重测（无向量兜底）；结论决定 3.1 实现路径。｜数据面: 无｜粒度: 用户可见交付物（验证）｜视觉锚点: —｜接线归属: 无新增导出（探针独立，结论交 3.1）｜no-ui-impact
- [ ] 1.2 设计条款 §7.10 + approved 勘误登记：`docs/design/system/spec.md` 新增 `### 7.10 数据源文档浏览栏`（`--rail-source-bar-height: 32px` / `--rail-tree-indent: 16px` / `--rail-status-dot: 6px` / `--rail-auto-show-min-width: 960px`，状态点复用既有语义 token，状态含义五态）；`docs/design/approved/README.md` 勘误索引补 `layout-portal` §4（源浏览器段 / 树 / 默认钉住）与 §13（sources 配置 / 展开 / 隐藏记忆存储）两行。｜数据面: 规格｜粒度: 用户可见交付物（文档）｜视觉锚点: —｜接线归属: 无新增导出｜no-ui-impact

## 2. 数据源存储与设置 UI

- [ ] 2.1 `sources.json` 存储 + `source_*` 命令 + 路径 / 重叠校验 + 解析链（Rust）：新增 `src-tauri/src/sources.rs`（schema / 校验 / `snapshot_sources` / 原子写 / `source_list` / `source_add` / `source_update` / `source_archive` / `source_remove` / `source_list_dir` / `document_open_view` / fail-closed 解析链 / `source_overlap` / `source_required` / `source_missing` / `source_archived`）；`config.rs` 加 `snapshot_sources` 与 `sources-` 快照前缀；`lib.rs` 注册 + `acl:fix`；单测覆盖校验 / 重叠 / 归档幂等 / 损坏不覆盖 / 越界拒绝。｜数据面: 存储,校验,回滚｜粒度: 用户可见交付物｜视觉锚点: —｜接线归属: 2.2（设置 UI 调 source_*）、4.1（rail 调 source_list / document_open_view）、3.3（workspace_search 走解析链）｜no-ui-impact
- [ ] 2.2 设置 → 数据与备份：数据源管理 UI：新增数据源列表（名称 / roots / 默认 / 状态 / 已索引 / 失败 / 待处理 / lastSyncedAt / 错误摘要）+ 添加（系统目录对话框）+ 设默认 + 重建 / 重新扫描 + 归档 / 移除（确认卡）；设置数据源区须以 `data-testid="source-management"` 标记（数据面 `diff` 机检期望 `src/components/SettingsView.tsx` 内出现该字面符号）；状态 / 计数先占位（索引未就绪时显示未索引）；清数据三作用域不变；e2e 添加 / 设默认 / 移除确认。｜数据面: 桥接,消费｜粒度: 用户可见交付物｜视觉锚点: design-system:§7.10｜接线归属: 新增 `src/lib/dataSources.ts` 封装 `listSources` / `addSource` / `updateSource` / `archiveSource` / `removeSource`（调 2.1 命令）；设置页消费｜Blocked by: 2.1, 1.2

## 3. 索引与搜索

- [ ] 3.1 SQLite 单写者索引 worker + CJK FTS5 + 文档同步 / 重建命令：`rusqlite` bundled + FTS5；`index/index.sqlite`（WAL / `busy_timeout=5000` / `user_version=1`）；单 worker 线程 + 通道队列；schema v1（`sources_state` / `documents` / `units` / `chunks` + FTS5 预分词表）；`docKey` / `unit_id` 确定性派生；同步 / 提取（realpath+mtime+size → sha256；跳过 hidden/heavy/excludeGlobs；无 symlink 逃逸；skip 原因；文本 2 MiB 上限；XLSX 继承 §16.2 界约束；debounce 合批）；`index_status` / `index_rebuild` / `index_rescan`；损坏原子替换；CJK 规范化单测（1/2/3 字 / 中英混合 / 标点 / 繁体）；`clear_data(derivedIndex)` 只删 `index/`。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: —｜接线归属: 3.2（状态 UI 读 index_status）、3.3（workspace_search 读索引）、4.1（rail 状态点读 index_status）｜no-ui-impact｜Blocked by: 1.1
- [ ] 3.2 索引状态 / 健康与重建 UI：设置数据源行显示状态 / 计数 / 失败原因摘要 + 重建 / 重新扫描按钮；rail 状态点数据接 `index_status`；e2e 重建后状态由未索引 → 就绪、失败原因可见。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§7.10｜接线归属: 无新增导出（改 `SettingsView.tsx` 数据源行 + `ReadingRail.tsx` 状态点读 `index_status`）｜Blocked by: 2.2, 3.1
- [ ] 3.3 `workspace_search` 命令（单源默认 / 显式全源 / sourceIds ≤8 / FTS5 + 无索引回退 / 归档错误 / 无 home 扫描）：新增命令 + 结果结构 `{sourceId, sourceName, docKey, kind, title, relPath, folderPath, excerpt, matchedIn, score}`；limit 默认 30 / 最大 100；单测覆盖作用域 / 上限 / 归档错误 / 无索引回退；`search_documents` 不改。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: —｜接线归属: 4.3（源内搜索调 workspace_search）、5.1（Agent 工具包装）｜no-ui-impact｜Blocked by: 2.1, 3.1

## 4. 左栏数据源浏览栏

- [ ] 4.1 左栏数据源切换条 + 当前 source scope store + Agent source chip：顶部切换条（当前源名 + 状态点五态 + 下拉：可用源 / 全部数据源 / 添加数据源… / 管理数据源 / 在 Finder 显示根目录 / 重新扫描重建）；store 新增 `currentSourceId: string | null | "all"`（不持久化，启动取显式 / 默认 / 唯一）；Agent 侧栏 source chip 显示当前源名 / 全部数据源（无源隐藏）；e2e 切源 / 全部 / 无源隐藏。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§7.10｜接线归属: 无新增导出（改 `ReadingRail.tsx` / `stores/index.ts` / `AgentSidebar.tsx` / `useAiEntry.ts`）｜Blocked by: 2.1, 3.1, 1.2
- [ ] 4.2 资料段 + 目录树 + `source_list_dir` + `document_open_view`：有源时段 = 资料（默认）/ 最近 / 收藏 / 分类（无「现在」），无源回退现有四段（默认最近）；资料树首层自动展开 + 按源持久化 `localStorage["biaoyue.railTree.<sourceId>"]` + 深层懒加载；文件行沿用既有密度 / 图标 / 摘要 / 进度 / 收藏 / 悬停预览 / 打开分屏；点击经 `document_open_view` 打开；`pinnedAndRecentOnly` 不丢资料；e2e 展开持久化 / 懒加载 / 打开。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§7.10｜接线归属: 无新增导出（改 `ReadingRail.tsx` / `railView.ts` / `stores/index.ts`）｜Blocked by: 4.1, 2.1
- [ ] 4.3 源内搜索接入：搜索框占位「搜索当前数据源…」；调 `workspace_search`（单源）；全源时分组 / 标注；无 source 回退原 `search_documents`；`⌘P` 仍全局；e2e 源内命中 / 全源分组 / 无源回退。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§7.10｜接线归属: 无新增导出（改 `ReadingRail.tsx` 搜索逻辑）｜Blocked by: 3.3, 4.2
- [ ] 4.4 左栏默认钉住 / 窄窗折叠 / 隐藏记忆：窗口内宽 ≥960px 且（有 source 或首次进入工作区）默认显示；窄窗自动折叠、无 hover 自动展开；手动隐藏记忆 `localStorage["biaoyue.railHidden"]=1`（手动展开清除）；pinned 默认 280px / 范围 240–360 不变；`railPinHidden` 优先于自动显示；e2e 默认显示 / 窄窗折叠 / 隐藏记忆重启保持。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§7.10｜接线归属: 无新增导出（改 `stores/index.ts` / `ReadingRail.tsx` / `shortcuts.ts` 无关）｜Blocked by: 4.1, 4.2

## 5. Agent 工具与问答

- [ ] 5.1 Agent 工具：`source_list` / `workspace_search` / `table_query` + `doc_outline` / `doc_read_units` 源模式（11→14）：`tool_schemas()` 增三工具（无 path）；`workspace_search` / `table_query` 结果包 `evidenceId` + `sourceRef`（`table_query` locator `{sheet, range}`）；`doc_outline` / `doc_read_units` 接受 `handleId` 或 `sourceId` + `docKey`；`path` 一律拒绝；`table_query` 仅已索引 xlsx（区间 ≤100k 否则 `range_too_large`；≤256 行否则 `truncated:true`；非 xlsx → `table_query_xlsx_only`）；MODIFIED AI-1 + 单测改名 / 改断言；e2e 工具调用 / 引用校验。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: —｜接线归属: 工具分发在 `dispatch_tool`（本票接线）；新命令在 `lib.rs` 注册｜no-ui-impact｜Blocked by: 2.1, 3.1, 3.3
- [ ] 5.2 工作区问答端到端 + citation chip 定位源文档 + snapshot sourceId / docKey 修正 + ai-entry source chip：在所选源作用域提问 → Agent 调源工具 → 引用 chip → 点击经 `document_open_view` 打开并定位（Markdown 标题 / DOCX `blockKey` / XLSX `sheet+range` / DRAWIO 页）；未知锚点降级顶部 + 提示；修 `contextSnapshot.ts` / `makeSourceRef` / 测试（真实 sourceId / docKey；临时句柄占位 `local-doc`）；ai-entry delta source chip；e2e 单源隔离 / 显式全源 / 引用定位。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§7.10｜接线归属: 无新增导出（改 `ai_agent_cmd.rs` scope 透传 / `contextSnapshot.ts` / `evidence.ts` / `AgentSidebar.tsx` / 定位 helper）｜Blocked by: 5.1, 4.2, 4.1

## 6. 整合验收

- [ ] 6.1 全链汇验 + 真机清单 + QG-6 集成 checkpoint：跨票 e2e（添加源 → 索引 → 资料树 → 源内搜索 → 工作区问答 → 引用定位 → 归档 / 移除）；每 ui-surface 票 `.artifacts/<票号>/state-coverage.json` ≥4 态汇总；`cw-evidence.sh` / `cw-vision.sh` 原始输出归档；真机确认清单（WKWebView 字体 / 焦点 / 滚动 / 悬停 / 下载）；QG-6 集成 checkpoint 记录（change 共 14 票，每完成 ≤4 票：合并当前 main → 构建 → 浏览器打开一次 → 记录「用户现在能看到什么」）；修复汇验发现的回归。｜数据面: 无｜粒度: integrate-verify｜视觉锚点: —｜接线归属: 无新增导出｜no-ui-impact｜Blocked by: 2.2, 3.2, 4.3, 4.4, 5.2
