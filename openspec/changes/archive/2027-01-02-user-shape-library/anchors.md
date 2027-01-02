# 验收锚点 — user-shape-library

> 无原型 change；锚点来源为 changе 设计决策（design.md D1–D6）与规格验收场景。

## R-1 用户图形库数据面与 AI 工具（design D1–D3 D6）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | AI 添加/列出/删除自定义图形 | `shape_library_add` 添加合法 SVG 后 `shape_library_list` 含该 id/label/palettes；`user/shape-library.json` 含该条目；`shape_library_remove` 后清单与文件不再含该 id；写前快照目录新增文件 | 决策:D1,D3,D6 |
| A-1.2 | exact | 内置品牌隐藏与恢复 | 对内置 id 调 `shape_library_remove` 后仅 `hiddenBuiltins` 增加该 id（内置资源文件 sha256 不变）；`shape_library_restore` 带 id 移出；无 id 清空用户库；带 snapshot 还原 | 决策:D1,D3,D6 |
| A-1.3 | state-machine | SVG 安全校验与限制 | 含 `<script>`、`onload=`、`href="https://..."`、`<foreignObject>` 或 >48KB 的 SVG 被拒；非法 id/label/palettes/未知内置 id 被拒；被拒后 `user/shape-library.json` 字节不变且无新快照 | 决策:D2 |

## R-2 drawio 用户图形库合并与热刷新（design D4）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 两套品牌 palette 合并用户库与隐藏内置 | 用户库含自定义 `my-icon`（palettes 含 logos/icons）且 `hiddenBuiltins` 含 `wechat` 时：展开网页徽标/网页图标各出现 `my-icon` 条目（aria-label=label，name 含 id），wechat 从两栏消失；内置总数 206 减 1 加 1；自定义 SVG 图片加载成功 | 决策:D4 |
| A-2.2 | state-machine | 图形库变更热刷新 | 编辑器已打开时通过宿主消息/事件更新用户库（新增或隐藏）：两个 palette 刷新反映变更，画布文档节点/内容保持不变（不丢失未保存编辑） | 决策:D4 |

## R-3 设置页「图形库」管理入口（design D5）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 设置页可增删/隐藏/恢复 | 打开设置「图形库」：能看到并添加自定义 SVG（选择文件/名称/ID/显示位置）、删除自定义项；可搜索并隐藏/恢复内置品牌；恢复默认清空自定义与隐藏；操作后命令调用与 UI 列表更新一致 | 决策:D5 |

## R-4 内置品牌补充、Orca 修复与版权口径（补充反馈）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 内置品牌扩充至 226 且含中国热门品牌 | `shape-library-builtins.json` 与 drawio 两套品牌库各 226 个品牌；aria-label 含 携程/搜狗/月之暗面/魔搭社区/大疆/影石/OPPO/vivo/一加/魅族/联想/荣耀/米哈游/速卖通/Ant Design/Dify/扣子/LM Studio/n8n/vLLM | 一手观察:补充反馈;决策:D7 |
| A-4.2 | exact | Orca 图标非空 | `resources/brands/orca.svg` 与 `brand-icons/orca.svg` 的 path `d` 非 `path1` 且为完整鲸鱼路径（`d="m ...`），浏览器加载 naturalWidth > 0 | 一手观察:补充反馈;决策:D7 |
| A-4.3 | exact | 版权来源与排序暂停 | 资产来源仅 simple-icons CC0 / Pi MIT / Orca MIT；本 change 未调整品牌排序（顺序与改动前一致，新增项追加） | 一手观察:补充反馈;决策:D7 |
