# 验收锚点 — data-sources-local-index

锚点来源：spec issue #2923（需求定义面 + `## 输入对账（22 条）`；用户 2026-12-20 确认：全按默认）、总方案 §4.1 / §4.2 / §5.1 / §5.1.1 / §5.1.2 / §5.2 / §5.3 / §7.1 / §8.3 / §16.2、现行 `document-service` / `navigation` / `ai-agent` / `ai-entry` 规格、`docs/requirements/data-sources-local-index/input-package.md` 的一手证据（file:line）、design.md D1–D16。R-1…R-6 对应 `tasks.md` 第 1–6 节。

本 change 无原型（无 `baseline/*.png`），锚点全部走 `exact` / `state-machine`，无 `perceptual` 锚点（故不建 `baseline/` 目录）。`A-1.2` 的阈值来自总方案 §5.2；`A-12.1` 的条款号由 1.2 落 `docs/design/system/spec.md` §7.10。

## R-1 先行门槛与契约

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | FTS5 benchmark 产出原始数字 | `.artifacts/data-sources-local-index/fts5-benchmark.md` 含索引大小 / 1·2·3 字命中 / p95 延迟 / 构建时长四类数值 | #2923 对账 #14 / §5.2 |
| A-1.2 | exact | benchmark 阈值 | 索引大小 ≤3× 源文本、1/2/3 字查询命中数 ≥1、p95 ≤200ms、构建 ≤10min（任一项不达标须有 bigram / 分层重测记录） | #2923 对账 #14 / §5.2 |
| A-1.3 | exact | 设计条款 §7.10 落位 | `docs/design/system/spec.md` 含 `7.10 数据源文档浏览栏` 与四个 token（`--rail-source-bar-height` / `--rail-tree-indent` / `--rail-status-dot` / `--rail-auto-show-min-width`） | #2923 对账 #20 / 1.2 |
| A-1.4 | exact | approved 勘误登记 | `docs/design/approved/README.md` 含 `layout-portal` §4 与 §13 两行数据源浏览栏勘误 | #2923 对账 #20 / 1.2 |

## R-2 数据源存储与设置 UI

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | `sources.json` schema 键集 | 顶层键 = `schemaVersion` / `sources`（2 键）；源项含 `id` / `name` / `roots` / `excludeGlobs` / `createdAt`，可选 `default` / `archivedAt` | #2923 对账 #2 / §5.1 |
| A-2.2 | exact | 非法 id 拒绝 | id 含大写或长度 > 63 → 结构化校验错误，磁盘文件数变化 = 0 | #2923 对账 #2 / design D1 |
| A-2.3 | exact | 写前快照 | 每次变更后 `snapshots/` 下 `sources-` 前缀快照数 ≤10 且新增 ≥1 | #2923 对账 #2 / design D1 |
| A-2.4 | exact | 损坏文件不覆盖 | 损坏 `sources.json` 读取返回 `source_config_corrupt`，文件字节数变化 = 0 | #2923 对账 #2 / design D1 |
| A-2.5 | state-machine | 设置添加 / 设默认 / 移除 | 添加后列表出现该源；设默认后其他源 default 清除；移除确认后配置与索引行删除且源目录文件数变化 = 0 | #2923 对账 #7 / §5.1.1 |

## R-3 索引与搜索

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 索引 DB 与 PRAGMA | `index/index.sqlite` 存在；`journal_mode` = WAL；`user_version` = 1 | #2923 对账 #12 / §5.2 |
| A-3.2 | exact | schema v1 表 | 表数 ≥5（`sources_state` / `documents` / `units` / `chunks` + FTS5 表） | #2923 对账 #12 / design D7 |
| A-3.3 | exact | `docKey` 口径 | 源文档 `docKey` = `"<source_id>:<normalized_rel_path>"`；`unit_id` 非裸自增（同文档重复索引 `unit_id` 数不变） | #2923 对账 #12 / §5.3 |
| A-3.4 | state-machine | 损坏 / 版本不符重建 | 损坏或 `user_version` 不符 → 建临时新库原子替换，旧 WAL/SHM 被清理 | #2923 对账 #12 / design D7 |
| A-3.5 | exact | CJK 查询单测覆盖 | 1/2/3 字中文、中英混合、标点、繁体用例数 ≥5 且全通过 | #2923 对账 #14 / §5.2 |
| A-3.6 | state-machine | 同步变更检测 | mtime+size 不变 → 跳过内容重算；变化 → 重算 sha256 revision | #2923 对账 #13 / design D8 |
| A-3.7 | exact | 清索引作用域 | 清 `derivedIndex` 后 `index/` 被删，`user-state/` 与 `user/sources.json` 保持不变（删除目录数 = 1，保留路径数 = 2） | #2923 对账 #12 / foundations D2 |
| A-3.8 | state-machine | `workspace_search` 单源默认 | 只传 `query` 且有默认源 → 结果 `sourceId` 均等于该源 | #2923 对账 #16 / design D10 |
| A-3.9 | exact | `workspace_search` 上限 | `sourceIds` 传 9 个 → 校验错误，搜索执行次数 = 0 | #2923 对账 #16 / design D10 |
| A-3.10 | exact | 无 home 扫描 | `workspace_search` 执行路径中 `dirs::home_dir()` 调用数 = 0 | #2923 对账 #16 / input-package 一手证据 |

## R-4 左栏数据源浏览栏

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 切换条显隐 | 有 source 时切换条节点数 = 1 且含源名 + 状态点；无 source 时节点数 = 0 | #2923 对账 #8 / §5.1.1 |
| A-4.2 | exact | 有源段口径 | 有 source 时段文案 = 资料 / 最近 / 收藏 / 分类（4 段），「现在」出现数 = 0，默认段 = 资料 | #2923 对账 #9 / §5.1.1 |
| A-4.3 | exact | 无源回退 | 无 source 时段文案 = 现在 / 收藏 / 最近 / 分类（4 段），默认段 = 最近 | #2923 对账 #9 / design D5 |
| A-4.4 | state-machine | 资料树展开持久化 | 手动展开 / 折叠后重启，展开态按源恢复（`localStorage["biaoyue.railTree.<sourceId>"]` 键存在） | #2923 对账 #9 / §5.1.1 |
| A-4.5 | state-machine | 深层懒加载 | 展开深层文件夹 → `source_list_dir` 调用数 ≥1，整树一次性加载节点数 = 0 | #2923 对账 #9 / design D5 |
| A-4.6 | exact | 默认显示阈值 | 窗口内宽 ≥960px 且有 source 时 `railState` = pinned；<960px 时 = collapsed | #2923 对账 #10 / §5.1.1 |
| A-4.7 | state-machine | 手动隐藏记忆 | 手动隐藏后重启 `railState` = collapsed 且 `localStorage["biaoyue.railHidden"]` = 1；手动展开后该键被清除 | #2923 对账 #10 / design D6 |
| A-4.8 | exact | 源内搜索占位 | 有 source 时搜索框 placeholder 含「搜索当前数据源」；无 source 时回退原占位（两种 placeholder 出现数各 = 1） | #2923 对账 #11 / §5.1.1 |

## R-5 Agent 工具与问答

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 工具集共 14 | `tool_schemas()` 名称数 = 14，含 `source_list` / `workspace_search` / `table_query` | #2923 对账 #17 / §7.1 |
| A-5.2 | exact | 新工具无 path | `source_list` / `workspace_search` / `table_query` schema 含 `path` 字段数 = 0 | #2923 对账 #17 / design D11 |
| A-5.3 | exact | 源模式读结构 | 传 `sourceId` + `docKey` 调 `doc_outline` → `sourceRef.sourceId` = 传入 sourceId | #2923 对账 #17 / design D11 |
| A-5.4 | exact | `source_list` 无路径 | 返回项含 id / name / status / default / archived；含路径字段数 = 0 | #2923 对账 #17 / design D11 |
| A-5.5 | exact | `table_query` 区间超限 | 区间单元格数 > 100k → `range_too_large`，读取单元格数 = 0 | #2923 对账 #17 / design D11 |
| A-5.6 | exact | `table_query` 行截断 | 行数 > 256 → 返回行数 ≤256 且 `truncated` = true | #2923 对账 #17 / design D11 |
| A-5.7 | exact | 非 xlsx 拒绝 | 对 Markdown 调 `table_query` → `table_query_xlsx_only`，磁盘文件数变化 = 0 | #2923 对账 #17 / design D11 |
| A-5.8 | exact | 快照 sourceId 语义 | 源文档快照 `sourceId` = 真实源 id、`docKey` = `"<source_id>:<rel_path>"`；临时句柄快照 `sourceId` = `local-doc` 且句柄 id 仅出现在 `documentHandle.id` | #2923 对账 #18 / design D12 |
| A-5.9 | state-machine | 引用定位 | 点击引用 chip → 经 `document_open_view` 打开源文档并定位 locator；未知锚点 → 顶部 + 提示出现数 = 1 | #2923 对账 #17 / §8.3 |
| A-5.10 | exact | 单源隔离 | 单源作用域下引用 chip 的 `sourceId` 去重数 = 1 | #2923 对账 #22 / §8.3 |

## R-6 整合验收

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 全链 e2e 覆盖 | 跨票 e2e 覆盖「添加源 → 索引 → 资料树 → 源内搜索 → 问答 → 引用定位 → 归档 / 移除」链路，缺失节点数 = 0 | #2923 对账 #22 / 6.1 |
| A-6.2 | exact | state-coverage 汇总 | ui-surface 票 `.artifacts/<票号>/state-coverage.json` 存在且每份 ≥4 态 | #2923 对账 #22 / 6.1 |
| A-6.3 | exact | QG-6 集成 checkpoint | 6.1 记录含「合并当前 main → 构建 → 浏览器打开一次 → 用户现在能看到什么」条目数 ≥1 | #2923 对账 #22 / D14 |
| A-6.4 | exact | 真机确认清单 | 6.1 交付说明含「需真机确认」标注项（WKWebView 字体 / 焦点 / 滚动 / 悬停） | #2923 对账 #22 / D14 |
