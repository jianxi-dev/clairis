# 验收锚点 — drawio-sidebar-navigation

> 无原型 change；来源为用户一手反馈截图与显式设计决策（design D1–D6）。

## R-1 磁贴分类导航（design D6）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 默认显示 2 列分类磁贴 | 打开编辑态：侧栏 `.biaoyue-cat-tiles` 可见，网格列数 = 2，磁贴数 ≥ 8（默认 9 个可见分类）；每个磁贴含首字徽标 + 分类名；标题含父级的小字（如 标识 / 自然 显示 标识 + 自然） | 决策:D6;一手观察:反馈#6 |
| A-1.2 | state-machine | 点击磁贴展开单分类并返回 | 点击「基本」磁贴后：磁贴隐藏；分类栏显示「全部分类」+「基本」；仅「基本」palette 可见且其形状条目已展开；点击「全部分类」回磁贴视图 | 决策:D6;一手观察:反馈#6 |

## R-2 吸顶搜索、三图标与底栏移除（design D4）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 搜索框吸顶常驻 | 侧栏滚动超过 400px 后搜索输入框 `getBoundingClientRect().top` 仍等于侧栏顶部（差 ≤1px）且可见；输入「矩形」显示搜索结果，清空后恢复先前磁贴/分类视图 | 决策:D4;一手观察:反馈#4 |
| A-2.2 | state-machine | 三图标与底部按钮移除 | 搜索框右侧存在 3 个图标按钮（title 折叠所有/展开所有/更多图形）；底部 `.geSidebarFooter` 不存在；点击更多图形打开图形库弹窗；折叠所有/展开所有在分类视图切换 active palette 内容显隐 | 决策:D4;一手观察:反馈#4 |

## R-3 按钮颜色、旧版清理、翻译与品牌去重（design D1/D2/D3/D5）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 主按钮文字深浅色自适应 | 浅色/深色主题下 `.gePrimaryBtn` 计算 `color` 等于应用 `--app-on-accent`（或高对比白/深色），搜索「矩形」出现更多结果按钮不为深蓝字紫底 | 决策:D5;一手观察:反馈#5 |
| A-3.2 | exact | 标识分类全中文 | 加载标识 palette：标题含 标识 / 自然、标识 / 科学；可见分类标题不含英文 Nature/Science/Sports 等残留 | 决策:D1;一手观察:反馈#1 |
| A-3.3 | state-machine | 旧版/停用清理 | 更多图形弹窗与侧栏不出现 旧版艾特莱森、(已停用) AWS、旧版思杰；gcp2 调色板不出现 legacy cloud 图形（aria-label 无 旧版云/legacy） | 决策:D3;一手观察:反馈#3 |
| A-3.4 | exact | 品牌库互补去重 + WorkBuddy 等新增 | 网页徽标与网页图标标签集合交集为空；总数 237；网页徽标含 WorkBuddy/微信/抖音/Google/OpenAI/DeepSeek；网页图标含 OpenCode/Pi/Orca/CodeBuddy/Replit/v0/NotebookLM/Framer/Arc/Zen Browser/Vivaldi/GitHub Actions/Jupyter/Kaggle；无 Windows；两库分别有彩色徽标/透明图标资源 | 决策:D2;一手观察:反馈#2 |
