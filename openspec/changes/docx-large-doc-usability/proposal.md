# Why

docx-viewport-virtualization 落地后，#3374 的 P0 归因实测（4 轮，dev build，0.5s 采样 app + 3 个 WKWebView WebContent 的 `phys_footprint`）暴露 A-1.4 口径与当前栈不兼容：

| 口径 | 实测（dev build） |
|---|---|
| 首帧稳态（首帧后静置）总 footprint | 453–482MB（< 512MB，达标） |
| 渐进滚动到 `scrollPos≈169k`（约全篇 40%）采样峰值总 footprint | 978–1071MB |
| 滚完静置 30s 后总 footprint | 707–774MB |
| 每次挂载净增 | ≈13–14MB |

原始数据见 `.artifacts/3374/perf-3374-run{1..4}-timeline.csv`（本地，不入库）与 #3374 评论（含方法与原始输出）。

Oracle 架构评审（归档于 `docs/research/technical/2026-12-30-oracle-3374-docx-memory-review.md`）判定：

- 主因是**每次分片渲染的瞬态分配在 JSC/WebCore 统一 GC 惰性下的高水位堆积**（≈13–14MB/挂载 × ~40 次挂载 ≈ +530MB），静置 30s 只自然回收约一半。
- docx-preview 0.4.1 源码确认：`renderAsync` 每片都重新 JSZip inflate + `DOMParser` 全量解析 styles/numbering/theme，并重生成全部 CSS（~190KB）；片 1+ 的样式产物写进 detached host，WebKit 从不解析，**纯浪费**。
- 在当前栈与「app + 3 WebContent 采样峰值」口径下，**滚动峰值 ≤512MB 不可达**：即使滚动累积降为零，baseline 475MB 也只剩 37MB 余量；且 virtualization 的 D1 预算（47+340+120≈507MB）本就只有 5MB 余量。
- 图片解码非主因（去 `img[src]` 仅 -2% 峰值）；窗口半径 ±1→0 仅 -8% 峰值；切片 512→256KB 仅 -9% 峰值且静置后反升。

维护者裁定（2026-12-30）：A-1.4 的动机**不是对齐竞品内存数字，只要求大文档能正常打开、能顺畅查看、不崩不白屏**。据此 A-1.4 从「固定 ≤512MB 全程峰值」重定为「大文档可用性 + 内存安全护栏」：首帧稳态保留 ≤512MB，滚动过程改为「不无界增长」护栏，滚动峰值数值待 release 基线测量后回填本 change。

# What Changes

- **A-1.4 重定口径（C）**：`specs/reading/spec.md` 的 MODIFIED A-21 需求改写内存条款，首帧稳态（打开后不滚动静置 10s）SHALL ≤512MB（app + 全部 WKWebView WebContent 进程 `phys_footprint` 之和，release 构建，0.5s 采样）；滚动过程内存护栏改为「不无界增长」（全程滚动 0→第 101 片后静置 30s 回落或稳定）+ 滚动采样峰值护栏数值 TBD（release 基线测量后回填，预期数百 MB 量级而非固定 512MB）；验收断言改为「不触发系统内存压力导致 WebContent 崩溃/被杀」＋「重复滚动两遍后第二遍峰值不显著高于第一遍（≤1.2×）」。可用性条款（首帧 ≤1.5s、任意位置 ≤2s、tick-gap 无 >1s 长任务、编号连续、回退路径）全部不变。
- **D5 overlay/history 窗口懒创建**：`src-tauri/src/lib.rs:336`（overlay）与 `:355`（browser-history）当前在 `setup` 每次启动即创建，常驻 ~92MB WebKit footprint，与 docx 阅读无关却计入验收口径。改为按需懒创建（overlay：首次捕获/设置浮层调用；history：首次 `browser_show_history_window`），内存中维护「已创建」标记，既有寻址这两个窗口的命令在「尚未创建」时按需创建。
- **D3 churn 削减（片 1+ 渲染固定成本）**：片 1+ 复用片 0 已生成的样式产物，跳过 docx-preview `renderStyles` 的全量重跑（省掉每片 styles/numbering/theme 重解析 + ~190KB CSS 重生成）；并缓存已访问片的净化后 HTML 字符串（按片 index + 片字节 contentHash 键控，LRU ≤8 片，切文件清空），回滚重挂时跳过 `renderAsync` + DOMPurify，改为插入缓存 HTML 并重放锚点/编号。不改切片大小、虚拟化窗口与回退路径。
- **锚点与验收**：T4 承担 release 基线测量 + A-1.4 滚动峰值护栏数值回填 + 真机验收收口。

# Capabilities

## Modified Capabilities

- `reading`：MODIFIED A-21（超大文档视口虚拟化 → 超大文档可用性 + 内存护栏：首帧稳态 ≤512MB、滚动不无界增长、首帧 ≤1.5s、任意位置 ≤2s、无 >1s 长任务、编号连续、回退路径）。

# Impact

- 后端：`src-tauri/src/lib.rs`（overlay / browser-history 懒创建）、`src-tauri/src/commands/capture.rs` 与 `src-tauri/src/commands/browser_cmd.rs`（按需创建协议）。
- 前端：`src/lib/docxRender.ts`（片 1+ 样式复用）、`src/components/Content/DocxViewer.tsx`（已访问片 HTML 缓存 + 锚点重放）。
- 依赖：docx-preview 锁版本 0.4.1（样式复用经构建期磁盘补丁 `scripts/docx-preview-patches.mjs` 改其内部 `render`，版本锁 + 幂等 + `--check`，见 design D3 风险）。
- 测试：`src/__tests__/docxStream.test.tsx`（样式复用 / HTML 缓存行为）、`e2e/tauri/docx-stream-slice.spec.ts`（A-1.4 口径改写）、release 基线探针（T4）。
- 不影响：docx 非虚拟化的常规文件路径（≤10MB 仍走现有管线）；切片大小、虚拟化窗口、回退路径；数据面（无配置字段/主题/图标/菜单/轮盘/开关）。

---

*发现于 #3374 P0 归因实测（4 轮）与 Oracle 架构评审（`docs/research/technical/2026-12-30-oracle-3374-docx-memory-review.md`）；#3389（PR #3390，6d007c9e）已修复 release 构建内嵌生产 dist，release 流式可用（contentHeight 320891），release 基线内存待测。*
