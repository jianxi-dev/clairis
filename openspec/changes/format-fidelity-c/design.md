# 设计 — format-fidelity-c

> 本 change 由用户直接请求（本地流程，无 GitHub spec issue / 票）。输入对账见 `docs/requirements/format-fidelity-c/requirements.md` 的「输入对账（3 条）」。三项均来自 `pptx-element-coverage` 晨报列为「范围外」的条目，用户 2026-12-24 指令「P3 高保真包、zip>2000、#3012，立 change 开干」。本 change 叠加在未合并的 `pptx-element-coverage`（分支 `feat/pptx-element-coverage` @ 69f47153）之上，同一 worktree。

## Context（现状与实测）

1. **zip 条目 >2000 被拒**：共享常量 `MAX_ZIP_ENTRIES = 2000`（`src-tauri/src/docx_viewer.rs`，`pub(crate)`，docx / xmind / pptx 查看器共用）是 zip-bomb 三条配额之一，但注释已写明「本模块只按名读取单个条目、不整包解压，故条目数上限在此仅作整体体积的粗筛」。真实样本 `致远 COP-A8 协同管理软件V10.0 SP1版 发布文档 应用篇.pptx`（`~/Downloads`）实测 2261 条目被拒，条目构成：1208 × `ppt/tags`（WPS 导出工件）、462 slides、365 media、138 notesSlides、56 slideLayouts、8 masters、5 theme、4 notesMasters；核心 XML（slides + rels + layouts + masters + theme + charts + diagrams）解压后 9.5 MB，远低于不变的 64 MB `MAX_ZIP_TOTAL_BYTES`；media 108.5 MB 由不变的媒体上限（pptx 8MB/文件 + 32MB 总量，`pptx_viewer.rs`）单独约束，超出部分走既有优雅降级（部分图片不显示）。
2. **#3012 结构化页丢标题 / 正文**：前端 `PptxViewer.tsx` 的 `hasStructuredSlide(slide)` 在 `slide.shapes.length > 0` 时把该页路由到 `StructuredSlide`，而 `StructuredSlide` 只渲染 `SlideCanvas`（形状 / 表格 / 图片 / 占位卡），不渲染 `pptx-title` / `pptx-block`——这两个 class 只在纯文本回退组件 `TextSlideFallback` 里出现。后端 `parse_slide` 仍产出 `title` / `blocks`（`pptx_viewer.rs`），但其中未被任何形状文本覆盖的部分在结构化页上被整段丢弃。issue #3012 期望「结构化 pptx 页仍应渲染标题占位文本（页眉或画布内）」。
3. **P3 高保真包**：策略 §8.4 把 LibreOffice/Poppler 组合列为可选扩展包（用户显式安装、sha256 校验、按需下载、不随基线分发），用于复杂 PPTX / 图表或导出前校验，不作为默认查看路径。开发机实测未安装 LibreOffice（`soffice` 不在 PATH，无 `/Applications/LibreOffice.app`）。既有 `open_file_external`（`src-tauri/src/commands/file.rs`）已 spawn `open`/`explorer`/`xdg-open`，是「外部进程调用」的先例；既有 `open-document-path` window 事件（`App.tsx` 监听 → `handleOpenPath` → `open_file_direct`）是「交既有查看链路打开」的通道。

## Goals / Non-Goals

**Goals**

- zip 条目上限 2000 → 8000，真实 2261 条目样本可打开；真炸弹防护（总量 / 单文件 / 媒体上限）不变。
- #3012：结构化页在 title / blocks 未被形状文本覆盖时补渲染 `pptx-title` / `pptx-block`，已覆盖的不重复；纯文本回退与缩略图不变。
- P3 高保真预览：检测本机 `soffice` → 工具条出现「高保真预览」→ 外部进程转 PDF → 既有 PDF 查看器打开；不下载不打包；原生渲染仍是默认路径。

**Non-Goals**

- 不打包 / 不下载 LibreOffice；不引 Poppler；不做「导出前校验」AI 流程。
- 不做占位文本继承（空 `txBody` 从 layout 继承标题文本）——#3012 范围外，记录为已知缺口。
- 不改演示覆盖层标题条；不动 `extension_packages` 上限；不改 `openspec/specs/` 主规格。

## 决策

### D1 zip 条目上限 2000 → 8000

现状：`MAX_ZIP_ENTRIES = 2000` 是共享常量，注释已写明它「仅作整体体积的粗筛」。真实样本 2261 条目被拒，其中 1208 个是 WPS 导出附带的 `ppt/tags` 工件（非核心 XML）；核心 XML 解压 9.5 MB，远低于不变的 64 MB 总量上限。

决策：

- **共享常量 2000 → 8000**：`src-tauri/src/docx_viewer.rs` 的 `MAX_ZIP_ENTRIES` 提到 8000，docx / xmind / pptx 三查看器同步生效（同一常量）。
- **真炸弹防护不变**：`MAX_ZIP_TOTAL_BYTES`（64MB）、`MAX_ZIP_FILE_BYTES`（64MB）、pptx 媒体上限（8MB/文件 + 32MB 总量）三条不变；条目数只是体积粗筛，放宽到 8000 不削弱防护。
- **`extension_packages.rs` 不动**：该文件有自己独立的 `MAX_ZIP_ENTRIES = 2000`（不同域，扩展包解压用），不在本 change 范围。
- **验收**：2500 条目的合法 docx 通过条目数检查；>8000 条目仍拒收；总量 / 单文件 / 媒体上限行为不变。

### D2 #3012 前端渲染修复

现状：`StructuredSlide` 只渲染形状，`pptx-title` / `pptx-block` 在结构化页上不存在；后端 `title` / `blocks` 中未被形状文本覆盖的部分被丢弃。

决策：

- **补渲染未覆盖文本**：`StructuredSlide` 计算 `uncoveredSlideText(slide)`——`title` 有值且不等于任何形状全文 / 段文本时返回；`blocks` 过滤掉被形状覆盖的、以及与新 title 相同的条目。命中时在画布上方渲染 `pptx-title`（`<h2 data-testid="pptx-title">`），画布下方渲染 `pptx-block`（`<p data-testid="pptx-block">`）。
- **覆盖判定**：形状全文（各段 run 拼接）或任一段落折叠空白（`\s+` → 单空格 + trim）后与候选相等，即视为「已被形状覆盖」，不再重复渲染。这保证标题本身就是形状时不重复显示。
- **纯文本回退不变**：`TextSlideFallback`（无形状页）仍原样渲染 title / blocks；缩略图仍只渲染 `SlideCanvas`，不渲染 title / blocks。
- **演示覆盖层不改**：演示态画布即全部内容，加标题条会改变演示版式；`PresentationOverlay` 复用 `SlideCanvas`，不渲染 title / blocks。
- **不做占位文本继承**：空 `txBody` 从 layout 继承标题文本属 #3012 范围外，记录为已知缺口。

### D3 高保真预览 ADR（P3）

现状：策略 §8.4 把 LibreOffice/Poppler 组合列为可选扩展包（用户显式安装、sha256 校验、按需下载、不随基线分发）；开发机未安装 LibreOffice。

决策：

- **检测不下载不打包**：只检测用户本机是否已安装 `soffice`，不下载、不打包、不校验下载 sha256。**与 §8.4 字面的偏差**：§8.4 写「按需下载」，本 change 改为「用户显式安装」——理由：用户显式安装替代按需下载，攻击面更小（无下载源 / 无包体分发），也无包体许可问题；应用只调用用户本机已有的二进制。
- **外部进程调用**：`soffice --headless --convert-to pdf --outdir <tmp> <src>` 以独立参数传给子进程（不经 shell，无注入面），MPL-2.0、无链接、不分发 → 无许可污染；先例 `open_file_external` 已 spawn `open`/`explorer`/`xdg-open`。
- **候选路径清单**：PATH 上的 `soffice` / `libreoffice`；macOS `/Applications/LibreOffice.app/Contents/MacOS/soffice`；Linux `/usr/bin/soffice`、`/usr/bin/libreoffice`、`/snap/bin/libreoffice`、`/opt/libreoffice*/program/soffice`；Windows `%ProgramFiles%\LibreOffice\program\soffice.exe`、`%ProgramFiles(x86)%` 同。只认普通文件（`is_file()`），unix 下额外要求任一执行位。
- **两个命令**：`detect_libreoffice`（返回第一个可用路径或 null）与 `convert_pptx_hifi`（校验源为有效 pptx → 缓存命中则直接返回 → 调 soffice → 落盘为缓存 PDF 返回路径）。
- **缓存**：目录 `temp/biaoyue-pptx-hifi/`，键 = 源文件绝对路径字符串 + 修改时间（秒）的 sha256 前 32 hex；源 mtime 变化即失效。
- **超时**：120 秒；超时后 `kill()` 子进程并报可读错误。
- **前端**：`detect_libreoffice` 在幻灯片读取完成后探测，命中才在工具条渲染「高保真预览」按钮（`data-testid="pptx-hifi"`）；点击调 `convert_pptx_hifi`，加载中按钮禁用并显示「转换中…」，成功后派发既有 `open-document-path` 事件（detail = PDF 路径），由 `App.tsx` 既有监听经 `open_file_direct` 交既有 PDF 查看器打开；失败 / 超时 / 缺失显示可读错误（`pptx-media-notice`），不白屏。
- **零执行边界**：应用不解析 / 不执行 pptx 内容；转换由用户显式触发、作用于用户自己的本地文件；PDF 仅作为字节落盘并交给既有查看链路，应用不解析 PDF 内容。
- **Poppler 不引入**：LibreOffice 直接转 PDF，既有 PDF 查看器渲染它；不引 Poppler（非目标）。

### D5 补充入口：系统默认应用打开（用户 2026-12-24 裁决 A+C）

现状：D3 的高保真预览是**检测式**——只有本机已安装 `soffice` 时工具条才出现「高保真预览」按钮；未安装时该路径完全不可见，用户无法从应用内把 pptx 交给系统默认应用（如 PowerPoint / Keynote / WPS）打开。既有 `open_file_external`（`src-tauri/src/commands/file.rs`）已 spawn `open`/`explorer`/`xdg-open`，是「用系统默认应用打开本地文件」的现成通道，且已注册、ACL 已同步。

决策（用户 2026-12-24 裁决「选 A+C」）：

- **A：保留检测式高保真预览现状**。LibreOffice 未安装时「高保真预览」按钮不出现、零开销；不因本补充入口改动 D3 的任何行为（检测、转换、缓存、超时、错误路径均不变）。
- **C：新增常驻「用系统应用打开」入口**。pptx 查看器工具条在存在可渲染页时常驻显示该入口，**不依赖 LibreOffice 检测、不依赖任何可选包**；点击经既有 `open_file_external` 命令以 `{ path: <源路径> }` 用系统默认应用打开当前 pptx 源文件；失败（无关联应用等）显示可读错误（`mediaNotice`）且不白屏。
- **零新依赖、零后端改动**：复用既有命令与其 ACL 登记，不新增命令 / 不新增 ACL / 不新增依赖；不做页内转换（不把 pptx 转 PDF / 图片）；该入口 SHALL NOT 改变原生渲染路径或文件字节。
- **数据面**：无。入口为局部 UI，不注册进 keybindings / 菜单 / 轮盘数据面。

### D4 测试策略

- **Rust（zip 上限）**：`docx_viewer.rs` 单测——2500 条目的合法 docx 通过条目数检查；`MAX_ZIP_ENTRIES + 1` 条目仍拒收；总量 / 单文件上限行为不变。
- **Rust（高保真）**：soffice 未安装 → 用可注入的候选路径 + 临时目录里的 fake `soffice` 可执行脚本（写 fixture PDF / `sleep` 模拟超时 / 计数器文件验证缓存复用）；覆盖检测命中 / 未命中、转换成功、超时 kill、失败可读错误、缓存二次命中、非 pptx 源拒绝。
- **前端单测**：mock `invoke`——#3012 未覆盖 title / blocks 渲染与顺序、已覆盖去重、纯文本回退不变；高保真按钮出现 / 加载态 / 失败 / 二次命中缓存。
- **e2e**：mock `detect_libreoffice` / `convert_pptx_hifi`（`e2e/mocks/tauri-mock.js`），覆盖按钮出现与点击打开 PDF。

## 数据面

> 本 change **不引入新的可配置面**：zip 上限是共享常量（非用户可配置）；高保真检测自动、按钮为局部 UI（不注册进 keybindings / 菜单 / 轮盘数据面）；不新增配置字段、不新增数据面文件、不改主题 / 图标 / 菜单 / 轮盘。脚本 `cw-data-surface.sh new` 因 design / proposal / tasks 正文出现「图标」「菜单」等关键词而命中信号，故按契约补六栏表；表中「存储 / 回滚」为「无写入」，真实改动落在规格 / 校验 / 桥接 / 消费四行。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D2,D3 | — | zip 上限 2000→8000 / 结构化页未覆盖 title+blocks / 高保真检测式接入写入 `openspec/specs/reading/spec.md`；零执行边界引 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.4 |
| 存储 | 无（只读，不落盘） | 无（不写用户数据、不改配置） | 不新增配置字段、不新增数据面文件；高保真缓存目录 `temp/biaoyue-pptx-hifi/` 为派生缓存，非用户可配置面 |
| 校验 | `src-tauri/src/docx_viewer.rs` | `MAX_ZIP_ENTRIES` | 2000 → 8000；总量 / 单文件 / 媒体上限不变；`extension_packages` 独立常量不动 |
| 桥接 | `src/components/Content/PptxViewer.tsx` | `StructuredSlide` / `openHifi` | 结构化页按 `uncoveredSlideText` 补 title / blocks；高保真按钮仅 `detect_libreoffice` 命中时出现，点击经 `convert_pptx_hifi` + `open-document-path` |
| 消费 | `src-tauri/src/pptx_hifi.rs`、`src/components/Content/PptxViewer.tsx` | `detect_libreoffice` / `convert_pptx_hifi` | 检测命中渲染按钮；转换成功派发 `open-document-path`；失败 / 超时 / 缺失显示可读错误不白屏；同文件二次预览命中缓存 |
| 回滚 | 无（只读） | 缺省即「无此功能」 | 不写文件、不写配置；移除接线即缺省（无 soffice 时按钮不出现，zip 上限回 2000 即恢复原拒绝行为） |

> 若实现中确需把 zip 上限 / 高保真做成用户可配置（当前设计明确不做），则按 `docs/agents/data-surface.md` 补真实落点并跑 `cw-data-surface.sh new|tickets|diff`；届时本节结论作废。

## Risks / Trade-offs

- **zip 上限放宽的攻击面**：8000 条目仍受 64MB 总量 / 64MB 单文件约束，炸弹防护不削弱；但更多条目意味着更多解析开销——真实样本核心 XML 仅 9.5 MB，解析成本可控。
- **#3012 去重判定**：覆盖判定用「折叠空白后相等」，若形状文本与标题仅空白不同则视为已覆盖（不重复显示）；这是期望行为，但极端情况下可能漏显（如形状文本是标题的子串）——当前判定按「相等」而非「包含」，避免误判。
- **高保真依赖用户环境**：开发机未安装 LibreOffice，真机收益待用户实测；Rust 侧以 fake `soffice` 脚本验证逻辑，真机转换质量（字体 / 版式）不在 CI 覆盖内，交付说明须写明「需真机确认」。
- **高保真缓存**：键含源 mtime（秒），同秒内的修改不会失效；可接受（用户显式触发，且 mtime 精度足够区分正常编辑）。
- **WKWebView 未测**：前端渲染在 Chromium headless 验证，WKWebView 行为需 `npm run tauri dev` 真机确认；e2e 仅防退化守卫。

## 验证策略

- **单测（TS）**：`PptxViewer.test.tsx` 增 #3012 未覆盖 title / blocks 渲染与顺序、已覆盖去重、纯文本回退不变；高保真按钮出现 / 加载态 / 失败 / 缓存。
- **单测（Rust）**：`docx_viewer.rs` 增 2500 条目可开、>8000 拒收；`pptx_hifi.rs` 增 fake `soffice` 脚本覆盖检测 / 转换 / 超时 / 缓存 / 拒绝路径。
- **静态检查**：`npx tsc --noEmit`、`npx eslint src/`、`cargo test --manifest-path src-tauri/Cargo.toml`。
- **e2e**：`e2e/tauri` 增高保真按钮用例（mock 两命令）；真实样本抽检走 `npm run tauri dev`。
- **机检**：`./scripts/cw-conformance.sh generate|lock|verify format-fidelity-c`；`./scripts/cw-data-surface.sh new format-fidelity-c`；`npm run docs:check`。
- **真机**：`npm run tauri dev` 手点关键路径（zip 样本打开 / 结构化页标题 / 高保真预览），标注「需真机确认」。

## 决策台账（append-only）

| 日期 | 决策 | 依据 |
|---|---|---|
| 2026-12-24 | D1 共享 `MAX_ZIP_ENTRIES` 2000→8000，真炸弹防护（总量 / 单文件 / 媒体）不变 | 真实样本 2261 条目被拒，核心 XML 仅 9.5MB；条目数上限本是体积粗筛 |
| 2026-12-24 | D1 `extension_packages.rs` 独立 2000 常量不动 | 不同域（扩展包解压），不在本 change |
| 2026-12-24 | D2 结构化页补渲染未覆盖 title / blocks，覆盖判定 = 折叠空白后相等 | issue #3012 期望「仍应渲染标题占位文本」；去重避免重复显示 |
| 2026-12-24 | D2 演示覆盖层不加标题条 | 演示态画布即全部内容，加标题条改变演示版式 |
| 2026-12-24 | D2 不做占位文本继承（空 txBody 从 layout 继承） | #3012 范围外，记录为已知缺口 |
| 2026-12-24 | D3 检测不下载不打包（偏差 §8.4「按需下载」） | 用户显式安装替代按需下载，攻击面更小、无包体许可问题 |
| 2026-12-24 | D3 soffice 以外部进程调用（MPL-2.0、无链接、不分发） | 先例 `open_file_external`；无许可污染 |
| 2026-12-24 | D3 不引 Poppler，LibreOffice 直接转 PDF 交既有 PDF 查看器 | 既有 PDF 查看器渲染，减少依赖 |
| 2026-12-24 | D4 soffice 未安装用 fake 脚本 + 可注入候选路径测试 | 开发机无 LibreOffice，须可复现验证 |
| 2026-12-24 | 实施完成：zip 上限 8000 + #3012 结构化页 title/blocks 补渲染 + 高保真预览（检测式） | cargo 1327 / vitest 4190 全绿、机检全过；验证记录见 tasks.md |
| 2026-12-24 | D5 用户裁决「选 A+C」：A 保留检测式高保真现状（不装即隐形、零开销）；C 新增常驻「用系统应用打开」入口，复用既有 `open_file_external`，不新增命令 / ACL / 依赖，不改数据面 | 用户 2026-12-24 指令「选 A+C」 |
