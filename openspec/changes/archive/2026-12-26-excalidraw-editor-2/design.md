# design — excalidraw-editor-2

spec issue: [#3217](https://github.com/jianxi-dev/clairis/issues/3217)（输入对账 12 条已确认，2026-12-25「其他默认」+ 补充）。基线 `origin/main` `34c542b0`。前置 change：excalidraw-editor（已归档）。

## Context

excalidraw-editor 第一轮交付：默认只读预览用自定义静态 SVG（`excalidrawStaticSvg.ts`）+ 点「编辑」才挂官方引擎（`ExcalidrawEditor.tsx`）。用户真机反馈暴露：静态渲染对 871 条带 pressures 的 freedraw 全降级（`思考致富.excalidraw.md` 解压核验 `elements: 871 { freedraw: 871 }`、页面报「871 项不支持元素」）；裸 `.md` 的 Obsidian 白板不识别（`fileTypeOf`/`detectFileKind`/Rust `ensure_excalidraw_container` 只认 `.excalidraw(.md)`）；`ExcalidrawViewer.tsx:423 onSaved={stopEditing}` 保存即退编辑态；`ViewerZoom.tsx:75` 用 `window` 监听 `preview-scale`、`:106` 在 `document` 上挂 `gesturestart/gesturechange` 导致分屏捏合联动；`App.tsx:1092` 全局 ⌘Z 处理器可能抢 excalidraw 撤销；`editors/keybindings.ts:25-27` 只补 Ctrl 变体；引擎无 `langCode` 传参（英文 UI）。

## Goals / Non-Goals

**Goals**

- 官方只读渲染替换静态渲染（excalidraw 页签预览 + Markdown 内嵌），压感手绘保真、无「不支持元素」告警。
- 主题背景（跟随应用当前主题背景色：亮 / 暗 / 暖等全部主题，不取 scene 底色）、excalidraw 与 draw.io 预览全幅画布。
- 裸 `.md` 白板按内容识别为 excalidraw 容器；普通 `.md` 不受影响。
- 保存后留编辑态；撤销/重做在 excalidraw 内与 macOS md 的 Cmd 变体均生效；删工具栏导出按钮；内嵌「无法读取白板」修复；分屏捏合缩放隔离；`langCode` 默认中文并预留多语言。

**Non-Goals**

- 不做 #5 文字错位专项（不可复现；预览官方渲染后同源）。
- 不做新的导出功能、不改依赖版本、不改 CSP / Office 边界。
- 不做多语言系统本体（只预留语言读取入口）。

## 决策

### D1 官方只读渲染替换静态渲染（预览 + 内嵌）

`ExcalidrawViewer` 预览与 Markdown 内嵌白板 SHALL 挂载官方 `@excalidraw/excalidraw` 只读视图（`viewModeEnabled: true` + `zenModeEnabled` 或隐藏工具条），不提供编辑动作；只读浏览时不进入编辑链路（无 ⌘S 写入、无 dirty）。`excalidrawStaticSvg.ts` 退役。与旧决策「预览不加载编辑引擎 chunk」冲突——用户 2026-12-25 以「手绘保真优先」确认按默认（官方只读渲染）。保真验收：含 pressures 的 freedraw 场景预览笔迹与编辑态一致，无「项不支持元素」文案。

替代方案：补全静态渲染器（否决——freedraw pressures/复杂元素长期漂移，保真成本高）。

### D2 主题背景（跟随应用主题色）

白板背景 SHALL 跟随**本应用当前主题的背景色**：读取当前生效的主题背景 token（`--app-bg`，随 `:root` 亮色 / `.dark` / `.warm` 暖纸面自动变化），经 `appState.viewBackgroundColor` 强制覆盖；官方 `theme` prop 仍取 light/dark 以匹配引擎明暗渲染；预览与编辑一致。**不采用** scene 文件自带的 `viewBackgroundColor`（用户原话：「白板背景要适配主题，显示只是暗和亮色」→ 补充：「主题色要跟随本应用的主题色，不只是暗亮，现在已经有亮/暗背景了」）。

### D3 全幅画布（excalidraw + draw.io）

excalidraw 预览与 draw.io 预览容器的最大宽度约束移除（`max-width: none` / 铺满窗格逻辑宽度）；编辑态已全幅。其他 Markdown 正文列宽不变。

### D4 裸 `.md` 白板内容识别

打开 `.md` 时读文件头：YAML frontmatter 含 `excalidraw-plugin:`（`parsed` / `locked` / `raw`）且正文含 `## Drawing` 块 → 按 excalidraw **md 容器**打开（页签 `fileKind = excalidraw`，仍保留 `.md` 路径）。TS 侧 `fileTypeOf` / `detectFileKind` 提供内容探测入口（打开流程调用）；Rust 侧 `ensure_excalidraw_container` / `detect_excalidraw` / 索引 `detect_kind` 接受「`.md` + 内容嗅探命中」。普通 `.md`（无 `excalidraw-plugin:` frontmatter）不升级。打开对话框 / 拖入 / 文件树同口径。

### D5 保存后留在编辑态

`ExcalidrawEditor` 保存成功（Rust save 返回新 sha）后 SHALL NOT 退出编辑态：dirty 清零、`baseSha256` 更新为返回值、清保存中状态；关闭守卫随 dirty=false 解除。`stopEditing` 仅由「取消 / 退出编辑」按钮触发。冲突 / 失败时保持编辑态与 dirty。

### D6 删除工具栏导出按钮（官方菜单导出）

移除 `ExcalidrawEditor` 工具栏「导出 SVG」「导出 PNG」按钮与 `exportImage` 动作；导出交由官方引擎自带菜单。`excalidrawExport.ts` 仍保留给 SVG/PNG 容器保存（`exportEmbedScene` 重导出）使用。`excalidraw-export.spec.ts` 相应删除/改写。

### D7 撤销/重做快捷键

- excalidraw 编辑态内：Ctrl+Z / Cmd+Z 撤销、Ctrl+Shift+Z / Cmd+Shift+Z 重做由官方引擎处理；`App.tsx` 全局 ⌘Z 处理器在「活动页签为 excalidraw 编辑态」时 SHALL NOT 拦截/调用底层编辑器/移动焦点。
- macOS md 等编辑器：`historyKeymap` 已带 `Mod-z` / `Mod-Shift-z`；核查并补齐 Cmd 变体缺失（含原生菜单转发与 keydown 处理），确保 Cmd+Z 撤销、Cmd+Shift+Z 重做与 Ctrl 变体同样生效。

### D8 分屏缩放隔离

`ViewerZoom`：`gesturestart` / `gesturechange` 监听 SHALL 绑定到本查看器容器（`attachContainer` 的节点）而非 `document`，并仅响应指针所在/活动窗格的容器；`preview-scale`（菜单/快捷键）SHALL 只被当前活动或焦点所在查看器消费（事件携带目标/或由活动查看器注册）。视频/图片/pptx 共用的查看器缩放回归必须保持。滚动滚轮行为不变。

### D9 内嵌白板「无法读取白板」修复

真实桌面环境 Markdown 内嵌白板显示「无法读取白板」——随 D1 改为官方只读渲染后复验（静态渲染在真实场景抛错被 catch 兜底是主疑点）；同时核查路径解析（相对路径 → 文档目录绝对路径）与非 Tauri 环境分支；错误信息透传原始可读原因。验收：真实文件内嵌显示白板、点「编辑白板」进入编辑。

### D10 中文化与多语言预留

`ExcalidrawEditor` / 官方只读视图传 `langCode`：由 `preferredExcalidrawLang()` 提供（读取应用语言设置，缺省/不支持时 `zh-CN`）。语言 chunk 必须本地打包（`dist/prod/locales/zh-CN-*.js` 已在包内，零远程）。后续多语言只需语言设置返回值变化，不改引擎调用。

## 数据面

本 change 触及「快捷键 / 主题 / 菜单」等关键词触发信号，但**不新增可配置字段与配置文件**（无 DATA_SURFACE_PATHS 改动）；按契约补六栏说明：

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D7（design-system:§7.1） | 快捷键双变体（Ctrl/Cmd） | 沿用既有快捷键机制（键盘事件），不新增配置项；语言默认值见 D10 |
| 存储 | 无新增持久化字段 | 不适用（零新 schema） | 不写配置文件，不新增数据文件 |
| 校验 | 打开流程内容嗅探（D4） | fileKind 嗅探（excalidraw-plugin frontmatter） | 只读检验文件头，不落配置 |
| 桥接 | ExcalidrawEditor langCode（D10） | preferredExcalidrawLang() | 读取既有语言设置，缺省 `zh-CN`；无新命令 |
| 消费 | 视图层主题（D2） | 现有主题背景 token（--app-bg） | 只消费现有主题变量，不新增 token |
| 回滚 | 无迁移、无快照需求 | git revert 回退 | 缺省回落旧行为（官方默认主题随 app / 无 langCode 时默认），不破坏既有配置 |
