# 验收锚点 — command-catalog-v1

锚点来源：malleability 计划 §B3/M1/M2；spec issue；一手实测（35 菜单项 / 33 action / 12 工具条项 / 7 面 / #849）。R-1…R-4 对应 tasks.md 1.1/1.2/2.1/2.2 与 spec delta CMD-1…CMD-3。本 change 无 prototype PNG，故不含 `perceptual` 锚点。

## R-1 命令目录单一来源（CMD-1 / 任务 1.1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 默认菜单非 preset action 未登记数 | 0 | 实测 35 项 / 33 action |
| A-1.2 | exact | 目录 id 重复数 | 0 | 方案 D1 |
| A-1.3 | exact | 未登记 action 被拒用例数 | 1 | 方案 D2 |
| A-1.4 | exact | 默认菜单项数（迁移后） | 35 | 实测 menus.default.json |

## R-2 声明式命令执行（CMD-2 / 任务 1.2）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 工具条「插入片段」按钮数 | 1 | 方案 D3 |
| A-2.2 | state-machine | 未知命令执行后文档变更数 | 0 | 方案 D3 |
| A-2.3 | exact | 既有格式命令工具条保留数 | 12 | 实测 html-toolbar 12 项 |

## R-3 list_data_surfaces（CMD-3 / 任务 2.1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 工具返回面数 | 7 | 实测 SURFACES 7 行 |
| A-3.2 | exact | 每面字段数（id/path/shape/merge/writable/schemaVersion/example） | 7 | 方案 D4 |
| A-3.3 | exact | 未知面 id 拒绝用例数 | 1 | 方案 D4 |

## R-4 prompt 注入（CMD-3 / 任务 2.2）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | system prompt 含面 id 数 | 7 | 方案 D5 |
| A-4.2 | exact | 本地备注「不覆盖系统指令」标注数 | 1 | 方案 D5 |
| A-4.3 | exact | 无 SKILL.local.md 时构建失败数 | 0 | 方案 D5 |
