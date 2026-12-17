# 验收锚点 — format-fidelity-a

锚点来源：spec issue #2787（需求定义与对账锚点）、输入对账表 8 条、定稿设计文档 `docs/design/explorations/format-viewers-and-document-agent-strategy.md`（§3 / §3.1 / §9 / §16.2）、`design.md` D1–D8、spec delta 的 SHALL 口径、一手观察（`docs/requirements/format-fidelity-a/input-package.md` 的 `file:line`）。R-1…R-10 对应 `tasks.md` 任务组。

本 change 无原型（无 `baseline/*.png`），锚点来源为显式决策与一手观察，全部走 `exact` / `state-machine`，无 `perceptual` 锚点（故不建 `baseline/` 目录）。断言值取自 §16.2 契约常量（`256`、`100k`、`750ms`）、§3.1 矩阵项、spec delta 的 SHALL 口径（`0`、`1`、`Apache-2.0`）与结构名（`blockKey`、`data-biaoyue-anchor`、`46336→2026-11-10`）。

## R-1 依赖审计与 ACL

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | `docx-preview` 与 drawio `viewer.min.js` 在依赖审计规中的登记行数 | 2（license=Apache-2.0 + 版本 + sha256 + 运行时资源栏全非空） | #2771 审计规 §四栏 / design D7 |
| A-1.2 | state-machine | 引入新依赖的 PR 在审计行缺失时的合并结果 | 拒绝合并（未过审计的渲染票合并数 = 0） | #2787 对账 #1 / design D7 |
| A-1.3 | exact | 新增 Rust Tauri 命令在 `app-commands.toml` 的未登记数 | 0（`npm run acl:fix` 后 ACL 门绿） | 交接陷阱 / design D7 |

## R-2 夹具与一致性制品

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 三格式合成夹具在 `e2e/fixtures/viewers/` 的文件数 | ≥3（docx / xlsx / drawio 各 ≥1，覆盖对账 #8 形态） | #2787 对账 #8 / design D6 |
| A-2.2 | exact | xlsx 夹具覆盖 §3.1 样式矩阵项的缺失项数 | 0（列宽/行高/合并/隐藏/冻结/字体/填充/边框/对齐/wrap/旋转/数字格式/公式缓存值逐项有单元格） | §3.1 / design D6 |
| A-2.3 | exact | drawio 夹具覆盖多页 + 压缩 diagram + 官方 shape 的缺失项数 | 0 | §3 / design D6 |

## R-3 DOCX citation spike（硬门槛）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | spike 夹具（表格 / 列表 / 合并单元格三类形态）上 `data-biaoyue-anchor` 未命中块数 | 0（通过）；>0 时触发降级路径 | §9-1 / design D2 |
| A-3.2 | state-machine | spike 未过时的 DOCX 降级结果 | 走降级路径（引用 chip 承诺数 = 0；xlsx/drawio 阻塞数 = 0） | §9-1 / #2787 对账 #3 |
| A-3.3 | exact | spike「红→绿」证据在 `.artifacts/` 的落盘数 | ≥1（原始输出） | QG-5 / design D2 |

## R-4 DOCX Rust 结构锚点

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 同一 docx 解析两次的 blockKey 逐块差异数 | 0（稳定：标题路径+块序+原文 hash） | spec delta docx 受控文档节点 / design D1 |
| A-4.2 | exact | 合并单元格进入 table 节点的形式 | span 形式（colspan/rowspan 字段存在数 = 2） | spec delta docx 受控文档节点 |
| A-4.3 | exact | blockKey 元数据缺失的顶层块数 | 0 | design D1 |

## R-5 DOCX 视觉层（docx-preview）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 多级编号列表夹具的编号字形呈现 | `•` / `1.` / `1.1` 可辨识（编号元素非裸文本段落） | §3 关键验收 / spec delta docx L2 |
| A-5.2 | exact | docx 渲染期间发起的远程请求数 | 0（远程图片/字体/样式全禁） | #2787 对账 #1 / spec delta 安全边界 |
| A-5.3 | exact | 本地嵌入图（word/media）的渲染结果 | naturalWidth > 0（经受控通路显示） | #2787 对账 #4 / design D1 |
| A-5.4 | exact | 页眉页脚内容的可读呈现 | 可读项 ≥ 1 且静默丢弃数 = 0 | §3 关键验收 |

## R-6 XLSX Rust 模型扩展（§3.1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 夹具 xlsx 解析产物中样式与布局字段的缺失项数 | 0（§3.1 逐项：字体/填充/边框/对齐/wrap/旋转/数字格式/列宽/行高/合并/隐藏/冻结/公式缓存值） | §3.1 / spec delta xlsx 受控表格节点 |
| A-6.2 | exact | 公式单元格的重算次数 | 0（只呈现缓存值/原式文本） | spec delta xlsx 受控表格节点 |
| A-6.3 | exact | 日期序列号换算断言 | `46336 → 2026-11-10` | §3 关键验收 |

## R-7 XLSX 虚拟网格

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | 大表滚动时视口外渲染行数 | ≤ 缓冲行数（有界视口，分块 ~256 行） | §16.2 / spec delta xlsx L2 |
| A-7.2 | exact | 列宽渲染与原文件的像素偏差 | ≤ 1px | §3 关键验收 / design D4 |
| A-7.3 | state-machine | 单次区间单元格 > 100k 的打开结果 | 整体失败（错误态出现 = 1；纯文本降级 = 0） | §16.2 / spec delta xlsx L2 |
| A-7.4 | exact | 冻结行/列在滚动往返后视口内的常驻 | 滚动往返后冻结区可见性翻转次数 = 0 | spec delta xlsx L2 |

## R-8 DRAWIO Rust 多页解码

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 多页夹具（含压缩 diagram）解码后的丢页数 | 0（页清单数 == 夹具页数，压缩页解码出 cell 结构） | spec delta drawio 受控图节点 / design D5 |

## R-9 DRAWIO 官方 viewer 沙箱

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-9.1 | exact | drawio 渲染发起的远程请求数 | 0（本地打包 viewer，离线渲染） | §3 离线判定门 / spec delta drawio 官方渲染 |
| A-9.2 | state-machine | 页切换后的画布内容 | 切页 → 画布呈现对应页内容（往返可恢复） | spec delta drawio 官方渲染 |
| A-9.3 | exact | 自研 SVG 渲染路径的存活数 | 0（官方 viewer 为唯一 drawio 渲染路径） | #2787 对账 #7 |
| A-9.4 | exact | 不支持 stencil 的告警呈现 | 告警条出现 = 1 且静默丢弃 = 0 | §3 / design D5 |

## R-10 e2e 四态覆盖

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-10.1 | exact | 三格式 e2e 覆盖「打开 → 渲染 → 损坏 → 不可保存」四态的缺失态数 | 0 | #2787 Testing Decisions / design D8 |
| A-10.2 | exact | e2e 对可见性的断言方式 | 断言计算样式/几何/文本，元素存在型断言数 = 0（QG-4） | QG-4 / design D8 |
