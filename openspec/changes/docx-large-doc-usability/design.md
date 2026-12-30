# 设计：docx-large-doc-usability

## Context

docx-viewport-virtualization 把超大 docx 从「全量常驻挂载」改为「±1 片视口虚拟化」后，#3374 的 P0 归因实测（4 轮，dev build，每 0.5s 采样 app 进程 + 3 个 WKWebView WebContent 的 `phys_footprint`）给出硬数字：

| 口径 | 实测（dev build） |
|---|---|
| 首帧稳态（首帧后静置）总 footprint | 453–482MB（< 512MB） |
| 渐进滚动到 `scrollPos≈169k`（约全篇 40%）采样峰值总 footprint | 978–1071MB |
| 滚完静置 30s 后总 footprint | 707–774MB |
| 每次挂载净增 | ≈13–14MB |

- 图片解码非主因：去 `img[src]` 仅 -2% 峰值。
- 窗口半径 ±1→0 仅 -8% 峰值；切片 512→256KB 仅 -9% 峰值且静置后反升。
- 静置 30s 只回收约一半（主体 WebContent 894→588MB），地板由未回收残余 + 分配器保留页 + 有界缓存构成。

Oracle 架构评审（`docs/research/technical/2026-12-30-oracle-3374-docx-memory-review.md`，status: accepted）结论：

- 主因是**每次分片渲染的瞬态分配在 JSC/WebCore 统一 GC 惰性下的高水位堆积**（≈13–14MB/挂载 × ~40 次挂载 ≈ +530MB）。
- docx-preview 0.4.1 源码确认：`renderAsync` 每片都重新 JSZip inflate + `DOMParser` 全量解析 styles/numbering/theme 并**重生成全部 CSS（~190KB）**；片 1+ 的样式产物写进 detached host，WebKit 从不解析，**纯浪费**。
- 在当前栈与「app + 3 WebContent 采样峰值」口径下，**滚动峰值 ≤512MB 不可达**：即使滚动累积降为零，baseline 475MB 也只剩 37MB 余量；virtualization 的 D1 预算（47+340+120≈507MB）本就只有 5MB 余量。
- 首帧稳态可达（dev 475–485MB；release + 辅助窗口懒创建后预计 ~350–400MB）；滚动后 idle 栈内不可达。

维护者裁定（2026-12-30）：A-1.4 的动机**不是对齐竞品内存数字，只要求大文档能正常打开、能顺畅查看、不崩不白屏**。据此 A-1.4 从「固定 ≤512MB 全程峰值」重定为「大文档可用性 + 内存安全护栏」。

前置修复：#3389（PR #3390，6d007c9e）已让 release 构建内嵌生产 dist（custom-protocol 默认），release 流式渲染恢复（contentHeight 320891）。release 基线内存数字仍待测（UI 自动化被桌面 TCC 拒绝阻塞），故滚动峰值护栏数值在本 change 标记 TBD，由 T4 从 release 基线回填。

## 决策

### D1 A-1.4 重定口径细则

**测量口径**（写入 spec 与验收锚点）：

- 构建：release（`cargo build --release`，内嵌生产 dist）。
- 进程范围：app 进程 + **全部** WKWebView WebContent 进程（主体 / overlay / history，懒创建后按实际存在计）。
- 指标：macOS `footprint`（`phys_footprint`），非 `ps rss`。
- 采样：每 0.5s 一次。

**条款改写**：

- 首帧稳态：打开后不滚动静置 10s 的总 footprint SHALL ≤512MB。保留原 512MB 数值，但口径从「全程峰值」收窄为「首帧稳态」。
- 滚动过程内存护栏：SHALL NOT 无界增长。全程滚动（0→第 101 片）后静置 30s 的总 footprint SHALL 回落或稳定（不持续爬升）。
- 滚动采样峰值护栏：数值 **TBD**（release 基线测量后由 T4 回填本 change，预期数百 MB 量级而非固定 512MB）。
- 验收断言：改为「不触发系统内存压力导致 WebContent 崩溃/被杀」＋「重复滚动两遍后第二遍峰值不显著高于第一遍（≤1.2×）」。
- 可用性条款不变：首帧 ≤1.5s、任意位置 ≤2s、tick-gap 无 >1s 长任务、编号连续、回退路径。

**理由**：512MB 对「全程峰值」口径从一开始就没有架构空间（baseline 已占 475MB）；但「首帧稳态 ≤512MB」可达，且才是用户「打开大文档」的真实体验。滚动峰值改为「有界」而非固定数值，与「能看完、不崩」的目标一致。

### D2 懒创建窗口的并发/按需创建协议

**现状**：`src-tauri/src/lib.rs:336`（overlay）与 `:355`（browser-history）在 `setup` 每次启动即 `WebviewWindowBuilder::build()`，各 spawn 一个 WebKit WebContent 进程，常驻 ~92MB footprint，与 docx 阅读无关却计入 A-1.4 口径。

**方案**：把两个窗口的创建从 `setup` 移到首次实际使用，内存中维护「已创建」标记（`OnceCell`/`Mutex<Option<WebviewWindow>>` 或等价）。

- **overlay**：首次捕获/设置浮层调用（`show_overlay_window` / `hide_overlay_window` / `set_overlay_pinned`，以及 ⌘⇧. 快捷键回调）时按需创建。
- **browser-history**：首次 `browser_show_history_window`（⌘Y 快捷键回调）时按需创建。
- **创建协议**：所有寻址这两个窗口的命令/回调统一走一个「取或建」helper（`get_or_create_overlay(app)` / `get_or_create_history(app)`）。helper 用 `app.get_webview_window(label)` 先查；不存在则创建，创建后用 `get_webview_window` 取回句柄。
- **并发**：创建在 main thread 串行（Tauri 命令与快捷键回调都在 main thread），用 `std::sync::Mutex` 守护「已创建」标记，避免两个入口同时创建同名窗口。
- **创建失败处理**：沿用现有 `.expect(...)` 语义会 panic；改为把创建错误冒泡为 `AppError`（`show_overlay_window` / `browser_show_history_window` 返回 `Err`），快捷键回调记录日志不崩。窗口创建失败时对应功能不可用，但主窗口与 docx 阅读不受影响。
- **语义变化**：失去「后台预热」，首次打开 overlay/history 有首开延迟（估 <200ms，见 Risks）。

**收益**：直接 -92MB baseline footprint（懒创建后 WebContent 进程按需 spawn），抬升首帧稳态余量。

### D3 样式复用的实现位置

**现状**：`renderDocxSlice`（`src/lib/docxRender.ts`）每片调用 docx-preview `renderAsync`，后者每片都重跑 `renderDefaultStyle` / `renderTheme` / `renderStyles` / `renderNumbering` / `renderFontTable`，重新解析 styles/numbering/theme 并重生成 ~190KB CSS，写进调用方传入的 `styleContainer`。片 1+ 传入的是离屏 `sliceStyleHostRef`，产物 WebKit 从不解析。

**方案（采用：构建期磁盘补丁 + `cachedStylesHtml` 选项）**：

- **为什么不能走 wrapper 前置判断**：docx-preview 0.4.1 的 `Options` 接口没有「跳过样式生成 / 复用外部样式」的公开开关——`renderAsync` 内部无条件执行上述 5 个 CSS 生成方法，样式产物在 `render()` 内同步生成并 `appendChild` 到 `styleContainer`。wrapper 层唯一能做的「复用」是：片 1+ 先清空 `styleContainer` 再调 `renderAsync`，然后在返回后把片 0 快照重新写回——但此时 ~190KB CSS **已经重新生成了一遍**，省不掉任何成本（只是把产物丢掉）。故 wrapper 路线无法达成 D3 的省量目标。
- **采用磁盘补丁**：`scripts/docx-preview-patches.mjs` 在构建期改写 `node_modules/docx-preview/dist/docx-preview.mjs`，给 `HtmlRenderer.render` 增加 `cachedStylesHtml` 选项：
  - 提供时跳过 `renderDefaultStyle` / `renderTheme` / `renderStyles` / `renderNumbering` / `renderFontTable`，改为注入单个 `<style>${cachedStylesHtml}</style>`；
  - **仍保留** `processStyles`（构建 `styleMap`，正文 `findStyle` / 分节 pageBreak 依赖）与 `prodessNumberings`（写 `styleMap` 的 numbering level，正文编号类名依赖），故正文渲染（编号 / 表格 / 图片 / 分节）与片 0 完全一致；
  - 调用方（`src/lib/docxRender.ts`）片 0 渲染后快照 `styleContainer` 内各 `<style>` 的文本（`captureDocxStyleSnapshot`），片 1+ 经 `cachedStylesHtml` 传入。
- **补丁脚本契约**：版本锁 0.4.1；幂等（命中旧实现才改写）；`--check` 只读校验（旧实现残留 = 0、`cachedStylesHtml` 标记 ≥2、类型面含该选项），供 vite 插件与 CI 断言；`predev` / `prebuild` / `postinstall` 链上应用。
- **类型面**：同步给 `docx-preview.d.ts` 的 `Options` 补 `cachedStylesHtml?: string`，供调用方类型检查。
- **共享 node_modules caveat**：`node_modules` 是指向共享 checkout 的 symlink，补丁直接改写 `node_modules/docx-preview/dist/docx-preview.mjs`，对所有共用该 symlink 的 worktree 生效（与 `scripts/excalidraw-patches.mjs` 同一模式）。补丁幂等且版本锁死，其他 worktree 重跑 `predev` / `postinstall` 会得到同一结果。
- **测试钉住补丁**：`docxStream.test.tsx` 的片 1+ 复用测试除「样式宿主内容 = 快照」外，另断言 `style1.querySelectorAll("style").length === 1`——未打补丁时 `cachedStylesHtml` 被忽略、走原路径写回多个 `<style>`（实测 3 个），该断言失败；仅断言内容相等会因重新生成的 CSS 与快照逐字节相同而假绿。

**省量**：每片省掉 styles/numbering/theme 重解析 + ~190KB CSS 重生成与写入，直接削减「每次渲染的固定成本分量」（Oracle 3.4 D3-①）。

### D4 HTML 缓存的 key / 上限 / 失效 / 锚点重放

**现状**：回滚重挂已访问片时，`mountSlice` 重新 `invoke("docx_stream_slice")` 取字节 + `renderDocxSlice`（`renderAsync` + DOMPurify + 版面增强 + 锚点）。

**方案**：按片缓存净化后的 HTML 字符串，回滚重挂时跳过渲染与净化。

- **key**：`(sliceIndex, contentHash(slice 字节))`。contentHash 用片字节的轻量哈希（如 FNV-1a / xxhash），避免字节数组直接做 key。
- **上限**：LRU ≤8 片（常量）。
- **失效**：切换文件（`filePath` 变化）时整表清空；片字节 hash 不匹配时该条目自然失效。
- **锚点重放**：命中缓存时插入缓存 HTML 后，仍需重放锚点（`applyDocxAnchors`）、编号 offset（`applySliceCounterOffsets`）、标题标记（`markDocxHeadingNodes`）与 `data-slice` 属性，这些是结构单元驱动的轻量操作，不依赖 `renderAsync`。
- **内存权衡**：每片净化后 HTML 约数百 KB，LRU 8 片上界约数 MB，计入首帧稳态预算（见 Risks）。

### 数据面

无。本 change 不触及 `DATA_SURFACE_PATHS`（配置字段/主题/图标/菜单/轮盘/开关），无新配置项，懒创建、缓存上限、样式复用均为常量，不落配置面。

## Risks / Trade-offs

- **样式复用对 docx-preview 版本敏感**：片 1+ 复用片 0 样式依赖 docx-preview 0.4.1 的内部产物结构。锁版本 0.4.1（`package.json` 已锁）+ 构建期补丁（`scripts/docx-preview-patches.mjs`，版本锁 + 幂等 + `--check`）+ 单测断言补丁在位（style 节点数 = 1），升级时先跑补丁校验与快照。
- **HTML 缓存上限与内存权衡**：LRU ≤8 片 × 数百 KB ≈ 数 MB，抬高首帧稳态；上限为常量，若 release 基线吃紧可下调（不调配置面）。
- **懒创建改变「后台预热」语义**：首次打开 overlay/history 有首开延迟，估 <200ms（WebviewWindowBuilder + WebContent spawn）；用户可感知但可接受，换来 -92MB baseline。
- **滚动峰值护栏数值未定**：TBD 期间 spec 的滚动峰值条款为「不无界增长 + ≤1.2×」代理断言，release 基线测得后回填数值。
- **release 基线未测**：#3389 后 release 流式恢复，但 release 内存数字待 T4 实测；本 change 的数值回填依赖 T4。

## 验证策略

- **单测**：片 1+ 样式复用（片 0 样式文本被复用、片 1+ 不重跑 renderStyles）、HTML 缓存命中/失效/LRU 上限/切文件清空、锚点重放正确性。
- **e2e**：A-1.4 口径改写（首帧稳态 ≤512MB、滚动两遍峰值 ≤1.2×、不崩）、回滚重挂走缓存路径、编号跨片连续不回退。
- **release 基线探针（T4）**：release 构建重跑 #3374 同协议（0.5s 采样 app + 全部 WebContent），测首帧稳态 / 滚动峰值 / 静置 30s，回填 A-1.4 滚动峰值护栏数值。
- **真机确认（DQ-9）**：WKWebView 内存/GC 行为 headless 不复现，T4 须附真机证据（双路径：真机探针 + headless 防退化）。
