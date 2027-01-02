## ADDED Requirements

### Requirement: drawio 左侧图形栏分类导航与搜索

drawio 左侧图形栏 SHALL 提供磁贴式分类导航、吸顶搜索与快捷操作、按钮深浅色自适应，并清理旧版/停用分类与重复品牌。默认显示当前可见分类的 2 列磁贴；点击磁贴 SHALL 以瀑布样式展开该分类并可返回全部分类；搜索框 SHALL 在滚动时保持吸顶可见并展示搜索结果；搜索框右侧 SHALL 提供折叠所有、展开所有、更多图形三个图标按钮；底部更多图形按钮 SHALL 不显示；主按钮文字 SHALL 在浅/深主题下保持足够对比度；品牌库 SHALL 拆分为网页徽标与网页图标两套互补且不重复的集合，并包含 WorkBuddy 等当前热门工具；旧版/停用分类与图形 SHALL NOT 显示。

#### Scenario: 分类磁贴与展开

- **WHEN** 用户打开 drawio 编辑器侧栏
- **THEN** 默认 SHALL 显示 2 列分类磁贴（每磁贴含首字徽标与分类名，多级分类显示父级小字）；点击某磁贴 SHALL 进入该分类瀑布展开视图并显示「全部分类」返回；点击返回 SHALL 回到磁贴视图

#### Scenario: 吸顶搜索与三图标

- **WHEN** 用户在侧栏滚动图形列表或输入搜索词
- **THEN** 搜索框 SHALL 始终吸顶可见；输入时 SHALL 显示搜索结果并隐藏磁贴/分类栏，清空后恢复；搜索框右侧 SHALL 有折叠所有、展开所有、更多图形三个图标；折叠/展开所有 SHALL 作用于当前可见分类；更多图形 SHALL 打开更多图形弹窗；底部「更多图形」按钮 SHALL NOT 存在

#### Scenario: 主按钮深浅色对比

- **WHEN** 应用处于浅色或深色主题
- **THEN** 更多结果/更多图形等主按钮文字颜色 SHALL 取主题 on-accent 颜色，与按钮背景对比度足够（不出现深蓝字紫底）

#### Scenario: 品牌库去重与热门补充

- **WHEN** 用户展开网页徽标或网页图标
- **THEN** 两个库 SHALL 互补不重叠（同一内置品牌只出现于一个库）；Windows 重复项已移除；WorkBuddy、CodeBuddy、Replit、v0、NotebookLM、Framer、Arc、Zen Browser、Vivaldi、GitHub Actions、Jupyter、Kaggle 等 SHALL 可检索显示；品牌总数 237；来源仅 CC0 或自绘原创

#### Scenario: 标识分类中文与旧版清理

- **WHEN** 用户查看标识分类或更多图形窗口
- **THEN** 标识分类标题 SHALL 全部中文（如 标识 / 自然、标识 / 科学）；标题或 id 含旧版/已停用/legacy/deprecated/obsolete 的分类及同标记图形 SHALL NOT 显示
