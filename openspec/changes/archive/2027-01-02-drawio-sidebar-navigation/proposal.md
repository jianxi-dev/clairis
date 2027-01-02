# Why

drawio 左侧图形栏目前的真机反馈：

1. `标识 / Nature`、`标识 / Science` 等分类名仍是英文。
2. `网页徽标` / `网页图标` 两套品牌库内容重复（跨库重复，且含 Microsoft/Windows 同图形）；缺少 WorkBuddy 等当前热门工具。
3. 仍展示「旧版艾特莱森」「(已停用) AWS」「旧版思杰」等旧版/停用分类及 legacy 图形。
4. 搜索框随内容滚动消失；底部「更多图形」按钮占用空间；搜索框右侧缺少折叠所有/展开所有/更多图形操作。
5. 更多结果/更多图形按钮文字颜色不随深浅主题适配，紫底深蓝字对比度不足。
6. 瀑布式分类列表查找分类需要长距离滚动，需磁贴分类导航与点击展开。

# What Changes

- **分类/图形名补译**：补齐 `标识 / 自然`、`标识 / 科学` 等所有分类与图形英文残留。
- **品牌库去重与补充**：`网页徽标`（网站/社交/内容/电商/消费品牌）与 `网页图标`（AI/开发/云/系统/技术工具）拆为互补且不重叠的两套；移除重复的 Windows；新增 WorkBuddy（原创字母徽标）+ CodeBuddy、Replit、v0、NotebookLM、Framer、Arc、Zen Browser、Vivaldi、GitHub Actions、Jupyter、Kaggle 等，共 237 个品牌；仅 CC0 或自绘原创来源。
- **旧版/停用清理**：过滤 sidebar entries/More Shapes 中旧版、已停用、legacy、deprecated、obsolete 分类及同标记图形；不物理删除包资产。
- **吸顶搜索与操作图标**：搜索栏吸顶常驻并显示结果；右侧新增折叠所有/展开所有/更多图形三图标；移除底部更多图形按钮并让滚动区满高。
- **按钮深浅色自适应**：从应用主题注入 `--primary-text-color`（on-accent），`.gePrimaryBtn` 文字使用它，保证浅/深色对比度。
- **磁贴分类导航**：侧栏默认 2 列分类磁贴（首字徽标 + 主名称，多级分类显示父级小字）；点击磁贴进入单分类瀑布展开视图；顶部吸顶分类栏可「全部分类」返回；搜索时隐藏导航显示结果，清空恢复。

# Capabilities

## ADDED Requirements

- `reading`：新增「drawio 左侧图形栏分类导航与搜索」requirement（磁贴分类、吸顶搜索与三图标、旧版清理、品牌库去重/补全、按钮深浅色自适应）。

# Impact

- 静态编辑页：`public/viewers/drawio/editor/biaoyue.html`（CSS/JS 侧栏导航、翻译、品牌拆分/旧版过滤）。
- 主题桥：`src/lib/drawioTheme.ts`（新增 `--primary-text-color` 注入）。
- 品牌资产：`resources/brands/`、`resources/brand-icons/`、`PROVENANCE.md`、`src-tauri/src/resources/shape-library-builtins.json`（237 品牌）。
- 测试：e2e `e2e/tauri/drawio-sidebar-navigation.spec.ts` + 现有 drawio-editing / user-shape-library 断言更新。
