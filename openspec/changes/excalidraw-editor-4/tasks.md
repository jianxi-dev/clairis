# tasks — excalidraw-editor-4

> 1 任务 = 1 票；票标题前缀 `[change=excalidraw-editor-4/<任务号>]`。
> 验收锚点：`openspec/changes/excalidraw-editor-4/anchors.md`（R-1..R-8）。
> 对账：spec issue [#3289](https://github.com/jianxi-dev/clairis/issues/3289) `## 输入对账` 7 行已确认（其他默认 + #3 合并去掉独立「小赖字体」/改走官方手绘字体 + 离线打包 12.67MB 小赖字体包；#4 按钮已有只补齐中文提示；#7 浏览素材库右侧「...」按钮及菜单里的打开为弹出本地文件选择窗口导入素材库文件）。
> 依赖：1.3 依赖 1.2；2.1 依赖 1.1–1.7。
> 无数据面（见 design.md `## 数据面`）。
> QG-6 集成 checkpoint：票数 ≥ 6，在 1.1–1.7 全部完成后由 2.1 执行（构建 + 浏览器逐场景打开记录「用户现在能看到什么」）。

## 1. 修正任务

- [ ] 1.1 `[change=excalidraw-editor-4/1.1]` 预览态官方菜单隐藏「保存到...」（同编辑态 export:false）
  - 用户可见结果：只读预览态官方菜单不再出现「保存到...」空弹窗（「导出图片」仍可用），与编辑态一致
  - 实现：`ExcalidrawReadonlyView.tsx` 的 `canvasActions.export` 由 `{ saveFileToDisk: false }` 改为 `false`（与 `ExcalidrawEditor.tsx` 一致）
  - e2e：`e2e/tauri/excalidraw-readonly-menu.spec.ts`（预览态菜单无「保存到...」+ 导出图片可用 + 编辑态不回归）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.2 `[change=excalidraw-editor-4/1.2]` 字体选择器中文名优先排序 + 本地中文字体真实渲染生效/保存回显
  - 用户可见结果：字体选择器中中文名 / 本地化名字体（小赖 / 本地中文字体如苹方-简、宋体-简）排在英文字族（Excalifont / Nunito / Cascadia）之前；选中本地中文字体后画布中文字体族实际改变（非回退字体），保存重开回显，零远程
  - 实现：构建期补丁改字体选择器排序比较器（中文名 / `localized` 含 CJK 优先）；修本地中文字体渲染链路（`ea` CSS family 串 / `bo` 回退链 / `fontFamilyOf` / 本地字体 metadata `fontFaces` / CSS family 名映射 / FontFace 注册），G1 用真机 + DEV 打点定位断点；`assertPatched` 校验
  - e2e：`e2e/tauri/excalidraw-font-order-render.spec.ts`（中文名优先排序 + 选中本地中文字体后画布 font-family 含对应中文字族名 + 保存回显 + 零远程字体请求）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.3 `[change=excalidraw-editor-4/1.3]` 手绘字体真实生效：离线打包 12.67MB 小赖字体 + 合并去掉独立「小赖字体」选择项
  - 用户可见结果：选文字点「手绘」按钮后中文字形由系统无衬线切为手绘（Xiaolai / 小赖）笔迹，12.67MB 本地字体资源加载成功零远程；字体选择器不再出现独立「小赖字体 / Xiaolai」项（手绘字体本身可用）
  - 实现：把官方 12.67MB / 209 片 Xiaolai woff2 离线打包进 `public/excalidraw-assets/fonts/Xiaolai/`（`SKIPPED_FONT_FAMILIES` 移除 Xiaolai）；移除 1.9 新增的独立「小赖字体 / Xiaolai」选择器项（合并回手绘字体）；`assertPatched` 校验
  - e2e：`e2e/tauri/excalidraw-handdrawn-font.spec.ts`（手绘字体渲染中文手写字形 + 零远程 + 独立「小赖字体」项数量 = 0）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.4 `[change=excalidraw-editor-4/1.4]` 字体分类按钮（手绘/正常/代码）中文提示补齐（按钮已有，不新增）
  - 用户可见结果：文字属性面板字体分类按钮（手绘 / 正常 / 代码）的提示 / 标签为中文，无英文（Hand-drawn / Normal / Code 残留 = 0）；按钮数量不变
  - 实现：构建期补丁把字体分类按钮提示接到 zh-CN locale 键（`labels.handDrawn` / `labels.normal` / `labels.code` = 手写 / 普通 / 代码）或注入中文提示；不新增按钮
  - e2e：`e2e/tauri/excalidraw-font-category-hints.spec.ts`（三类按钮提示中文 + 英文残留 = 0 + 按钮数量不变）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.5 `[change=excalidraw-editor-4/1.5]` 保存按钮改方案：不加宽、保持原宽、文案恒定为「保存」+ 保存中状态指示（不抖动）
  - 用户可见结果：保存按钮宽度 = 1.8 加宽前原宽（不含 `min-width: 5.5rem` 撑宽），点击保存前后宽度变化 ≤1px，文案保持「保存」+ 保存中指示（spinner / disabled / aria-busy），不抖动
  - 实现：去掉 `.excalidraw-editor-save` 的 `min-width: 5.5rem`；文案恒定为「保存」（不切换「保存中…」），保存中状态用不改宽的方式表达（内联 spinner / `disabled` / `aria-busy` / `data-saving`）
  - e2e：`e2e/tauri/excalidraw-save-button.spec.ts`（保存 / 保存中盒宽变化 ≤1px + 文案恒定为「保存」+ 保存中指示存在）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.6 `[change=excalidraw-editor-4/1.6]` 椭圆/菱形双击文字错位下移修复（居中与预览一致，保持单行/100x50）
  - 用户可见结果：双击椭圆 / 菱形后文字垂直居中于图形内（文本中心 y ≈ 容器中心 y，偏移 ≤2px，与预览位置一致，不下移），仍单行、容器 100x50；保存往返位置 / 尺寸保持
  - 实现：G1 先用真实文件 `dazuka-m3-risk-process.excalidraw` 复现并定位精确根因（`Tt` / `Ar` / 文本 anchor / verticalAlign / y 计算，DQ-2）；构建期补丁修正使文字垂直居中；`assertPatched` 校验
  - e2e：`e2e/tauri/excalidraw-bound-text-center.spec.ts`（双击椭圆 / 菱形文字中心偏移 ≤2px + 单行 + 容器 100x50 + 保存往返保持）
  - 视觉锚点：design-system:§7.1 控件密度
- [ ] 1.7 `[change=excalidraw-editor-4/1.7]` 素材库链路：编辑会话跨页签保持 + addLibrary 拦截导入到当前编辑器 + 「浏览素材库」右侧「...」菜单的打开/导入接系统本地文件选择框导入素材库文件
  - 用户可见结果：编辑态点浏览素材库打开应用内浏览器页签后切回白板仍处于编辑态（编辑工具条在，非预览只读）；素材库页「Add to Excalidraw」/ addLibrary 深链被拦截并导入本应用当前编辑器（不加载本应用副本页）；点「浏览素材库」右侧「...」菜单的打开 / 导入弹出系统本地文件选择窗口，选择 `.excalidrawlib` 后导入成功（无「错误 / 无法加载素材库」）
  - 实现：(a) 编辑会话（`editing` / dirty / 编辑器状态）提升到 store 或按 tabId 持久化，跨页签切换不丢；(b) `BrowserView.tsx` / `App.tsx` 拦截含 `#addLibrary=` 的导航，解析官方 hash 载荷经 `mergeLibraryItems` / 库导入通路安装进当前编辑器；(c) `excalidrawFileAccess.ts` 的 `fileOpen` 走系统本地文件选择（`tauri-plugin-dialog` + 既有文件读取命令），读取 `.excalidrawlib` 后交官方库导入通路；确认 `capabilities/default.json` dialog allow-open 权限
  - e2e：`e2e/tauri/excalidraw-library-link.spec.ts`（编辑态跨页签保持 + addLibrary 拦截导入 + 「...」菜单本地文件选择导入 + 无错误对话框）
  - 视觉锚点：design-system:§7.1 控件密度

## 2. 汇验

- [ ] 2.1 `[change=excalidraw-editor-4/2.1]` 全量汇验 + 真机清单 + QG-6 集成 checkpoint
  - 用户可见结果：7 个修正全部用户路径端到端通过；真机清单落档标注「需真机确认」项
  - 实现：全量 e2e / vitest / cargo 回归；QG-6 集成 checkpoint（构建后逐场景浏览器打开记录用户可见行为）；真机清单文档 `.artifacts/excalidraw-editor-4/real-device-checklist.md`
  - e2e：全部 excalidraw spec 全绿
  - 视觉锚点：design-system:§7.1 控件密度
