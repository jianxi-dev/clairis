# 已批准设计（design/approved）

## 职责

存放**已批准、当前生效**的设计成果：界面设计、交互流程、设计体系落地说明。这是"设计体验"类任务的首选入口。

## 不放在这里

- 探索中的草图、比稿、未定案版本 → `docs/design/explorations/`
- 可验收的功能行为定义 → `openspec/specs/`（设计稿是 supporting，不是 requirement）
- 已废弃或被取代的旧设计 → `docs/archive/YYYY/`

## 进入条件

- 设计已获批准（status 为 `accepted` 或 `implemented`）。
- 探索稿在定案前不得直接进入本目录。
- 新增文档须带 frontmatter（`title` / `type: design` / `status` / `last_updated`），规范见 `../../GOVERNANCE.md`。

## 当前状态：10 个已批准 feature

**截至 2026-11-01，本目录包含 10 个已批准设计。**

| Feature | 批准设计 | 行为规格（canonical） | 需求编号 |
| --- | --- | --- | --- |
| 沉浸阅读 | [immersive-reading/spec.md](./immersive-reading/spec.md) | `openspec/specs/reading/spec.md` | A-5 |
| 字号缩放 | [font-size-scaling/spec.md](./font-size-scaling/spec.md) | `openspec/specs/reading/spec.md` | A-6 |
| 阅读进度 | [reading-progress/spec.md](./reading-progress/spec.md) | `openspec/specs/reading/spec.md` | A-9 |
| 空状态 | [empty-state/spec.md](./empty-state/spec.md) | `openspec/specs/application-shell/spec.md` | B-1/B-2/B-4/B-5 |
| 无侧栏导航 | [navigation/spec.md](./navigation/spec.md) | `openspec/specs/navigation/spec.md` | B-3/B-6/B-7/B-8 |
| 大纲 + Quick Capture | [outline-quick-capture/spec.md](./outline-quick-capture/spec.md) | `openspec/specs/capture/spec.md` | D-1..D-14 |
| 界面布局 | [shell-ui/spec.md](./shell-ui/spec.md) | `openspec/specs/application-shell/spec.md` | G-1..G-5 |
| 阅读排版 | [reader-typography/spec.md](./reader-typography/spec.md) | 阅读排版设计系统（实现见 `src/styles/tokens.css`、`src/styles/reader.css`、`src/renderers/`） | — |
| 视频播放器增强 | [video-player/spec.md](./video-player/spec.md) | 待同步 `openspec/specs/`（实施中） | — |
| 门户与布局 | [layout-portal/spec.md](./layout-portal/spec.md) | `openspec/specs/navigation/spec.md` | 布局规格 v1.0（12 条验收） |

批准依据：`docs/MVP-需求跟踪表.md`「已落地为」列明确引用。行为规格的真相源始终是 `openspec/specs/`。

## 实现落点偏离（勘误索引）

已批准设计稿受治理 §2.3 保护（`accepted` 不可原地改写），实现期与设计稿不一致的落点在此登记，裁定以更高层为准：

| 设计稿条目 | 设计稿写法 | 实际落点 | 裁定依据 |
| --- | --- | --- | --- |
| [layout-portal/spec.md](./layout-portal/spec.md) §13 / D11 | `$APPCONFIG/user/views/rail.json` / `grid.json` / `preview.json` + 布局树文件 | `user/settings.json` 的 `railViewSpec` / `previewSettings` / `aiViewSpec` / `paneLayout` 四字段；**三个 views 文件从未实现** | [ADR 0011](../../architecture/decisions/0011-scenario-shell-and-pane-tree.md)（第 3 层）与 [overview §7](../../architecture/overview.md) 覆盖第 4 层设计稿；勘误记录见 `docs/research/technical/data-fileization-omarchy-inventory.md`（2026-11-10） |
| [layout-portal/spec.md](./layout-portal/spec.md) §4 | 阅读空间三态：折叠（12px 边缘条 + 徽标 + chevron）/ 悬停浮层（240px，absolute 覆盖）/ 钉住（240px，flex 常驻） | **显示 / 隐藏两态**：显示 280px flex 常驻、隐藏不占宽度；`rail-edge` 边缘条与 hover 唤出已删（e2e 断言 `rail-edge` 计数为 0） | change `viewer-document-foundations` delta `openspec/changes/viewer-document-foundations/specs/navigation/spec.md`（阅读空间竖排栏）+ [spec issue #2760](https://github.com/jianxi-dev/clairis/issues/2760) |
| [layout-portal/spec.md](./layout-portal/spec.md) §7 | AI 双形态：顶栏星芒唯一常驻入口 / 小窗 285×260 / 嵌入窗格 | shell 层已改为**标题栏红绿灯右侧左栏图标 `panelLeft` + 窗格最右全局唯一右栏图标 `panelRight`**（小窗 / 停靠的会话模型归 `agent-citations-suggestions`） | change `viewer-document-foundations` delta `openspec/changes/viewer-document-foundations/specs/navigation/spec.md`（左右栏切换图标）+ `openspec/changes/viewer-document-foundations/specs/application-shell/spec.md`（标题栏面板切换图标） |
| [layout-portal/spec.md](./layout-portal/spec.md) §11 | 快捷键家族：`⌘\` 阅读空间展开/收起、`⌘⇧X` 固定隐藏、`⌘⌥\` 固定/悬停 | `⌘\` **保持**显示/隐藏切换；`⌘⌥\` 与 `⌘⇧X` **废弃**（语义随 hover 取消而失效）；`⌘⇧A` 由 AI 小窗改为切换右侧 Agent 边栏 | change `viewer-document-foundations` delta `openspec/changes/viewer-document-foundations/specs/navigation/spec.md` + `src/lib/shortcuts.ts`（`global-reading-rail` / `global-rail-pin` 条目） |
| [layout-portal/spec.md](./layout-portal/spec.md) §4 | 阅读空间三态：折叠（12px 边缘条 + 徽标 + chevron）/ 悬停浮层（240px，absolute 覆盖）/ 钉住（240px，flex 常驻） | 两态之上追加：**隐藏态入口悬停浮层唤出**（dwell 90ms / 宽限收起 120ms，浮层瞬态固定 280px、不挤压正文）+ **分隔线拖拽收起**（显示态向左拖至 <240px 松手 → 收起为隐藏态，宽度记忆保留；≥240px 松手保持显示并持久化；拖动中不实时收起） | change `rail-hover-overlay` delta `openspec/changes/rail-hover-overlay/specs/navigation/spec.md`（阅读空间竖排栏 / 左侧栏悬停浮层）+ [spec issue #2821](https://github.com/jianxi-dev/clairis/issues/2821) |
| [layout-portal/spec.md](./layout-portal/spec.md) §9.1 / §11 | AI 双形态：顶栏星芒唯一常驻入口 / 小窗 285×260 / 嵌入窗格（分栏树停靠 leaf）；`⌘⇧A` 切 AI 小窗 / 停靠窗格 | 右侧 Agent 边栏为唯一常驻宿主（全局栏，非窗格 leaf）：多会话 / 任务、上下文 chip、引用 chip、Pending Suggestion / 确认卡、历史 / 会话恢复（`user-state/sessions/`）；`⌘⇧A` 与右栏 `panelRight` 图标切换边栏；Esc 顺序：快捷键总览 → 确认卡 → `⌘K` 浮层 → 右侧栏收起（保留会话）→ 全屏 → 沉浸；旧 `AiBubble` / `AiDockedPane` / 状态栏星芒已移除；宽度 360px（280–560 可拖拽，见 `docs/design/system/spec.md` §7.9） | change `agent-citations-suggestions` delta `openspec/changes/agent-citations-suggestions/specs/{ai-entry,navigation}/spec.md` + [spec issue #2855](https://github.com/jianxi-dev/clairis/issues/2855) |
| [layout-portal/spec.md](./layout-portal/spec.md) §4 | 阅读空间竖排栏：段为 现在 / 置顶 / 最近 / 分类；无数据源概念 | 左栏升级为**数据源文档浏览栏**：顶部源切换条（当前源名 + 状态点 + 下拉）/ 有 source 时段 = 资料（默认）/ 最近 / 收藏 / 分类（无「现在」），资料 = 当前源目录树（首层自动展开、深层懒加载）/ 源内搜索跟随当前 source / 窗口内宽 ≥960px 且有 source 或首次进入工作区时默认显示，窄窗自动折叠；宽度沿用既有钉住 280px（240–360） | change `data-sources-local-index` delta `openspec/changes/data-sources-local-index/specs/navigation/spec.md`（数据源文档浏览栏）+ [spec issue #2923](https://github.com/jianxi-dev/clairis/issues/2923) |
| [layout-portal/spec.md](./layout-portal/spec.md) §13 | 视图规格字段存于 `$APPCONFIG/user/views/rail.json` / `grid.json` / `preview.json` | 数据源配置存 `user/sources.json`（`schemaVersion=1`，原子写 + 写前快照）；目录树展开态按源持久化 `localStorage["biaoyue.railTree.<sourceId>"]`；左栏隐藏记忆 `localStorage["biaoyue.railHidden"]`；旧 views json 勘误（见上）仍成立 | change `data-sources-local-index` delta `openspec/changes/data-sources-local-index/specs/navigation/spec.md`（数据源文档浏览栏）+ [spec issue #2923](https://github.com/jianxi-dev/clairis/issues/2923) |

## 权威级别

已批准设计在权威优先级矩阵中位于第 4 层。**creative / 设计表现内容不得自动升级为 canonical requirement**；功能行为的真相源始终是 `openspec/specs/`。
