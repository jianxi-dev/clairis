# 设计 — viewer-stream-open

spec issue: 待建（G0-PRE 1b 后回填）。输入对账（七列，7 行）固化在该 issue `## 输入对账` 段（确认：按默认，#1 首帧要全保真；#6 全格式秒开）。本 change 承载 docx 流式切片（方案 B）、编号跨片实验修复、全格式秒开定标与 A-21 口径修订。实测脚本与原始数据落 `.artifacts/perf-baseline/`（新增流式对比与 pdf / 大 pptx / 大 xlsx 台账）。

## Context（现状与实测）

上一 change 放开 64MB 上限后，33MB docx 走的仍是**全量 `renderAsync`**：parse + render 单调用完成，`parseAsync` 对 45.7MB XML 单条 ≈3s（主规格 A-21 已注明「docx-preview 架构硬底」），首屏实测 6.4s（负载下 9.8s）、DOM 19.3 万、峰值堆 280MB（负载下 493MB，贴近 512MB 上限）。

本 change 的技术前提（全部一手核验）：

| 前提 | 证据 |
|---|---|
| docx-preview 的 parse 与 render 可分离 | `node_modules/docx-preview` 导出 `parseAsync` / `renderAsync` / `renderDocument`（2026-12-22 实查） |
| `DOMParser` 依赖 DOM，**不可进 Web Worker** | 浏览器 API 约束；docx-preview 无增量 / 流式 API，Worker 方案（旧方案 D）排除 |
| Rust quick-xml 流式解析极快 | 1.29MB XML 结构解析 4.6ms（`.artifacts/perf-baseline/rust-results.json` `structureMs`）→ 45.7MB 线性外推 ≈175ms |
| 分片 parse+render 每片可压在 <1s | 3MB 片 ≈ parse 250ms + render ≈300ms + sanitize ≈72ms ≈ 620ms（按基线分阶段耗时线性外推） |
| 33MB 全量 DOM 总量不变 | 流式只改「何时建 DOM」，总节点 / 总内存量级与全量渲染一致 |

## Goals / Non-Goals

**Goals**

- 33MB docx（`document.xml` 45.7MB 量级）打开后**首帧 ≤1.5s 呈现全保真内容**（真实样式 / 表格 / 图片 / 编号，非简化快照）；完整内容 ≤8s 全部挂载。
- 挂载全程无 >1s 主线程长任务（每片工作单元 <1s）；内存峰值 ≤512MB。
- 滚动随时可用：滚动处优先补片，滚动到底正文完整。
- 切片 / 组装失败自动回退现行全量渲染路径（不拒绝、不白屏；损坏文件仍走错误态）。
- 全格式秒开定标：pdf 应用内首帧实测、大 pptx / 大 xlsx 实测，逐格式台账（≤1.5s 口径）落 `.artifacts/perf-baseline/`。
- 常规文件（≤10MB）行为与首屏指标不变（回归）。

**Non-Goals**

- 不做 pptx / xlsx / pdf / html 的实现改动（1.4 定标票只测不改；缺口修复另行立票）。
- 不做自研 docx 渲染器（方案 C，范围过大）。
- 不做 Worker 解析（DOMParser 无 DOM 环境，不可行）。
- 不改变 docx 预览的安全模型（DOMPurify 白名单、零执行、图片 data URL，逐片沿用）。
- 不新增配置项（切片大小为常量，见「数据面」）。

## 决策

### D1 方案 B：Rust XML 切片真流式（主线）

现状：全量 `renderAsync` = 3s parse（单条长任务）+ 2.7s render + 1.1s sanitize，首屏 6.4s 起步，且 parse 期间全程白等。

决策：Rust 新增两个命令——
1. `docx_stream_manifest(path)`：quick-xml 流式扫描 `document.xml` 顶层块（`w:p` / `w:tbl` 等 body 直子），按**累计 XML 字节 ≈3MB** 切成 N 片，返回 manifest `{ totalXmlBytes, slices: [{ index, blockCount }] }`（不传大字节，manifest <10KB）。
2. `docx_stream_slice(path, index)`：按需组装**该片的独立 zip** 并返回字节——内容 = 该片顶层块包在 `<w:body>`（片尾补该处 sectPr 上下文）+ `styles.xml` / `numbering.xml` / `settings.xml` / `theme` 全量 + `[Content_Types].xml` +该片 rels 引用的媒体文件（文档级 rels 解析在 Rust，媒体按引用集去重，不重复打包 33MB media）。

前端首帧 = 取 manifest → 取片 0 → `renderAsync` 全保真渲染 → 挂载。预期首帧 = Rust 扫描 ≈175ms + 片 0 zip 组装 + IPC/fetch + parse ≈250ms + render ≈300ms ≈ **0.6–1.2s**。

**切片大小取 3MB 的论证**：每片工作单元（parse 250ms + render 300ms + sanitize 72ms）≈620ms < 1s longtask 约束；片太大（≥6MB）单元超 1s 违反 A-21，片太小（<1MB）则 15+ 片的逐片 zip / 样式重复开销抬升总时长。3MB → 45.7MB ≈ 15 片。

**降级回退**：切片扫描失败（畸形 XML / 单块超限）/ 片 zip 组装失败 → 回退现行全量 `renderAsync` 路径（字节已在手）；回退不重试切片，避免循环。损坏文件（zip 打不开）仍走既有错误态。

### D2 逐片渲染管线与调度

现状：`renderDocxToContainer` 一次调用全量渲染 + 全量净化 + 全量锚点。

决策：`DocxViewer` 正文区改为**按片串联的容器**（`<div class="docx-slice" data-slice="N">`，片内仍是 docx-preview 的 `section.docx > article` 结构）：
- 每片独立走既有管线：`renderAsync` → `sanitizeDocxDom` → `applyDocxTableInfo` → `enhanceDocxLayout` → `markDocxThemeColors`（全部已是逐容器幂等函数，复用不动）。
- **锚点逐片对位**：manifest 带每片 blockIndex 区间；片 k 的 article 直子 ↔ 结构层 `units` 中该区间的单元（全局 units 仍来自 `read_docx_structure_document`，一次取全量——451 单元 JSON 量级可忽略）。
- **调度**：片 0 立即渲染即首帧；后续片在 idle 逐片挂载（每片之间让出主线程，`requestIdleCallback`/`setTimeout 0`，用户交互 / 滚动时暂停批量挂载）；**滚动补片**——用户滚到未挂载区时，跳过队列优先挂载含视口的片（manifest 的字节区间可估算片位置）。
- **大纲**：每片挂载完成后增量重建大纲（`buildDocxOutline` 按已挂载 DOM 跑，标题计数器跨片在 1.3 一并处理）。
- **内存纪律**：片 zip 字节在渲染完成后即释放（不缓存到 docxCache）；docxCache 只缓存 manifest 与结构 units；页签切换重开时走缓存 manifest + 按需重取片。

### D3 编号跨片连续（实验票先行 → 落地修复）

现状 / 风险：每片是独立容器独立渲染，docx-preview 的自动编号走 CSS counter（`counter-reset` 按容器），**编号列表跨片会重启错号**（片 0 结束于 12，片 1 从 1 开始）。标题编号（`::before` counter）同理。

决策：先实验票验证真实影响面（合成含跨片编号列表的测试 docx，>3MB 使列表横跨片边界），再在**同一 change 内落地修复**。候选方案（实验定）：
- **候选 a（优先）**：挂载片 k 时，读片 k-1 尾部各 counter 的终值，对片 k 容器写 `counter-reset` 覆盖（前端纯 DOM/CSS，无 Rust 改动）；
- **候选 b**：Rust 切片时顺带解析 numbering 计数（numId→level→计数），manifest 携带每片起始 offset，前端换算成 counter-reset。
实验结论与所选方案记录在票面与本文档台账段（D3 修订行）。

### D4 全格式秒开定标（1.4 票）

现状：pdf 从未应用内实测（探针环境 embedpdf 首屏 >30s 超时）；大 pptx / 大 xlsx 无真实大文件实测。

决策：定标票产出**逐格式首帧台账**（`.artifacts/perf-baseline/format-first-frame.md` + 原始 JSON）：pdf 用 `npm run tauri dev` 应用内实测（脚本化截图 / PerformanceObserver 探针走真机 webview）；大 pptx / 大 xlsx 用合成文件（复制现有真实文件内容扩容到 ≥30MB 量级）走既有 headless 探针。口径统一「**首帧全保真 ≤1.5s**」（html 的外链增强 ≤2s 维持 A-22 口径）。判定：达标 → 记录收档；缺口小（单点优化）→ 本 change 追加修复票；缺口大（架构级）→ 另立 change 并在台账标注。

### D5 A-21 口径修订

A-21 现行「首屏 ≤12s（parseAsync 硬底豁免 longtask）」随本 change 废止：流式后不存在 3s 单条解析，**不再需要长任务豁免**；首帧 ≤1.5s / 完整 ≤8s / 全程无 >1s longtask / 切片失败回退写入主规格（合并后 sync）。

## 数据面

无。本 change 不触及数据面路径清单内文件、不新增持久化字段、不改配置项 / 主题 / 图标 / 菜单 / 轮盘 / 开关；切片大小 3MB、idle 间隔、回退策略均为**常量**。`./scripts/cw-data-surface.sh new viewer-stream-open` 已跑（G0）：SKIP（未命中信号）。

## Risks / Trade-offs

- **完整 ≤8s 的开销预算**：15 片的逐片 zip 组装 / fetch / 样式重复注入有乘数开销；若实测超 8s，加大片到 4MB（仍 <1s 单元）并合并连续片挂载，锚点口径按实测回调（G1 内以实测为准，G4 前不得静默放宽）。
- **内存峰值**：全量 DOM（19.3 万节点）+ 15 片瞬时 zip 字节；负载下改前已测得 493MB——流式必须**逐片释放** zip 字节与中间态（D2 内存纪律），1.5 真机复测；若仍逼近 512MB，片渲染改「挂载后立即丢弃片字节」已在 D2。
- **样式重复注入**：N 片各注入一份 `<style>`（同名类重复规则无害但体积 ×N）；styles.xml 大的文档需实验票评估是否合并去重（并入 1.3 实验范围）。
- **页眉页脚 / 分节边界**：片边界落在分节中段时，片内补 sectPr 上下文可能与原文档页眉页脚渲染有差；实验票核对跨片页眉页脚一致性，不可接受则改按 section 边界切片（对账 #3 的另一解）。
- **编号修复方案未定**：D3 两个候选都可行但实验前不定；实验票结论必须回写 design 台账后才允许 1.3 关票。
- **WKWebView 未测**：全部实测在 Chromium headless；WKWebView 的 idle 调度 / 内存 / 首帧需 `npm run tauri dev` 真机确认（1.5 票），e2e 仅防退化守卫。
- **pdf 结果未知**：1.4 若测出 pdf 首帧缺口，修复票规模取决于根因（embedpdf 初始化 / worker / 传输）；大缺口另立 change，不在本 change 强行并入。

## 验证策略

- 基准：`.artifacts/perf-baseline/` 新增流式脚本（manifest → 逐片 → 全量挂载分阶段计时），优化前后对比首帧 / 完整 / longtask / 内存 / DOM。
- 断言：`PerformanceObserver('longtask')` 无 >1s；`performance.memory` 峰值 ≤512MB；首帧 = 片 0 渲染完成首帧绘制；完整 = 最后一片挂载完成。
- e2e：分片渐现（首帧后 DOM 增长）、滚动补片（滚到中部该处内容出现）、编号跨片连续（合成文档）、回退态（切片失败不白屏）、既有 docx 用例全绿。
- Rust 单测：切片 manifest 块边界正确（与结构层 units 对齐）、片 zip 组装（rels 媒体引用集正确、畸形 XML 返回可回退错误）。
- 真机：`npm run tauri dev` 手点 33MB docx 全路径 + WKWebView 首帧 / 内存记录（标注「需真机确认」）。
- 机检：`./scripts/cw-data-surface.sh new viewer-stream-open`（已跑 SKIP）；锚点 `./scripts/cw-conformance.sh generate/lock/verify viewer-stream-open`；拆票 `./scripts/cw-tickets-check.sh --change viewer-stream-open`。

## 决策台账（append-only）

| 日期 | 决策 | 依据 |
|---|---|---|
| 2026-12-22 | D1 方案 B 切片流式为主主线，方案 A 简化快照废弃 | 用户裁决「#1 首帧要全保真」；方案 A 首屏无表格/图片与全保真冲突 |
| 2026-12-22 | 切片大小 3MB 常量 | 每片工作单元 <1s longtask 约束 + 总片数开销平衡 |
| 2026-12-22 | D2 裁定：docxCache 保留**片 0 字节**（实测 ≈0.2MB）以加速二次打开；片 1+ zip 字节照旧不缓存、挂载后即释放 | 1.1 实现 + 探针实测；D2「片 zip 字节不缓存」按片粒度执行，缓存目标仅限已挂载首片 |
| 2026-12-22 | 片 zip 附带 `word/fontTable.xml`（存在时）；sectPr 取**文档最终 sectPr** 逐片附带 | code-review 裁定：无害超集；「该处 sectPr」的精确化由 1.3 跨片页眉页脚实验复核后决定 |
| 2026-12-22 | D1 回退范围精确化：切片扫描失败或首帧片（片 0）组装失败回退全量渲染；后续单片（片 1+）取字节 / 组装 / 渲染失败跳过该片并继续挂载其余片（不整页回退） | 1.2 逐片调度落地 + code-review：整页回退会丢弃已挂载首帧，D1「回退」指首帧路径；A-4.1 与 spec delta 措辞同步修订 |
| 2026-12-22 | D2 滚动片定位口径修正：manifest 无字节字段（仅 index / blockCount / blockIndexStart），「字节区间估算」不可得，改用累计块数比例近似纵向位置 | 1.1 Rust manifest 契约已锁定 + 1.2 实测；片大小差异大时为近似，足以决定优先挂载哪一片 |
| 2026-12-22 | D3 结论：1.2 实现下跨片编号**已连续**，无需候选 a/b 修复；不变量=保持 `inWrapper:false`（编号样式写 `:root { counter-reset: … }`，全文档共享 html 级 counter）+ `insertSliceHost` 按 data-slice 顺序落位（DOM 顺序=文档顺序） | 1.3 实验（>3MB 合成跨片编号夹具，真实浏览器）：片 0 末项 12 → 片 1 首项 13、标题编号 1 → 2、嵌套 20.1；跳号挂载 1,0 亦连续；e2e `docx-cross-slice-numbering.spec.ts` 锁实际编号，单测 `docxCrossSliceNumbering.test.tsx` 锁 `:root` 不变量 |
| 2026-12-22 | D3 实验：styles 重复注入**不存在**——docx-preview `renderAsync` 每次先清空 `styleContainer` 再写入当前片样式（2 片实测 3 个 `<style>` / 2047 字节，恒定单份）；无需合并去重 | 1.3 实验（style 探针 + e2e；`renderAsync` 源码 `styleContainer.innerHTML = ""` 核对） |
| 2026-12-22 | D3 实验：页眉页脚现状=**跨片一致缺失**（Rust 切片 zip 复用整份 document.xml.rels 但未复制 header/footer 部件 → docx-preview `findPartByRelId` 返回 undefined 静默跳过，不报错）；若把部件带进片 zip 则每片各渲染一份（2 片实测 header=2 / footer=2，片边界重复）。判定：相对全量渲染是保真缺口，建议切片补带页眉页脚部件（接受每片首尾各一份；若全局只首尾一份需去重或按 section 切）→ 已开 [bug] 票跟踪 | 1.3 实验（e2e 两态 + 截图 `.artifacts/3089/headers-with-parts.png`；Rust `build_docx_stream_slice` 源码核对） |
| 2026-12-22 | 真机首开优化（#3116）：Rust 会话缓存已解压 XML/块边界/manifest（path+mtime+len），字节级 `scan_top_level_blocks` 替代逐事件 quick-xml，片 zip fast-deflate + 已压缩媒体 STORED；前端流式首帧先 manifest→片 0、不先取整份字节、全量结构解析后台就绪后补锚点/表格版面/大纲 | 真机 33MB 首开 ~10s；Rust debug 计时 structure 5.1s+manifest 2.5s+slice0 3.5s；优化后 manifest 0.66s/slice0 0.83s，运维手册 slice0 1.64s→0.13s |
| 2026-12-22 | 真机复测修复（#3118）：片 1+ 显式参数改按 `DocxStreamSlice` 直接组装（修临时 manifest 索引越界导致片 1+ 全失败）；首片预算 600KB（其余片 3MB）——33MB 文档片 0 由 1225 块/2.6MB 降为 370 块/325KB | 真机 #3116 后首开 6s/切页签 1s；debug 计时 manifest 0.5s、片 0 组装 0.73s→0.39s；`read_docx_stream_slice(index≥1, Some/Some)` 之前必报越界 |
| 2026-12-22 | 页签 keep-alive（#3115）：每面板保留最近访问的 4 个查看器页签常驻挂载，非活动 `display:none` + `aria-hidden`、活动 `display:contents`；关闭页签/移到别面板/LRU 才卸载；重型 docx/xlsx/pptx 另限 2 个；视频/音频不做常驻（全局播放器状态）；图片查看器首帧 `useLayoutEffect` 先测宽 + 4:3 占位（非 1×1/960 方块）+ `img.decode()` 预热 | 真机切页签 ~1s（重建+重新拿片 0/解码）；headless 实测隐藏图片 decode ≈2ms；旧 `viewer-isolation` 断言按隐藏壳更新；后端大图降采样预览另立后续票 |
| 2026-12-23 | 后台分片挂载暂停（#3156）：`DocxViewer` 新增 `active`（keep-alive 活动态透传），页签切走/隐藏立即取消后续分片调度、在途片完成后不续排，切回可见再续挂未挂载片；`scheduleIdle` 回退由 `setTimeout 0` 改为 50ms 让帧，`requestIdleCallback` 带 250ms timeout | 真机 keep-alive 后仍反馈：点其他页签 1–2s、开长图 5s、来回切换 3–7s；WKWebView 无 `requestIdleCallback` → 16 片背靠背占满主线程；单测+e2e 锁「切走片数不再增长 / 切回续挂完整」 |
| 2026-12-23 | docx 片级全量布局修复（#3160）：Vite 插件缓存 `docx-preview` 的 `computePixelToPoint()`（`globalThis.__biaoyuePixelToPointCache`，不再每片往 body 插临时 div 读 offsetWidth 强制全局布局），`optimizeDeps.exclude:["docx-preview"] + include:["jszip"]` 让 dev 过 transform 管线；片 1+ 用离屏 styleContainer（片 0 样式已覆盖全部片） | WKWebView 探针：片渲染 0.27→0.96→3.4→3.9s（随已挂载片数线性恶化），切页签 3–5s 与 500ms `refreshTabStops` 强制布局重合；`experimental:true` 目录 tab 停靠需保留 |
| 2026-12-23 | docx 专用常驻滚动层（#3173）：docx 不再参与 `display:none↔contents` 切换，改用始终挂载的绝对层（自身 `overflow:auto`，`scrollTop` 天然保留），切页签仅改 `opacity/z-index/pointer-events`（不触发布局）；同面板重型 docx 常驻限 1 个；滚动持久化/恢复与面板滚动元素切到该层 | 第二轮 WKWebView 探针（#3160 后片渲染 0.85–1.2s/片）：切回 docx `active-change→paint` 2.4–6.7s、切走 2–4s，无片在途时仍成立 → 19 万节点 display 切换本身是 WKWebView 全量布局成本；`.content-scroll` 方案保留给非 docx |
| 2026-12-23 | docx 层隐藏改为纯 z-index 遮盖（#3175）：docx 层不再切 `opacity`/`pointer-events`/`aria-hidden`，仅 `z-index:5/0`；非活动时由不透明 `background:var(--app-bg)` 的 `.content-scroll`（`z-index:1`）盖住；属性栏宿主相对定位 `z-index:1` | 第三轮 WKWebView 探针：opacity+pointer-events(继承)+aria-hidden 切换仍 0.7→4.2s（随片数）；仅 z-index 后 17 片全挂载切换 0.1–0.5s（242/223/184/358/110ms…）。残留离群 ~5s 重绘、在途片挡点击 ~1s、滚动空白另跟进 |
| 2026-12-23 | 切图与滚动空白收口（#3179）：① 图片页签也走专用常驻层+纯 z-index 遮盖（`data-image-layer`，不切 display）；② Rust 片 zip 全 STORED（IPC 瞬态不必 deflate）+ 会话缓存 `final_sect_pr`/`document_open_tag`（不再每片扫 45.7MB）+ 非首片预算 3MB→1.5MB（33MB 文档 33 片，单次取片 600–800ms→58–214ms）；③ 后台挂载让帧 50→150ms，交互暂停扩到全局 pointerdown/keydown/wheel/touchstart（点击标签栏/其他 UI 立即让路）；④ ImageViewer >6MP 图片首帧后 canvas 生成 960px 宽低清位图显示（webp/PNG 回退），缩放 >100% 切回原图 | 真机 #3175 后：切长图偶发 5s（display 切换 35MP 位图）；滚动空白=未挂载片取+渲染 ~1.6s/大图 35MP 光栅化；debug 实测新取片 58–214ms/片；e2e 26 条全绿 |
| 2026-12-24 | 滚动空白与长图收口（#3183）：① 详设滚动补片改为「滚近底部→按文档顺序挂下一个未挂载片」（旧按已挂载高度比例×全文档块数会跳到尾部片致中间空白；队列跳过重复/已挂载）；② 撤销前端 canvas 降采样（35–64MP drawImage/toBlob 在 WKWebView 主线程过重），新增 Rust `read_image_preview` 用 `/usr/bin/sips --resampleWidth 960` 生成 960px 宽 JPEG 缓存（实测 35MP JPEG 0.28s / 64MP PNG 0.49s，输出 355–746KB；<700KB 不生成；非 macOS/失败返回 null），前端 100% 及以下显示预览、>100% 用原图 | #3180 后真机：长图/详设滚动偶发加载不出/需等；e2e 23 + docxStream 24 + image_preview 单测全绿 |
| 2026-12-24 | 长图清晰度/缩放闪跳/滚动空白（#3185）：① 预览宽度按 DPR：`maxWidth = 960 * min(devicePixelRatio, 2)`（Retina 1920px，1:1 清晰）；② 双 img 叠层：原图 `<img data-testid=image-preview-img>` 始终预载隐藏，预览层 `image-preview-lowres` 独立绝对层，`scale<=1.001` 显示预览、>100% 切原图仅切 `visibility`（不换 src、不重新解码 → 无闪跳/等待）；③ 预览就绪前只显示占位（不先绘制 35MP 原图、不中途换 src 闪白）；④ 详设非首片预算 1.5MB→1MB、让帧 150→100ms | 真机 #3184 后：默认模糊（960 物理像素在 Retina 被放大 2×）、缩放 flash、滚动空白；全屏/切回应用卡顿（WKWebView 重合成）另记遗留 |
| 2026-12-24 | 缩放几何回归修复 + 切回黑屏兜底（#3188）：① 手势/缩放锚点/探针改用恒定存在的包装层 `wrapperRef`（双 img 共同父级，显式尺寸），transform 只做 translate/scale（内部 img 已带 rotate）——原图按需挂载后 imgRef 会消失导致捏合无反馈、提交后跳位；② 新增 240px 微缩图层（`read_image_preview maxWidth:240`，几十 KB）常驻最底层，应用切回/大位图重解码期间先显示模糊小图不再黑屏 | 真机 #3186 后：缩放先跑右侧再居中、切回长图黑屏；e2e image/keepalive/docx 15 + docxStream/fileKind 63 全绿 |
