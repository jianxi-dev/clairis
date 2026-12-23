# tasks — excalidraw-editor

> 1 任务 = 1 票；票标题前缀 `[change=excalidraw-editor/<任务号>]`。
> 验收锚点：`openspec/changes/excalidraw-editor/anchors.md`（R-1..R-6）。
> 对账：spec issue [#3161](https://github.com/jianxi-dev/clairis/issues/3161) `## 输入对账（10 条）`（全按默认；四格式 / 内嵌白板 / 导出一次性纳入 v1）。
> 依赖：1.1 为底座；1.2 依赖 1.1；1.3 依赖 1.2；2.1 依赖 1.2；2.2 依赖 2.1；2.3 依赖 2.2；2.4 依赖 2.1；2.5 依赖 1.1；3.1 依赖 1.3 / 2.2 / 2.3 / 2.4 / 2.5。
> 无数据面（见 design.md `## 数据面`，`cw-data-surface.sh new` 已跑 SKIP）。

## 1. 编辑引擎接入与原生态编辑

- [ ] 1.1 `[change=excalidraw-editor/1.1]` 依赖接入 + 构建补丁流水线 + 编辑入口动态加载（默认只读 → 点「编辑」进入官方编辑器；本地字体；离线零远程 / CSP）
  - 用户可见结果：打开 `.excalidraw` 仍是既有只读预览（不加载编辑引擎）；点「编辑」后 150ms 内进入可编辑画布；全程无任何远程请求、CSP 零违规
  - 实现：`package.json` pin `@excalidraw/excalidraw@0.18.1`；`vite.config.ts` 补丁流水线（本地 7 拉丁字族 ~368,908 B、去 `ASSETS_FALLBACK_URL` CDN 回退、eval-free 字体子集器 3 处改写、pica 1 + image-blob-reduce 2 的 `data:`→`blob:` worker、替换 `browser-fs-access` 为主机适配、严格 pattern 检查失败即构建失败）；`ExcalidrawViewer.tsx` 加「编辑」入口 + 动态 `import()` 编辑态宿主（独立 chunk、主题跟随、CSS 作用域隔离）
  - e2e：`e2e/tauri/excalidraw-editor.spec.ts`（默认只读无编辑 chunk → 点「编辑」→ 画布可编辑 → 退出回只读）；构建期断言（pattern 检查 + 无 CDN 字体回退 + 无 `unsafe-eval`）
  - 视觉锚点：design-system:§5 圆角与阴影；design-system:§7.1 控件密度
- [ ] 1.2 `[change=excalidraw-editor/1.2]` 原生态 `.excalidraw` 编辑态页签 + 手动保存 / ⌘S + 原子写 + `base_sha256` 冲突拒绝
  - 用户可见结果：编辑态按 ⌘S 或「保存」把改动原子写回原文件；文件被外部改过后保存收到可读冲突提示且不覆盖外部改动；关闭 / 离开页签有未保存改动时被拦截
  - 实现：Rust `read_excalidraw_source`（原始 JSON + `base_sha256` + 格式）与 `save_excalidraw_document`（`base_sha256` 校验 + 扩展名守卫 + 32MB 上限 + 复用 `save_file` 的 temp+rename 原子写）；`MAX_DIAGRAM_TEXT_BYTES` 2MB → 32MB；`stores/index.ts` `isReadonlyPreviewKind` 改为按页签编辑态放行；`App.tsx` 保存 / 自动保存 / 关闭守卫感知编辑态；`ContentArea.tsx` excalidraw 分支编辑态切换
  - e2e：编辑 → ⌘S → 文件字节变化且只读预览刷新；冲突态（外部改文件后保存）→ 拒收 + 磁盘不变 + 编辑仍脏；脏关闭守卫
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.3 `[change=excalidraw-editor/1.3]` 数据保真与守卫：原始 JSON merge（保留 `source` / 未知字段）+ 32MB 上限 + 脏状态 / 关闭守卫 + 自动保存跳过
  - 用户可见结果：保存后原文件的 `source` 与未知顶层字段仍在；`appState` / `files` / 元素 id 更新；超 32MB 源整体失败并给可读提示；编辑态不自动保存
  - 实现：保存时把 `serializeAsJSON` 产物 merge 回原始顶层 JSON（保 `source` / 未知键，更新 `appState` / `files` / id）；32MB 上限整体失败 + 聚合告警；脏状态接入 tab store；自动保存对编辑态 excalidraw 跳过
  - e2e：含 `source` / 未知顶层键的夹具保存后逐字段断言；32MB+ 夹具整体失败；自动保存不触发写盘
  - 视觉锚点：design-system:§7.1 控件密度

## 2. 多格式容器与导出 / 内嵌

- [ ] 2.1 `[change=excalidraw-editor/2.1]` `.excalidraw.md` 兼容（Obsidian：`json` / `compressed-json` LZString 读写 + 原位回写）
  - 用户可见结果：打开 `.excalidraw.md` 显示只读白板；点「编辑」可改；保存后 `## Drawing` 块按**原编码**（`json` 或 `compressed-json`）回写，frontmatter / 正文其余字节不变；`locked` / 缺块给可读错误
  - 实现：Rust 解码 `## Drawing` 的 ```` ```json ```` / ```` ```compressed-json ````（LZString `decompressFromBase64`）；写回保持同一编码与折行，其余字节逐字节保留；`locked` / 缺块显式错误态；`fileTypeOf` / `detectFileKind` 识别 `.excalidraw.md` 复合扩展名
  - e2e：`compressed-json` 与 `json` 两种样本打开 → 编辑 → 保存 → 重开（往返）；`locked` / 缺块错误态；frontmatter 字节不变断言
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 2.2 `[change=excalidraw-editor/2.2]` `.excalidraw.svg` / `.excalidraw.png` 内嵌 scene 读写 + 编辑保存（重导出图片并内嵌 scene）
  - 用户可见结果：打开 `.excalidraw.svg` / `.excalidraw.png` 显示只读白板；编辑保存后生成新图片且仍内嵌可再编辑场景
  - 实现：Rust 解码 SVG metadata `application/vnd.excalidraw+json`（version 1/2，base64 → `{version,encoding:"bstring",compressed,encoded}` → inflate）与 PNG 首个 `tEXt` chunk（keyword `application/vnd.excalidraw+json`）；写路径走官方 `exportToSvg` / `exportToBlob`（带内嵌 scene）后 Rust 原子写；复合扩展名识别
  - e2e：SVG / PNG 样本打开 → 编辑 → 保存 → 重开（场景往返）；损坏 / 无内嵌 scene 错误态
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 2.3 `[change=excalidraw-editor/2.3]` SVG / PNG 导出（另存 + 内嵌 scene + 不改原文件）
  - 用户可见结果：编辑态点「导出 SVG」/「导出 PNG」→ 主机另存对话框 → 得到带内嵌 scene 的副本；原文件字节不变
  - 实现：编辑态工具栏导出按钮 → `save_binary_as_file`（扩展 svg 分支）→ 官方 `exportToSvg` / `exportToBlob`（带内嵌 scene）→ Rust 原子写；导出不改原文件
  - e2e：导出 SVG / PNG → 断言内嵌 scene 可重开；原文件 sha256 不变
  - 视觉锚点：design-system:§7.1 控件密度；ledger:excalidraw 编辑工具栏（excalidraw-editor）
- [ ] 2.4 `[change=excalidraw-editor/2.4]` Markdown 内嵌白板（`![alt](x.excalidraw|.excalidraw.md)` 内嵌只读预览 + 「编辑白板」入口）
  - 用户可见结果：Markdown 正文里 `![alt](x.excalidraw)` / `![alt](x.excalidraw.md)` 显示内嵌只读白板（不加载编辑引擎）；点「编辑白板」进入编辑；`.excalidraw.svg` / `.excalidraw.png` 仍是图片；缺失 / 损坏出可读回退，移除后无残留
  - 实现：`classifyFileEmbed` / `fileEmbed` / `renderers/markdown.ts` 新增 `excalidraw` embed kind（复用只读渲染，不加载编辑 chunk）；块上「编辑白板」入口；`.excalidraw.svg` / `.excalidraw.png` 保持图片内嵌；缺失 / 损坏回退
  - e2e：Markdown 内嵌白板渲染 → 编辑入口 → 退出无残留；缺失目标回退
  - 视觉锚点：design-system:§7.1 控件密度；ledger:Markdown 内嵌白板（excalidraw-editor）
- [ ] 2.5 `[change=excalidraw-editor/2.5]` 依赖审计更新（`docs/delivery/format-viewers-dependency-audit.md` §2.6；`no-ui-impact`）
  - 用户可见结果：审计文档反映「采纳 0.18.1 + 补丁条件」，维护者升级有据
  - 实现：更新 §2.6 结论为「采纳 `@excalidraw/excalidraw@0.18.1` + 补丁条件」（31 直接依赖 / 302 lock 条目 / 46.8MB unpacked / Xiaolai 12.67MB 排除 / 7 拉丁 368,908B / MIT）；记录补丁清单与 pattern 检查
  - e2e：无（纯文档）
  - 视觉锚点：无

## 3. 汇验

- [ ] 3.1 `[change=excalidraw-editor/3.1]` 全格式一体汇验 + e2e 四态 + state-coverage + 真机 WKWebView 清单 + QG-6 集成 checkpoint
  - 用户可见结果：四格式（`.excalidraw` / `.excalidraw.md` / `.excalidraw.svg` / `.excalidraw.png`）只读 → 编辑 → 保存 → 重开全链全绿；真机 WKWebView 首开 / 首次编辑 / IME / 剪贴板 / 内存有确认清单
  - 实现：扩展 `e2e/tauri/excalidraw-editor.spec.ts` 四态 + 四格式；`.artifacts/<票号>/state-coverage.json` ≥4 态 / 票；`.artifacts/excalidraw-editor/real-device-checklist.md`（标「需真机确认」）；QG-6 集成 checkpoint（构建 + 浏览器打开一次验证已交付项）
  - e2e：四格式 × 四态矩阵；导出；Markdown 内嵌；真机清单逐项手点
  - 视觉锚点：design-system:§7.1 控件密度

## 数据面

- 本 change 无数据面（`./scripts/cw-data-surface.sh new excalidraw-editor` 已跑 SKIP）；各票数据面字段写「无」。
