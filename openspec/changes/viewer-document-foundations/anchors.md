# 验收锚点 — viewer-document-foundations

锚点来源：spec issue #2760（需求定义与对账锚点）、输入对账表 19 条、定稿设计文档 `docs/design/explorations/format-viewers-and-document-agent-strategy.md`（§3/§4/§5.1.1/§5.1.2）、six spec delta 的 Scenario 口径、`design.md` D1–D8、以及一手观察（`docs/requirements/viewer-document-foundations/input-package.md` 的 `file:line`）。R-1…R-11 对应 `tasks.md` 1.1–5.3。

本 change 无原型（无 `baseline/*.png`），锚点来源为显式决策与一手观察，全部走 `exact` / `state-machine`，无 `perceptual` 锚点（故不建 `baseline/` 目录）。断言值取自 spec delta 的 SHALL 口径（`280px`、`0`、`3`、`6`、`2`）、设计系统条款（`design-system:§2`）、结构名（`revision` 的 sha256、`DOC_EXTENSIONS`、`FileTypeKind`、`RAIL_KIND_ORDER`）。

## R-1 左栏两态

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 栏显示态点图标或按 ⌘\ → 收起隐藏且正文满宽；再切回恢复显示、宽度为记忆值 | 显示→隐藏→显示 往返；隐藏态正文宽度增量 > 0 | spec delta 阅读空间竖排栏 Scenario 两态切换 / design D4 |
| A-1.2 | exact | 栏隐藏态指针移到窗口左缘后的自动展开次数 | 0 | spec delta 阅读空间竖排栏 Scenario 无 hover 唤出与边缘条 / design D4 |
| A-1.3 | exact | 栏隐藏态渲染的 12px 边缘条元素数 | 0 | spec delta 阅读空间竖排栏 Scenario 无 hover 唤出与边缘条 |
| A-1.4 | exact | 首次进入工作区时栏宽度 | 280px | spec delta 阅读空间竖排栏 Scenario 默认宽度 / design D4 |
| A-1.5 | state-machine | 旧持久值 `hover` 被读时的归一结果 | hover → collapsed | design Migration Plan |

## R-2 左右栏切换图标

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 点击标题栏左侧「左边栏」图标 → 栏显示/隐藏切换且图标反映当前态 | 点击 1 次 → 切换 1 次；图标态变化 > 0 | spec delta 左右栏切换图标 Scenario 左栏图标切换 |
| A-2.2 | exact | 多 pane 布局下「右边栏」图标出现数 | 1 | spec delta 左右栏切换图标 Scenario 右栏图标唯一且稳定 |
| A-2.3 | exact | 「左边栏」图标与红绿灯、页签的重叠面积 | 0 | spec delta 标题栏面板切换图标 Scenario 图标不与红绿灯重叠 |

## R-3 临时文档句柄与只读边界

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 打开文件后签发的临时句柄含 canonical 路径 + 文件身份 + 内容 revision（sha256） | revision 匹配 ^[0-9a-f]{64}$ | spec delta 临时文档句柄与只读边界 / design D1 |
| A-3.2 | exact | 经服务读取允许根之外路径的结果 | 拒绝（错误），读取 0 字节 | spec delta 文档读取路径安全 Scenario 符号链接逃逸被拒 |
| A-3.3 | exact | 本 change 新增/修改的智能代码调用任意路径命令的次数 | 0 | spec delta 临时文档句柄与只读边界 Scenario 新代码不复用任意路径命令 |

## R-4 派生索引与用户状态分层

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 触发「清派生索引」后用户状态（建议/证据/数据源配置）保持不变 | 清索引后用户状态逐字节不变（差异字节数 = 0） | spec delta 派生索引与用户状态分层 Scenario 清索引不删用户状态 |
| A-4.2 | exact | 「清数据」入口区分的作用域数 | 3 | design D2 |

## R-5 SourceRef 结构契约

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | SourceRef 序列化字段名与前端 TS 接口字段名的差异数 | 0 | spec delta SourceRef 统一结构契约 Scenario 字段名前后端一致 |
| A-5.2 | exact | SourceRef 字段集 | 含 sourceId/docKey/kind/title/locator/quote/revision/capturedAt 共 8 项 | spec delta SourceRef 统一结构契约 |

## R-6 只读 view 样式隔离与内容安全

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | state-machine | 打开多列 xlsx → 表格列并排（非单列竖排）、可横向滚动 | 并排列数 >= 2；表格列宽之和 > 视口宽时出现横向滚动 | spec delta 只读格式查看的样式隔离 Scenario Excel 横向排布 |
| A-6.2 | exact | 六个只读 view 根 class 与 Markdown 预览通用排版类（`.preview-content`）的重合数 | 0 | spec delta 只读格式查看的样式隔离 Scenario 独立作用域不污染 Markdown |
| A-6.3 | exact | docx 含远程图片/字体引用时发起的远程请求数 | 0 | spec delta 只读 view 内容安全边界 Scenario 远程资源被阻断 |

## R-7 docx 宏检测

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | 打开含 `word/vbaProject.bin` 的 docx 的结果 | 拒绝次数 = 1（返回错误），纯文本渲染次数 = 0 | spec delta docx 宏检测 Scenario 含宏 docx 被拒 / 一手观察 docx_viewer.rs:81 |

## R-8 Office 文档在文件面可见

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | `FileTypeKind` 中 docx/xlsx/pptx 出现数 | 3 | spec delta Office 文档在文件面可见 / 一手观察 fileType.ts:10 |
| A-8.2 | exact | `DOC_EXTENSIONS` 中 xlsx/pptx 出现数 | 2 | spec delta Office 文档在文件面可见 / 一手观察 file.rs:27 |
| A-8.3 | state-machine | 工作区存在 .xlsx 时最近扫描/检索命中 | 命中数 >= 1 | spec delta Office 文档在文件面可见 Scenario xlsx/pptx 进入最近与检索 |
| A-8.4 | exact | 阅读空间「分类」chips 中 xlsx 芯片出现数 | 1 | spec delta 阅读空间竖排栏 Scenario 分类过滤含 Office |

## R-9 只读 view e2e 与夹具

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-9.1 | exact | `e2e/fixtures/` 下六格式样本文本件数 | 6 | tasks 5.1 |
| A-9.2 | state-machine | 六格式各自「打开 → 渲染 → 损坏 → 不可保存」状态往返 | 6 格式全部通过 | tasks 5.1 / spec delta 只读格式查看的样式隔离 |

## R-10 第三方渲染依赖审计

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-10.1 | exact | 依赖审计账覆盖的现有渲染/解析依赖条目数 | >= 6（六格式各一） | tasks 5.2 |

## R-11 规格同步

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-11.1 | exact | `docs/design/approved/layout-portal/spec.md` §4 阅读空间态数 | 2 | tasks 5.3 |
| A-11.2 | exact | `docs/design/system/spec.md` 含 Office 类型色/图标条款数 | >= 1 | tasks 5.3 / design-system:§2 |
