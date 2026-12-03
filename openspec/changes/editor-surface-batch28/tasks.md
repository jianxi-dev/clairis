# 任务 — editor-surface-batch28

> 切片原则：每张票贯穿「入口 → 行为 → e2e」，做完用户能在界面上看到变化。
> 票标题前缀 `[change=editor-surface-batch28/<任务号>]`；1 任务 = 1 票。
> 依赖：A（大纲折叠）与 B（大纲尺寸持久化）同文件（`OutlineMenu.tsx`），须串行（B 先或 A 先均可，建议 B 先落配置面）；C（搜索宽度持久化）独立文件，可并行。
> 集成 checkpoint（QG-6，票数 ≥6）：本批 3 票，每完成 1 票合并到集成分支跑一次四件套并浏览器打开一次，记录「用户现在能看到什么」。
> 开工前置：#2043（同文件 zoom 坐标）与 #2045 合并后拆票。

## A. 大纲层级折叠（#1）

- [ ] A.1 [change=editor-surface-batch28/A.1] 大纲层级折叠：hover 徽标变 ▼ + 点击折叠子级
  - hover 标题层级徽标（`.biaoyue-outline-level`）→ 切换为折叠箭头（复用既有 `chevronDown` 概念，不新增图标键）；点击折叠 / 展开该标题的子级（`level` 更深且其后连续，遇同级 / 更高级即止）；有子级才显示箭头；折叠态为组件内 `Set`（会话内），仅过滤 `shownHeadings`，不改文档、不持久（重开全展开）；折叠隐藏的子级不参与 `currentIndex` 跟随定位（定位到最近可见祖先）；折叠态下拖拽重排只对可见项生效
  - 涉及文件：`src/components/Content/OutlineMenu.tsx`、`src/styles/editor.css`（折叠箭头 / hover 态样式，如新增 `cm-*` 类须同步 CSS manifest）
  - e2e：hover 有子级的 H2 徽标变 ▼、无子级不显示箭头；点击后子级节点数 = 0、再点恢复；折叠后重开面板全展开；折叠隐藏子级时列表跟随定位到可见祖先；文档正文文本严格相等（未被改）
  - **视觉锚点**: `design-system:§2`; `design-system:§3`
  - **数据面**: 无

## B. 大纲尺寸持久化（#2）

- [ ] B.1 [change=editor-surface-batch28/B.1] 大纲宽 / 高度上限落配置并持久化
  - `AppConfig` 新增 `outlineW`（默认 240，[160,600]）/ `outlineMaxH`（默认 420，[120,1200]）；`validate_config` 加范围校验；`nested_defaults` 登记（若为对象字段）；`saveAppConfig` / `applyRustConfig` / `RustAppConfig` / `types` / `editorStore` 接线；`OutlineMenu` 宽度初值取 `outlineW`、高度上限取 `outlineMaxH`（`min(内容高, 上限, 窗格可用高)`，内容不足自动收缩）；拖拽落定写配置（走既有 `scheduleSave` 防抖）
  - 涉及文件：`src-tauri/src/config.rs`、`src/hooks/useConfig.ts`、`src/types/index.ts`、`src/components/Content/OutlineMenu.tsx`、`src/lib/outlineResize.ts`（默认宽度来源）
  - e2e：拖宽 / 拖高后关闭重开，面板宽度 / 高度上限沿用保存值（非默认）；内容不足时面板高度自动收缩（无空壳）；窗格变矮面板收缩不溢出；缺省配置（老用户）行为与现状一致
  - **视觉锚点**: `design-system:§3`
  - **数据面**: 规格,存储,校验,桥接,消费,回滚

## C. 搜索浮窗宽度持久化（#3）

- [ ] C.1 [change=editor-surface-batch28/C.1] 搜索浮窗宽度落配置并持久化
  - `AppConfig` 新增 `searchFloatW`（默认 300，[280,900]）；`validate_config` 加范围校验；`saveAppConfig` / `applyRustConfig` / `RustAppConfig` / `types` 接线；`SearchReplacePanel` 在 `placement` 为 null 时宽度取 `searchFloatW`（仍受 `min(searchFloatW, 可用宽)` 钳制）；拖拽落定写配置；高度语义不变（#1992）；重开清关键词（#1994）不动
  - 涉及文件：`src-tauri/src/config.rs`、`src/hooks/useConfig.ts`、`src/types/index.ts`、`src/components/Content/SearchReplacePanel.tsx`、`src/styles/search-float.css`（默认宽度来源）
  - e2e：拖宽到 420 后关闭重开，浮窗宽度 = 420（受可用宽钳制，非默认 300）；窄窗打开不横向溢出；高度仍内容驱动（#1992 断言不变）；重开清关键词不变
  - **视觉锚点**: `design-system:§3`
  - **数据面**: 规格,存储,校验,桥接,消费

## D. 结果行移除序位徽标（#2044）

- [ ] D.1 [change=editor-surface-batch28/D.1] 搜索结果行移除序位徽标
  - `SearchReplacePanel.tsx` 结果行删除 `.search-float-idx` 渲染（`L行号 · 块标题` 后不再有序位 `1/7`）；`search-float.css` 同步清理 `.search-float-idx` 规则（若仅此处使用）；行尾 `⌘N`/`↵` 键位徽标保留不动
  - 涉及文件：`src/components/Content/SearchReplacePanel.tsx`、`src/styles/search-float.css`
  - e2e：结果行内不再出现序位文本（`.search-float-idx` 节点数 = 0）；行尾键位徽标仍在（首行 `⌘1`、选中行 `↵`）；既有「双行结果」用例标题与断言同步更新
  - **视觉锚点**: `design-system:§3`
  - **数据面**: 无
