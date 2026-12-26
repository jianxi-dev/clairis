# tasks — excalidraw-editor-3

> 1 任务 = 1 票；票标题前缀 `[change=excalidraw-editor-3/<任务号>]`。
> 验收锚点：`openspec/changes/excalidraw-editor-3/anchors.md`（R-1..R-11）。
> 对账：spec issue [#3247](https://github.com/jianxi-dev/clairis/issues/3247) `## 输入对账（12 条）` 已确认（其他默认 + #8 应用内浏览器 + #11 小赖字体/本地字体 + #12 缩放控件与快捷键；2026-12-26）。
> 依赖：1.7 依赖 1.1；1.10 依赖 1.1（共享官方 API 主题/缩放入口可选）；2.1 依赖 1.1–1.10。
> 无数据面（见 design.md `## 数据面`）。
> QG-6 集成 checkpoint：票数 ≥ 6，在 1.1–1.8 全部完成后由 2.1 执行（构建 + 浏览器逐场景打开记录「用户现在能看到什么」）。

## 1. 修正任务

- [ ] 1.1 `[change=excalidraw-editor-3/1.1]` 白板主题跟随（编辑态背景 + 官方 UI 暖色 token + 暗色预览预补偿）
  - 用户可见结果：编辑态画布背景跟随应用当前主题（亮 / 暗 / 暖 `--app-bg`）；暖色主题下官方工具条 / 岛屿按钮不再纯白、跟随应用暖色；暗色主题只读预览背景为 `--app-bg`（`#131316`）不再发灰反色；亮 / 暖预览不回归
  - 实现：抽出共享主题 / 背景解析（编辑与只读共用）；亮 / 暖用 `--app-bg` 原始值，暗色传预补偿色（经官方 `invert(93%) hue-rotate(180deg)` 后落在 `--app-bg`）；暖色覆盖官方 `.excalidraw` CSS 变量（岛屿 / 按钮 / 图标填充）为应用暖色 token；`viewBackgroundColor` 不取 scene 自带值
  - e2e：`e2e/tauri/excalidraw-theme.spec.ts`（亮 / 暗 / 暖编辑态背景 + 暖色官方 UI + 暗色预览背景 + 亮暖预览不回归）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.2 `[change=excalidraw-editor-3/1.2]` 进入编辑默认居中适配（忽略旧缩放 / 滚动）
  - 用户可见结果：从预览进编辑时内容按内容适配并居中于可视区，不停在左上 / 旧缩放
  - 实现：进入编辑忽略文件自带 scroll / zoom，`initialData.scrollToContent: true`（或 API ready 后 `scrollToContent(elements, { fitToContent: true })`）；编辑与只读映射共用「忽略旧视口」规则
  - e2e：`e2e/tauri/excalidraw-edit-center.spec.ts`（含偏移元素 / 旧 zoom 文档进入编辑后元素中心 ≈ 画布中心）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.3 `[change=excalidraw-editor-3/1.3]` zh-CN 语言包补齐全部缺失键（构建期补丁 + 校验）
  - 用户可见结果：编辑态官方引擎全部 UI 文案为中文，含字体选择器 tooltip「显示字体选择器」；无英文残留
  - 实现：扩展 `scripts/excalidraw-patches.mjs` 注入全部缺失 zh-CN 键的中文翻译，断言「zh-CN 缺失键数 = 0」；`vite.config.ts` `assertPatched` 校验；语言包本地打包零远程
  - e2e：`e2e/tauri/excalidraw-locale.spec.ts`（字体选择器 tooltip 中文、抽查 clearCanvas / toggleGrid / theme / hint 中文、无远程 locale 请求）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.4 `[change=excalidraw-editor-3/1.4]` 椭圆 / 菱形绑定文字双击编辑不变形（构建期补丁）
  - 用户可见结果：双击椭圆 / 菱形进入文字编辑时，已放得下的文字保持单行、容器尺寸不变；矩形 / 多行文本 / 保存往返无回归
  - 实现：构建期补丁修正官方 bound-text reflow 公式（椭圆 / 菱形 max width / height，如 `width - 2*padding` / `height - 2*padding`）；`assertPatched` 校验；真实文件 `dazuka-m3-risk-process.excalidraw` 验收
  - e2e：`e2e/tauri/excalidraw-bound-text.spec.ts`（双击椭圆 / 菱形文字单行 + 容器 100x50 不变 + 矩形 / 多行回归）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.5 `[change=excalidraw-editor-3/1.5]` 内嵌白板：行内代码不解析图片 / 内嵌 + 无显式宽度白板内嵌块默认全宽
  - 用户可见结果：行内代码中的 `![alt](x.excalidraw)` 渲染为代码文本（不出现内嵌白板 / 「无法读取白板」）；真实内嵌白板独占段全宽显示 + 「编辑白板」入口；相对路径解析正常
  - 实现：`createImageDecorations` 跳过行内代码 span（复用 / 扩展 code range 计算）；无显式宽度的白板内嵌块（`data-embed-kind="excalidraw"`）默认全宽（对齐 `.cm-embed-widget[data-md-auto]` 宽度规则或 `width:100%` 至 `--type-measure`）；PDF/HTML 等 iframe 内嵌保持原宽度以保留块手柄召唤区；复核预览路径（`renderers/markdown.ts`）
  - e2e：`e2e/tauri/markdown-board-embed.spec.ts`（行内代码不解析 + 真实内嵌全宽 + 编辑入口 + 相对路径）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.6 `[change=excalidraw-editor-3/1.6]` 官方菜单「保存到...」隐藏 + 素材库「浏览素材库」系统浏览器打开
  - 用户可见结果：编辑态官方菜单无「保存到...」空弹窗（「导出图片」仍可用）；点击素材库「浏览素材库」用系统浏览器打开官方素材库链接
  - 实现：`canvasActions.export: false`；宿主拦截 `.library-menu-browse-button` 点击，校验 https + 官方素材库域名后经 `open_file_external` 打开
  - e2e：`e2e/tauri/excalidraw-menu-library.spec.ts`（菜单无「保存到...」+ 导出图片可用 + 浏览素材库调外部打开命令且 URL 为官方 https）
  - 视觉锚点：design-system:§7.1 控件密度

- [ ] 1.7 `[change=excalidraw-editor-3/1.7]` 首次进入编辑卡顿修复（含真实文件复现确认根因）
  - 用户可见结果：首开真实场景点击编辑有即时加载反馈，在阈值内进入 ready 编辑画布，无需二次点击；失败有可读错误
  - 实现：G1 先用真实文件 `dazuka-m3-risk-process.excalidraw` 独立复现并记录根因（DQ-2）；消除主题初始化双挂载（首渲染即用 resolved theme）；预览 ready 后预加载编辑引擎 chunk；提供加载反馈与超时错误
  - e2e：`e2e/tauri/excalidraw-first-open.spec.ts`（首开加载反馈 + ready 阈值内 + 根因记录）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.8 `[change=excalidraw-editor-3/1.8]` 保存按钮宽度稳定不抖动
  - 用户可见结果：点击保存 / 保存中状态按钮盒宽不跳变（不向左拉长回弹）
  - 实现：`.excalidraw-editor-save` 设稳定 min-width（token 基准，不用裸 px）
  - e2e：`e2e/tauri/excalidraw-save-button.spec.ts`（保存 / 保存中盒宽变化 ≤1px）
  - 视觉锚点：design-system:§7.1 控件密度

- [ ] 1.9 `[change=excalidraw-editor-3/1.9]` 字体：小赖字体（Xiaolai）可选 + 系统本地字体可选
  - 用户可见结果：编辑态字体选择器可选「小赖字体」并正常渲染中文（无缺字方块 / 加载失败）；字体选择器列出系统本地已安装字体并可选择，选中后文本按该字族渲染；离线可用无远程请求
  - 实现：构建期补丁 / 字族注册使 Xiaolai 成为可选字族（不再被 fallback 过滤）+ Rust 枚举系统本地字体并读取字体供 `FontFace` 注册 + 字体选择器接入（方案 G1 定稿，保持离线 / CSP 约束）；`assertPatched` 校验
  - e2e：`e2e/tauri/excalidraw-fonts.spec.ts`（小赖字体可选并渲染、本地字体列表 / 选择、零远程字体请求）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.10 `[change=excalidraw-editor-3/1.10]` 白板缩放：去自研缩放按钮 + ⌘+/⌘-/⌘0 缩放白板生效
  - 用户可见结果：白板预览工具条不再出现重复的缩放按钮（− % +），保留「编辑」入口；白板左下角官方缩放控件可用；⌘+ / ⌘- / ⌘0 在白板预览与编辑态均能缩放白板，不再无反应，也不落到全局字号
  - 实现：`ExcalidrawViewer` 去掉 excalidraw 的 `ViewerZoomBar` 缩放按钮（保留 leading「编辑」）；`ExcalidrawReadonlyView` / `ExcalidrawEditor` 暴露官方 API 并消费 `preview-scale` 调整官方 `appState.zoom`；分屏按聚焦窗格；其他查看器回归
  - e2e：`e2e/tauri/excalidraw-zoom.spec.ts`（预览无自研缩放按钮、官方缩放条存在、⌘+/⌘-/⌘0 预览与编辑态缩放、不改变全局字号）
  - 视觉锚点：design-system:§7.1 控件密度

## 2. 汇验

- [ ] 2.1 `[change=excalidraw-editor-3/2.1]` 全量汇验 + 真机清单 + QG-6 集成 checkpoint
  - 用户可见结果：9 个修正全部用户路径端到端通过；真机清单落档标注「需真机确认」项
  - 实现：全量 e2e / vitest / cargo 回归；QG-6 集成 checkpoint（构建后逐场景浏览器打开记录用户可见行为）；真机清单文档
  - e2e：全部 excalidraw / markdown embed spec 全绿
  - 视觉锚点：design-system:§7.1 控件密度
