# 验收锚点 — editor-surface-batch28

锚点来源：spec issue #2046（2026-12-03 用户确认记录）+ 现状一手观察（`OutlineMenu.tsx:218/675/718` / `outlineResize.ts:26` / `SearchReplacePanel.tsx:937/1033` / `search-float.css:23` / `config.rs` 持久化链路）+ `design.md` D1–D3。R-1…R-3 对应 3 条需求（#1 折叠 / #2 大纲尺寸 / #3 搜索宽度）；kind 仅取 exact / state-machine（本批无 perceptual，无 baseline 图）。

## R-1 大纲层级折叠（#1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | hover 有子级的标题层级徽标（如 H2）时徽标切换为折叠箭头 ▼ | '徽标文本/图标变为 ▼（或 data-collapsed 标记）' | issue#2046 |
| A-1.2 | exact | 无子级的标题不显示折叠箭头 | '无子级项无箭头节点' | issue#2046 |
| A-1.3 | state-machine | 点击折叠箭头后该标题的子级被隐藏 | '子级节点数 = 0' | issue#2046 |
| A-1.4 | state-machine | 再次点击展开恢复 | '子级节点数恢复为原值' | issue#2046 |
| A-1.5 | state-machine | 折叠态不持久：重开面板恢复全展开 | '重开后全部子级节点可见' | issue#2046 |
| A-1.6 | exact | 折叠仅作用于列表层，文档正文未被修改 | '文档正文文本严格相等' | issue#2046 |
| A-1.7 | state-machine | 当前标题落在隐藏子级时列表跟随定位到最近可见祖先 | '跟随高亮项为可见祖先且在列表可视区内' | spec:capture:D-1 |

## R-2 大纲尺寸持久化（#2）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 拖宽 / 拖高后关闭重开，面板宽度沿用保存值（非默认 240） | '宽度 = 保存值（±2px）' | issue#2046 |
| A-2.2 | state-machine | 重开后高度上限沿用保存值（非默认 420） | 'max-height = 保存上限' | issue#2046 |
| A-2.3 | state-machine | 内容不足保存上限时面板高度自动收缩 | '面板高度 = 内容高（< 上限）' | issue#2046 |
| A-2.4 | state-machine | 窗格变矮时面板高度收缩到窗格可用高，不溢出 | '面板底缘 ≤ 窗格底缘' | spec:capture:D-1 |
| A-2.5 | exact | 缺省配置（老用户无此键）回落默认 240 / 420，行为与现状一致 | '宽度 = 240 且上限 = 420' | spec:capture:D-1 |
| A-2.6 | exact | 越界配置值被拒绝且零写盘 | 'validate_config 拒绝；user 层字节不变' | spec:capture:D-1 |

## R-3 搜索浮窗宽度持久化（#3）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 拖宽到 420 后关闭重开，浮窗宽度 = 420（非默认 300） | '宽度 = 420（±2px，受可用宽钳制）' | issue#2046 |
| A-3.2 | state-machine | 窄窗打开浮窗宽度受可用宽钳制，不横向溢出 | '浮窗宽度 ≤ 可用宽 - 边距；页面横向溢出 = 0' | spec:search-replace-float:S-1 |
| A-3.3 | exact | 高度仍内容驱动（#1992 语义不变） | '空查询面板高度 < 有结果时高度' | spec:search-replace-float:S-3 |
| A-3.4 | exact | 重开浮窗仍清关键词（#1994 语义不变） | '重开后输入框为空、结果区 0 节点' | spec:search-replace-float:S-4 |
| A-3.5 | exact | 缺省配置回落默认 300，行为与现状一致 | '宽度 = min(300, 可用宽 - 48)' | spec:search-replace-float:S-1 |
| A-3.6 | exact | 越界配置值被拒绝且零写盘 | 'validate_config 拒绝；user 层字节不变' | spec:search-replace-float:S-1 |
