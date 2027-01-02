# Design — drawio 左侧图形栏分类导航与搜索

## 决策

### D1 分类与图形名补译

在 `NAME_WORDS` 补 `nature=自然`、`science=科学` 等缺失词，并扫描所有 `标识 / *` 分类与可见 palette 标题，确保无英文残留（专名/多词缩写除外）。`zhShapeTitle` 现有混合标题 `"标识 / Sports"` 分支继续逐段翻译英文段。

### D2 品牌库互补拆分（消除跨库重复）

- `MODERN_BRANDS` 每项扩展为 `[slug, label, color, palette]`（`palette` 为 `"logos"` 或 `"icons"` 二选一）。
- `网页徽标`（logos）：网站/社交/内容/电商/消费/硬件/金融等品牌（如 微信、抖音、哔哩哔哩、淘宝、YouTube、Instagram、Google、Apple、OpenAI、Claude、DeepSeek、Kimi、通义千问、携程、大疆、OPPO、vivo、米哈游、WorkBuddy 等消费产品）。
- `网页图标`（icons）：AI/开发工具/云/系统/技术工具（OpenCode、Pi、Orca、Omarchy、GitHub、VS Code、Cursor、Claude Code、Vercel、Cloudflare、Docker、Kubernetes、AWS、Azure、Linux、Ubuntu、React、Python、Rust、CodeBuddy、Replit、v0、NotebookLM、Framer、Arc、Zen Browser、Vivaldi、GitHub Actions、Jupyter、Kaggle 等）。
- 每个品牌只进一个内置 palette；用户自定义图形仍可按 `palettes` 选择任意/两者（用户显式选择，不算内置重复）。
- 移除 `windows`（与 `microsoft` 同四格图形）；共 237 个内置品牌。
- 新增品牌：`workbuddy`（自绘原创 W 字母图形，不使用官方 Logo，规避版权）、`codebuddy`、`replit`、`v0`、`notebooklm`、`framer`、`arc`、`zenbrowser`、`vivaldi`、`githubactions`、`jupyter`、`kaggle`；来源 simple-icons CC0（除 WorkBuddy 自绘）。

### D3 旧版/停用分类与图形清理

- 启动后过滤 `ui.sidebar.entries` 与 `ui.sidebar.configuration`：标题或 id 匹配 `旧版|已停用|停用|legacy|deprecated|obsolete` 的条目不显示在 More Shapes，也不显示对应 palette。
- 用 CSS/创建过滤隐藏同标记图形（如 `legacy cloud` 系列）；保留打包资产不物理删除，以便回退。
- 仅移除明确标注旧版/停用的条目；未标注的旧年份版本（如 AWS17）暂不擅自删除。

### D4 吸顶搜索栏与三图标

- 将搜索栏所在外层 wrapper 设为 sticky（top:0，不透明面板底色 + 底边框，z-index 高于内容），滚动内容不覆盖搜索框。
- 搜索输入框右侧注入三个 24px 图标按钮（inline SVG currentColor）：
  - `折叠所有`：折叠当前可见 palette（有激活分类时仅该分类）；调用 `setVisiblePalettesExpanded(false)`。
  - `展开所有`：展开当前可见 palette；调用 `setVisiblePalettesExpanded(true)`。
  - `更多图形`：触发原底部「更多图形」按钮的点击（打开 shapes 弹窗）；随后移除 `.geSidebarFooter`。
- 移除 footer 后 `.geSidebarContainer > div:first-child` 高度改为 100%，消除底部 44px 占位。
- 搜索输入时给容器加 `biaoyue-searching`：隐藏分类磁贴/分类栏、展示搜索结果；清空恢复进入搜索前视图（磁贴或分类）。

### D5 按钮深浅色自适应

- `readDrawioThemeVars()` 新增 `--primary-text-color: onAccent`（来自 `--app-on-accent`，默认 `#fff`）。
- biaoyue CSS：`.gePrimaryBtn { color: var(--primary-text-color); }`（及继承子元素），hover 同色；浅色/深色下「更多结果」「更多图形」等主按钮均保持高对比。

### D6 磁贴分类导航

- 默认视图为 **分类磁贴**：在吸顶搜索栏下方插入 2 列 grid（gap 6px，padding 8px）；每个当前可见 palette 一个磁贴按钮（排除搜索占位与旧版/停用项）。
- 磁贴内容：22px 圆角首字徽标（主名称首字）+ 主名称；若标题含 `" / "`，小字显示父级（如 `标识`），主名显示子类（如 `自然`）；aria-label/title 为完整标题。样式用主题 CSS 变量（`--field-color`/`--strong-text-color`/`--border-color`/`--highlight-color` 等），hover 高亮。
- 点击磁贴：
  - 容器加 `biaoyue-nav-category`，tiles 隐藏；分类栏 `biaoyue-cat-bar` 吸顶（top=搜索栏高度），显示「‹ 全部分类」按钮 + 当前完整分类名。
  - 其余 palette 标题与内容 CSS 隐藏；该 palette 标题/内容加 `data-biaoyue-active` 并强制显示，若内容未展开则点击标题展开；scroller 回到顶部。
- 点「全部分类」→ 清空 active、移除 category 类、回到 tiles、scrollTop=0。
- 包装 `Sidebar.prototype.showEntries`（初始化后）在更多图形库变化后重建 tiles（保留 active 若仍存在）；`translateSidebarEntries` 后重建。
- 初始视角（磁贴）不改变 palette DOM 状态；通过 CSS 类控制显示，避免破坏拖拽/折叠逻辑。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design:D2 | — | 品牌库拆分/去重与版权来源以 D2 为准 |
| 存储 | public/viewers/drawio/editor/biaoyue.html | MODERN_BRANDS | 内置品牌 237，每项带 exclusive palette |
| 校验 | src-tauri/src/shape_library.rs | builtin_brands | 内置清单与 UI 对账 237 条、唯一 id |
| 桥接 | src/lib/drawioTheme.ts | primary-text-color | 主题桥注入 on-accent 文字色 |
| 消费 | public/viewers/drawio/editor/biaoyue.html | installSidebarNavigation | 磁贴/吸顶搜索/三图标/旧版过滤实际渲染 |
| 回滚 | public/viewers/drawio/editor/biaoyue.html | fallbackSidebarView | 导航初始化异常时移除注入 UI、还原原瀑布视图与底栏；无用户数据写入，可 git revert |

## 非目标

- 不改排序（暂停）；不物理删除包内旧分类资产；不引入许可不明图标；不改变用户图形库数据格式。
