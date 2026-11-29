# 验收锚点 — surface-migration-batch2-v1

锚点来源：#1780 输入对账确认「M4 全做，其他默认」；计划 `docs/delivery/plans/malleability-delivery-plan.md` §3 M3/M4/M5；规格 delta `data-surfaces` DS-12/DS-13/DS-14、`navigation` 快捷键家族、`file-management` C-4；一手证据见 `docs/requirements/surface-migration-batch2-v1/input-package.md`。

## R-1 键位面唯一真相源

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 62 条默认键位由数据面提供 | `keybindings` 面返回 62 项，id 集合与迁移前 `SHORTCUTS` 逐条相等（含 global-quick-open） | 计划 §3 M4 / 实测 src/lib/shortcuts.ts:68 |
| A-1.2 | state-machine | 显示与派发同源 | 改 `global-quick-open` 的 label 为「测试打开」后，`?` 总览与菜单 tooltip 显示「测试打开」，旧 label 出现 0 次 | #1780 / DS-12 |

## R-2 重映射生效并重启保持

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 改文件重映射生效 | 把 `global-doc-property-toggle` 从 `⌘⇧Y` 改为 `⌘⇧U` 后：`⌘⇧U` 切换属性面板，`⌘⇧Y` 触发 0 次；重启后仍为 `⌘⇧U` | #1780 / DS-12 |
| A-2.2 | exact | 默认键位组合不变 | 未改文件时 62 条键位串与迁移前逐条相等（如 global-quick-open=`⌘P`、file-save=`⌘S`、media-mute=`M`） | navigation 快捷键家族 |

## R-3 冲突拒绝与半生效回滚

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 冲突键被拒 | 把 2 个全局项都设为 `⌘⇧Y` 后，后写入项被过滤并出现 1 条告警，先写入项仍由 `⌘⇧Y` 触发 | #1780 / DS-12 |
| A-3.2 | state-machine | 半生效整体回滚 | 注入 1 条无法注册的键位后，全部绑定回到上一份可用表：`⌘K` 仍打开 AI 浮层，坏键位不生效且出现告警 | design D4 |

## R-4 全端可重映射

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 网格键可重映射 | 把 `nav-vertical` 改为 `n/m` 后，网格里 `n` 下移、`m` 上移，`j/k` 移动选中 0 次 | 实测 GridView.tsx:354 |
| A-4.2 | state-machine | 媒体键可重映射 | 把 `media-mute` 改为 `Q` 后，播放器聚焦时 `Q` 静音、`M` 静音 0 次 | 实测 VideoPlayer.tsx:1156 |
| A-4.3 | state-machine | 局部键可重映射 | 把 `local-doc-menu-pick` 改为 `⌘⌥1–9` 后，文档菜单里 `⌘⌥1` 直选首项；菜单未打开时该键不抢全局 | 实测 SuggestMenu.tsx:82 |

## R-5 反棘轮门禁

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 注入违规必红 | 在扫描名单文件新增 1 段含 id+label 的菜单数组后，`check-surface-constants` 退 1 并输出该文件与行号 | 计划 §3 M3 |
| A-5.2 | exact | 基线只减不增 | 删除 1 条基线项后门禁通过；新增 1 条未登记项后退 1 | DS-14 |

## R-6 新建默认面与 C-4

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 默认只写最小 frontmatter | 未配置模板时新建文档内容只含 title/created/updated 三项 frontmatter，正文为 0 个字符 | C-4 MODIFIED |
| A-6.2 | state-machine | 文件名模式与模板生效 | `filenamePattern` 为 `笔记-{date}` 时新标题匹配该模式；`templateId` 指向 1 个模板时初始内容等于模板内容 | DS-13 |
