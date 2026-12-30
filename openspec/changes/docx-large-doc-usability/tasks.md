# 任务：docx-large-doc-usability

> 1 任务 = 1 票；票标题前缀 `[change=docx-large-doc-usability/<任务号>]`。
> 验收锚点：`openspec/changes/docx-large-doc-usability/anchors.md`（TBD，随实现补）。
> 依赖：T4 依赖 T1、T2、T3；T2 与 T3 相互独立，且均独立于 T1。

## P1 可用性 + 内存护栏

- [ ] T1 overlay/history 窗口懒创建：`src-tauri/src/lib.rs:336`（overlay）与 `:355`（browser-history）从 `setup`  eagerly 创建改为按需懒创建，内存中维护「已创建」标记；`show_overlay_window` / `hide_overlay_window` / `set_overlay_pinned` / ⌘⇧. 回调 / `browser_show_history_window` / ⌘Y 回调统一走「取或建」helper；创建失败冒泡 `AppError` 不 panic。**做什么**：把两个与 docx 无关的 WebKit WebContent 进程从每次启动常驻改为首次使用才创建。**为什么**：#3374 实测这两窗常驻 ~92MB baseline footprint，计入 A-1.4 口径却与阅读无关；懒创建直接 -92MB，抬升首帧稳态余量。**验收**：启动后未触发 overlay/history 时 footprint 基线较改前下降（目标 ~92MB 量级）；首次 ⌘⇧. / ⌘Y 仍正常打开对应窗口（首开延迟 <200ms）；窗口创建失败时对应命令返回错误、主窗口与 docx 阅读不受影响。锚点：design D2。
- [ ] T2 片 1+ 样式复用（docx-preview 0.4.1 wrapper 前置判断）：`src/lib/docxRender.ts` 的 `renderDocxSlice` 对片 1+ 复用片 0 已生成的样式产物，跳过 `renderStyles` 全量重跑（styles/numbering/theme 重解析 + ~190KB CSS 重生成）。**做什么**：片 0 渲染时快照 styleContainer 的 `<style>` 文本；片 1+ 传入该快照并绕开 docx-preview 的样式重生成。**为什么**：Oracle 评审在 docx-preview 0.4.1 源码确认每片重生成 ~190KB CSS 写入 detached host、WebKit 从不解析，纯浪费，是「每次渲染固定成本」主分量。**验收**：片 1+ 渲染不再重跑 renderStyles；单测快照片 0 样式文本被复用、片 1+ 样式宿主内容不再被重写为全新 CSS；视觉保真不回退（编号/表格/图片与片 0 一致）。锚点：design D3。锁 docx-preview 0.4.1。
- [ ] T3 已访问片 HTML 缓存（LRU 有界）：`src/components/Content/DocxViewer.tsx` 按 `(sliceIndex, contentHash(slice 字节))` 缓存净化后 HTML 字符串，LRU ≤8 片，切文件清空；回滚重挂命中缓存时跳过 `renderAsync` + DOMPurify，改为插入缓存 HTML 并重放锚点/编号/标题标记/`data-slice`。**做什么**：回滚重挂已访问片时不再重新取字节渲染，直接复用净化后 HTML。**为什么**：Oracle 3.4 D3-③，回滚场景省掉 renderAsync + DOMPurify 全量成本。**验收**：回滚重挂命中缓存（不触发 `docx_stream_slice` + `renderAsync`）；锚点/编号重放正确；LRU 上限 8 片生效；切文件后缓存清空；内存上界约数 MB 计入首帧稳态预算。锚点：design D4。
- [ ] T4 release 基线测量 + A-1.4 护栏数值回填 + 真机验收收口：release 构建重跑 #3374 同协议（0.5s 采样 app + 全部 WebContent `phys_footprint`），测首帧稳态 / 滚动峰值 / 静置 30s；把滚动采样峰值护栏数值回填 `specs/reading/spec.md` 的 MODIFIED A-21（替换 TBD）；真机验收 33MB 从头滚到第 101 片 + 反复开合。**做什么**：补齐 release 基线数字，回填 spec 护栏数值，收口真机可用性。**为什么**：#3389（PR #3390，6d007c9e）后 release 流式恢复（contentHeight 320891），但 release 内存基线待测；A-1.4 滚动峰值护栏当前为 TBD。**验收**：release 基线探针报告落档（首帧稳态 / 滚动峰值 / 静置 30s）；spec 滚动峰值数值回填、TBD 消除；真机证据（DQ-9 双路径）附于票上；A-1.4 验收断言（不崩 + 两遍峰值 ≤1.2×）通过。锚点：design D1。依赖 T1、T2、T3。
