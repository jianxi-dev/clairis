# drawio editor 资产来源与审计

## 来源

- 上游：draw.io 官方发布包（`draw.war`，tag `v32.8.8`）
- 获取通道：官方 release-assets CDN 在本机停滞（curl 120s 零字节复现），经
  `gh-proxy.com` 镜像断点续传获取
- war 原件：`draw-war-b.war`，54,793,900 B
- war sha256：`cc6328e611ed6c5ccb9d8573ddbe07c5c3f0b4f6a37dde02eb01ff81e121ef98`
- 版本核实：`js/app.min.js` 内含 `"32.8.8"` 字符串（与只读
  `public/viewers/drawio/viewer.min.js` 严格同版本，亦为 `32.8.8`）

## 解包内容清单（本目录实际落位的子集）

完整解包 3356 文件 / 147M；本目录只保留编辑态渲染所需子集（约 26M / 90 文件）：

| 路径 | 作用 | 是否必需 |
|---|---|---|
| `js/app.min.js` | 官方 editor 主 bundle（mxClient + EditorUi + Graph + Menus 等） | 是 |
| `js/extensions.min.js` | 扩展（含 VSDX 导入模块 `com.mxgraph.io.mxVsdxCodec`） | 是（vsdx spike） |
| `js/shapes-14-6-5.min.js` | 官方 shape 库（App.loadScripts 动态加载） | 是 |
| `js/stencils.min.js` | 官方 stencil 库（App.loadScripts 动态加载） | 是 |
| `js/diagramly/vsdx/importer.js` | VSDX 导入器（spike 用） | 是（spike） |
| `js/diagramly/vsdx/bmpDecoder.js` | VSDX 内嵌图解码 | 是（spike） |
| `js/vsdxImporter.js` + `vsdxImporter.html` | 官方独立导入探针页（spike 用） | 是（spike） |
| `js/jszip/jszip.min.js` | VSDX（OOXML zip）解码依赖 | 是（spike） |
| `js/deflate/pako.min.js` | 压缩 diagram 解压依赖 | 是 |
| `js/PreConfig.js` / `js/PostConfig.js` | 官方启动前后配置（被 app.min.js 引用） | 是 |
| `js/bootstrap.js` / `js/main.js` | 官方页面 bootstrap（本目录自建 index.html 不用，保留供 vsdxImporter.html 参考） | 否（保留） |
| `mxgraph/css/common.css` | mxClient 启动 link 的样式表 | 是 |
| `mxgraph/images/*` | 官方错误 / 窗口图标 | 是 |
| `styles/grapheditor.css` | 编辑器 UI 样式（385KB） | 是 |
| `styles/default.xml` / `dark-default.xml` / `default-old.xml` | 官方主题 / 样式表 | 是 |
| `styles/fonts/ArchitectsDaughter-Regular.ttf` | 手写体标签字体 | 是 |
| `resources/dia.txt` | 默认语言资源包（App.main 启动加载） | 是 |
| `shapes/*` | 官方 shape 库（mxgraph.* stencil） | 是 |
| `favicon.ico` | 图标 | 否 |

已剔除（非编辑态需要）：`service-worker.js` / `workbox-*` / `connect/` /
`plugins/` / `onedrive3.html` / `teams.html` / `export3.html` / `js/integrate.min.js`
（22MB，viewer 集成）/ `js/viewer*.min.js` / `js/orgchart.min.js` /
`js/vsd/`（老式二进制）/ `js/gliffy/` / `js/plantuml/` / `js/mermaid/` /
`js/elk/` / `js/libavoid-js/` / `js/simplepeer/` / `js/rough/` /
`js/freehand/` / `js/sanitizer/` / `js/cryptojs/` / `js/jquery/` /
`js/spin/` / `js/math-print.js` / `js/export-init.js` / `js/diagramly/sidebar/`
（4.7MB，editor 用 shapes/）/ `js/diagramly/{Init,EditorUi,Editor,Menus,App,Pages,GraphViewer,Dialogs}.js`
（app.min.js 已内联）/ `js/diagramly/{emf,gif,graphml,miro,tidy,util,vsdx}` 中除
vsdx 外的目录 / `mxgraph/src/`（app.min.js 已内联 mxClient）/
`mxgraph/mxClient.js` / `img/`（仅 LICENSE）/ `stencils/`（editor 用 shapes/）/
`images/`（viewer chrome）/ `templates/` / `math4/`。

## 外链说明（重要）

`js/app.min.js` 与 `js/extensions.min.js` 内含大量 `https?://` 字面量
（`app.diagrams.net` / `drive.google.com` / `api.github.com` / `fonts.googleapis.com`
等）。这些是**云服务入口的默认 URL 常量**，不是资源加载外链：

- 编辑器在 sandbox iframe（opaque origin，非 `*.draw.io` / `*.diagrams.net`）中运行：
  - `window.DRAWIO_LOG_URL` 回退为 `""`（非 draw.io 域名）；
  - `EditorUi.enableLogging` 为 `false`（同上），故 `logEvent` / `pingVersion`
    不会发起远程请求；
  - `mxUtils.get` / `mxscript` 的相对路径请求（如 `js/shapes-14-6-5.min.js`、
    `resources/dia.txt`、`styles/default.xml`）全部指向 iframe 自身 origin。
- 安全边界由 per-response CSP 兜底：`default-src 'none'`、`connect-src 'none'`
  （零网络请求）、`img-src`/`font-src`/`style-src` 仅 `self`/`data:`/`blob:`。
- 因此编辑态全程零远程请求（e2e 断言）。

## License 审计

- draw.io / mxGraph 主体：**Apache-2.0**（上游 `jgraph/drawio` 仓库 license；
  `mxgraph/src/*.js` 头部标注 `Copyright (c) 2006-2017, JGraph Holdings Ltd` /
  `Copyright (c) 2006-2017, draw.io AG`）。
- `shapes/LICENSE` / `stencils/LICENSE` / `img/LICENSE`：Atassian 市场限制条款
  （图标 / stencil 库不得用于 Atlassian 产品或经 Atlassian 市场分发；最终用户
  图表输出不受限）。
- `templates/LICENSE`：CC BY 4.0（本目录已剔除 templates/）。
- `js/libavoid-js/LICENSE`：Apache-2.0（本目录已剔除）。
- 内联第三方：`regenerator-runtime`（MIT）、`DOMPurify 3.5.1`（Apache-2.0 /
  MPL-2.0）、`pako 2.2.0`（MIT）、`spin.js`（MIT）、`jszip`（MIT/GPL-3.0）。

## 复用方式

- 只读：`public/viewers/drawio/viewer.min.js`（既有，未改）。
- 编辑：`DrawioEditor.tsx` 动态 `import()` 编辑宿主组件；宿主渲染 sandbox
  iframe（`src` 指向本目录 `biaoyue.html`）。`biaoyue.html` 按官方顺序加载
  `js/bootstrap.js`（定义 urlParams / mxscript / checkAllLoaded）→
  `js/app.min.js`（完整 drawio webapp）→ `js/main.js`（触发 `App.main`
  自建 EditorUi UI）；页内桥脚本包装 `App.main`，用官方回调契约捕获自建
  EditorUi 实例，再 postMessage `drawio:editor:ready` 给宿主。
- **opaque origin 适配**：iframe `sandbox="allow-scripts"` 无
  `allow-same-origin` → origin 为 `null`，官方页的 `<link>` CSS 与 XHR 语言包
  被 CORS 拦。故 `biaoyue.html` 内联 `styles/grapheditor.css`，并把
  `resources/dia.txt` 转成 `resources/dia.js`（`window.__DIA_TEXT__`，
  `<script src>` 加载不受 CORS 限）+ 包装 `mxUtils.getAll` 跳过 XHR。
- **CSP**：`biaoyue.html` 带页内 meta CSP（`default-src 'none'`、
  `connect-src 'none'`、script/style/img/font 仅 self/data/blob），延续
  DrawioViewer 的安全边界。
- 资产：新增 `images/`（官方 UI 图标，消除 404）、`resources/dia.js`
  （语言包内联，绕 CORS）。本目录资产不参与 Vite bundle（`public/` 静态
  直通），仅在编辑态按需加载。

## 中文语言包（drawio-editing-feedback 1.1 / 2027-01-01）

- 文件：`resources/dia_zh.js`（`window.__DIA_TEXT__ = "<官方 dia_zh.txt 内容>"`，与
  英文 `resources/dia.js` 同形态；沙箱 opaque origin 不能 XHR，改用经典 `<script>`
  内联，`mxUtils.getAll` / `mxUtils.get` 由 bridge 用内联文本兜住）。
- 来源：上游 `jgraph/drawio` tag `v32.8.8` 的
  `src/main/webapp/resources/dia_zh.txt`（GitHub raw，200 OK，181,077 B；
  sha256 `389b73b0db1a2b082609507759e2d7eaf80a25831d62573c33dd497a93b5bfbc`）。
- 用途：编辑态默认中文（`mxLanguage = "zh"`）；含菜单 / 对话框 / 侧栏分类名（`general=通用`、`scratchpad=便笺本` 等）。
- 许可：与 draw.io 主体一致（Apache-2.0，上游 jgraph/drawio 仓库 LICENSE）。

## 补充资产（第八轮反馈，2027-01-02）

- 本机 `/Applications/draw.io.app`（draw.io 29.6）离线包 `app.asar` 内的 `img/**`（含 `img/lib/atlassian` 等 logo、clipart 图片，附 `LICENSE`）与 `stencils/clipart/Gear_128x128.png` 补入本目录：修复离线包缺失图片型图形资源导致 Atlassian / Web Logos 等显示问号的问题。
- stencil XML 仍由既有 `js/stencils.min.js` 内置压缩数据提供（未新增 XML）；bridge 恢复全局 `pako` 并为 `Graph.decompress` 加 XML 守卫后，`stencils.min.js` 解码与搜索索引解压均可用（工程/电路分类恢复图形、搜索不再报 JSON Parse error）。

## 现代网页品牌 SVG（第十轮反馈，2027-01-02）

- 新增 `resources/brands/<slug>.svg` 共 68 个，用于替换 Web Logos / Web Icons 旧品牌库（`biaoyue.html` 的 `MODERN_BRANDS` / `installModernBrandPalettes`）。
- 图标图形取自 [simple-icons](https://simpleicons.org/)（npm 包 `simple-icons`，经 jsDelivr `https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/<slug>.svg` 获取，2027-01-02）；simple-icons 以 **CC0 1.0 Universal** 发布，品牌名称与商标归各自权利人所有，本目录仅作为离线绘图的品牌示例图形使用。
- 每个文件为单个 SVG：品牌色圆角底 + 白色/黑色图标路径，随编辑器离线分发（CSP 仅允许 `self`/`data:`/`blob:`，无远程请求）。

## 现代网页品牌资产扩充与两套样式（第十一轮反馈，2027-01-02）

- 品牌资产从 68 个扩充到 171 个（`biaoyue.html` 的 `MODERN_BRANDS` 171 条）：新增 DeepSeek、Kimi、通义千问、MiniMax、网易云音乐、快手、字节跳动、微信读书、阿里巴巴、Signal、Anthropic、Google Gemini、Perplexity、Hugging Face、Cursor、GitHub Copilot、Windsurf、Meta AI、Meta、Ollama、Mistral AI、OpenRouter、LangChain、Replicate、Suno、ElevenLabs、Vercel、Cloudflare、Netlify、DigitalOcean、AWS、Azure、Firebase、Supabase、WordPress、Webflow、Wix、Trello、Jira、Confluence、Bitbucket、Asana、ClickUp、Linear、Zapier、IFTTT、Airtable、Miro、Grafana、Postman、Prometheus、Datadog、Sentry、MongoDB、PostgreSQL、MySQL、Redis、Stripe、Coinbase、Binance、Steam、Xbox、PlayStation、Epic Games、Roblox、Quora、Yelp、Tripadvisor、Vimeo、SoundCloud、IMDb、Duolingo、Coursera、Udemy、Grammarly、必应、DuckDuckGo、Yandex、Google 文档/表格/日历、Chrome、Firefox、Safari、Edge、Brave、Opera、Linux、Ubuntu、Windows、React、Vue.js、Next.js、Node.js、TypeScript、Python、Rust、Go、Tailwind CSS、Bootstrap、Git 等（均来自 simple-icons 2027-01-02 可用图标）。
- 两套本地 SVG：`resources/brands/<slug>.svg`（品牌色圆角底 + 对比色图形，用于网页徽标，64px 模板）与 `resources/brand-icons/<slug>.svg`（透明底 + 品牌色图形，深色品牌使用 `#6B7280` 保证暗色主题可见，用于网页图标，48px 模板）。许可同 simple-icons（CC0 1.0）；品牌名称与商标归各自权利人所有。
- `tiktok` 的显示标签为「抖音」，搜索仍保留 `tiktok` slug 关键字。

## 热门 AI / 开发工具品牌补充（第十二轮反馈，2027-01-02）

- 品牌库由 171 扩充至 206（`biaoyue.html` 的 `MODERN_BRANDS`），新增：OpenCode、Pi、Orca、Omarchy、Claude Code、Cline、Amp、Trae、Warp、Zed、VS Code、VSCodium、JetBrains、IntelliJ IDEA、PyCharm、WebStorm、Neovim、Vim、Sublime Text、Ghostty、Alacritty、kitty、tmux、iTerm2、fish shell、Homebrew、Raycast、Arch Linux、CachyOS、Hyprland、GNOME、KDE、NixOS、Obsidian、Anytype。
- 来源：OpenCode、Omarchy、Claude Code、Cline、Amp、Trae、Warp、Zed、VS Code、VSCodium、JetBrains/IntelliJ/PyCharm/WebStorm、Neovim、Vim、Sublime Text、Ghostty、Alacritty、kitty、tmux、iTerm2、fish shell、Homebrew、Raycast、Arch Linux、CachyOS、Hyprland、GNOME、KDE、NixOS、Obsidian、Anytype 取自 simple-icons（CC0 1.0）。
- Pi 取自官方 `https://pi.dev/logo-auto.svg`（三色像素 π，保留原始 `#F09082`/`#4D9ABF`/`#F1BE58` 填色，缩放至 24×24）；Orca 取自本机正式应用 `/Applications/Orca.app/Contents/Resources/app.asar.unpacked/resources/logo.svg` 的鲸鱼路径（缩放居中至 24×24，品牌底色取应用图标主色 `#242424`）。品牌名称与商标归各自权利人所有，仅作离线绘图示例图形。
- 两套资产均已重新生成：`resources/brands/*.svg`（彩色圆角底徽标）与 `resources/brand-icons/*.svg`（透明底品牌色图形），各 206 个。

## 中国热门品牌补充、Orca 图标修复与版权口径（2027-01-02，user-shape-library change 期间）

- 新增 20 个中国/中美热门品牌（品牌库 206 → 226）：携程（Trip.com）、搜狗、月之暗面（Moonshot AI）、魔搭社区（ModelScope）、大疆（DJI）、影石（Insta360）、OPPO、vivo、一加（OnePlus）、魅族、联想、荣耀、米哈游（miHoYo）、速卖通（AliExpress）、Ant Design、Dify、扣子（Coze）、LM Studio、n8n、vLLM。全部取自 simple-icons（CC0 1.0）；`resources/brands/` 与 `resources/brand-icons/` 同步生成，`src-tauri/src/resources/shape-library-builtins.json` 同步更新为 226 条（内置品牌清单唯一来源与 `MODERN_BRANDS` 对齐）。
- **Orca 图标修复**：此前从本机 `Orca.app` 的 `logo.svg` 提取路径时，正则误匹配 `id="path1"` 的 `d="path1"`，导致图标为空；改为正确提取 `<path>` 的 `d` 属性后重新生成两套 Orca 资产。
- **版权/商用口径**：本目录品牌资产仅使用明确许可的来源——simple-icons（CC0 1.0）、Pi 官方仓库 `earendil-works/pi`（MIT，`pi.dev/logo-auto.svg` 三色像素 π）、Orca 官方仓库 `stablyai/orca`（MIT，取自应用包 `logo.svg` 路径）。不收录版权/商用许可不明的图标或徽标；品牌商标权仍归各自权利人所有。

## 侧栏导航轮：品牌互补拆分与最新热门工具（drawio-sidebar-navigation，2027-01-02）

- 品牌库扩至 237 个并拆分为互补两套（不再跨库重复）：`网页徽标` 收录网站/社交/内容/电商/消费/AI 产品等品牌（115 个）；`网页图标` 收录 AI/开发工具/云/系统/技术工具（122 个）。移除与 Microsoft 图形重复的 Windows。
- 新增 12 个品牌：WorkBuddy（自绘原创 W 字母徽标，不使用官方 Logo，规避版权）、CodeBuddy、Replit、v0、NotebookLM、Framer、Arc、Zen Browser、Vivaldi、GitHub Actions、Jupyter、Kaggle；除 WorkBuddy 外均来自 simple-icons（CC0 1.0）。
- 所有图标仍只使用 CC0 / MIT / 自绘原创来源；品牌商标归各自权利人所有。
