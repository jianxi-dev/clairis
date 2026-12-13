# 架构决策记录（architecture/decisions）

## 职责

存放 Biaoyue 的 **ADR（Architecture Decision Records）**：记录每个重要架构决策的背景、决定、后果与状态。这是“历史调查 / 为什么当初这么决定”类任务的首选入口之一。

## 不放在这里

- 当前架构现状总览 → `docs/architecture/overview.md`（将由后续任务创建）
- 产品方向 → `docs/product/`
- 已批准设计 → `docs/design/approved/`

## 进入条件

- 采用四位十进制编号（`0001`、`0002` …），**编号不回收**。
- 每条 ADR 保留 `context` / `decision` / `consequences` / `status` / `date`。
- 旧决定发生改变时，**只新增一条 superseding ADR**，不改写旧 ADR 正文。
- 新增文档须带 frontmatter（`title` / `type: adr` / `status` / `last_updated`），规范见 `../../GOVERNANCE.md`。

## 当前 ADR 索引（0001–0013）

| # | 决策 | 状态 |
|---|---|---|
| 0001 | 阅读/编辑分离（双渲染管线） | accepted |
| 0002 | 模式切换用 CSS display 非 remount | accepted |
| 0003 | store→CM6 同步 debounce 300ms | accepted |
| 0004 | store 存纯文本，不存编辑器对象 | accepted |
| 0005 | API key 只存 OS keyring | accepted |
| 0006 | 配置三层与快照回滚 | accepted |
| 0007 | 生成物=编译产物，源 md 唯一事实源 | accepted |
| 0008 | AI 入口分期与语音第二输入源 | accepted |
| 0009 | 可折叠阅读空间取代无侧栏 | accepted |
| 0010 | HTML 可视化编辑以 content 为唯一真相 | accepted |
| 0011 | 场景化外壳与 Pane 递归树取代旧扁平分屏 | accepted |
| 0012 | 编辑器撤销历史边界三原则 | accepted |
| 0013 | 插件沙箱独立信任域与 JSON 声明式动作配方 | accepted |

## 权威级别

已接受的 ADR / 架构现状在权威优先级矩阵中位于第 3 层，高于已批准设计、产品方向与研究历史。**仅 `accepted` 状态的 ADR 参与实现裁定**；被 superseded 的 ADR 转为历史调查用途。
