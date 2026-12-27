## Why

excalidraw-editor-3（已归档 `2026-12-27-excalidraw-editor-3`）交付后，用户真机复测反馈 7 条（spec issue [#3289](https://github.com/jianxi-dev/clairis/issues/3289) 输入对账 7 行已确认：其他默认 + #3 合并去掉独立「小赖字体」/改走官方手绘字体 + 离线打包 12.67MB 小赖字体包；#4 按钮已有只补齐中文提示；#7 浏览素材库右侧「...」按钮及菜单里的打开为弹出本地文件选择窗口导入素材库文件）：

- 预览态官方菜单仍出现「保存到...」空弹窗（编辑态已隐藏，预览态未同步）；
- 字体选择器中文条目排在英文字族之后，且选中本地中文字体后画布文字未真正切换（仅保存 fontFamily id）；
- 点「手绘」按钮字体无变化；1.9 多出一个独立「小赖字体 / Xiaolai」选择项，且官方 12.67MB / 209 片 Xiaolai woff2 未离线打包；
- 字体分类按钮（手绘 / 正常 / 代码）提示仍为英文（Hand-drawn / Normal / Code）；
- 保存按钮为防抖动被 `min-width: 5.5rem` 撑宽（用户要求解决抖动本身，不加宽）；
- 双击椭圆 / 菱形后绑定文字不再垂直居中、相对容器中心下移，与预览不一致；
- 素材库链路三处：编辑态切应用内浏览器页签后丢编辑态、addLibrary 深链加载本应用副本页、「...」菜单打开 / 导入报「错误 / 无法加载素材库」。

## What Changes

- **预览态菜单去「保存到...」**：`ExcalidrawReadonlyView.tsx` 的 `canvasActions.export` 由 `{ saveFileToDisk: false }` 改为 `false`（与编辑态一致），只读预览官方菜单不再出现「保存到...」空弹窗，保留「导出图片」。
- **字体选择器中文优先排序 + 本地中文字体真实生效**：构建期补丁让字体选择器条目按中文名 / 本地化名优先于英文字族排序；并修本地中文字体渲染链路（`ea` CSS family 串查找 / `bo` 回退链 / `fontFamilyOf` / 本地字体 metadata `fontFaces` / CSS family 名映射 / FontFace 注册），使所选本地中文字体在画布（预览与编辑）真实渲染、保存往返回显。
- **手绘字体真实生效 + 合并去掉独立「小赖字体」项**：把官方 12.67MB / 209 片 Xiaolai woff2 字体资源离线打包进 `public/excalidraw-assets/fonts/Xiaolai/`，让官方「手绘」字体（Excalifont / CJK 回退）真实渲染中文手写字形、零远程；同时移除 1.9 新增的独立「小赖字体 / Xiaolai」选择器项（合并回手绘字体）。
- **字体分类按钮中文提示补齐**：文字属性面板的字体分类按钮（手绘 / 正常 / 代码）提示 / 标签补齐中文（手写 / 普通 / 代码），无英文残留；不新增按钮。
- **保存按钮不加宽、真正解决抖动**：去掉 `.excalidraw-editor-save` 的 `min-width: 5.5rem` 加宽，恢复 1.8 前原宽；文案恒定为「保存」（不切换「保存中…」），保存中状态用不改宽的方式表达（内联 spinner / disabled / aria-busy / `data-saving`），按钮宽度与空闲态一致且不跳变。
- **椭圆 / 菱形双击文字居中**：修绑定文字垂直居中（与预览一致），仍单行、容器 100x50，保存往返位置 / 尺寸保持；G1 用真实文件复现确认根因。
- **素材库链路**：(a) 编辑会话跨应用内浏览器页签保持（dirty / 编辑器状态不丢）；(b) 拦截 addLibrary 深链 / 解析官方 `#addLibrary=` hash，把素材库条目安装进当前 Excalidraw 编辑器（官方 `mergeLibraryItems` / 库导入通路），不在浏览器页签加载本应用页面；(c) 「浏览素材库」右侧「...」菜单的打开 / 导入接系统本地文件选择窗口，选择 `.excalidrawlib` 后导入到当前编辑器（复用 Tauri dialog 插件 / 既有文件读取命令），不再弹「错误 / 无法加载素材库」。
- **规格修订**：`reading` spec 的 excalidraw 导出 / 编辑菜单与素材库 / 字体与本地字体 / 编辑会话与保存 4 条 requirement 更新（必要时新增字体分类提示 / 素材库导入子需求）。

## Capabilities

### Modified Capabilities

- `reading`：excalidraw 导出；excalidraw 编辑菜单与素材库；excalidraw 字体与本地字体；excalidraw 编辑会话与保存。

### New Capabilities

- 无（不新增独立 capability；字体分类提示与素材库本地导入并入既有 requirement 的 scenario）。

## Impact

- **前端**：`ExcalidrawReadonlyView.tsx`（预览态 `export: false`）、`ExcalidrawEditor.tsx` / `styles/viewers.css`（保存按钮宽度 / 保存中指示）、`ExcalidrawViewer.tsx`（编辑态跨页签持久化）、`BrowserView.tsx` / `stores/index.ts` / `App.tsx`（addLibrary 拦截与浏览器页签）、`excalidrawFileAccess.ts`（本地文件选择导入素材库）、`excalidrawInitialData.ts`（`fontFamilyOf` / 本地字体 metadata / fontFaces / CSS family 映射 / FontFace 注册）、`excalidrawLocale` / zh-CN locale 补丁、bound-text 补丁（椭圆 / 菱形垂直居中）。
- **构建期补丁**：`scripts/excalidraw-patches.mjs`（字体选择器中文优先排序、本地字体渲染链路、Xiaolai 离线打包与独立项移除、字体分类按钮中文提示、bound-text 垂直居中），由 `predev` / `prebuild` / `postinstall` 触发、`vite.config.ts` `assertPatched` 校验。
- **静态资源**：`public/excalidraw-assets/fonts/Xiaolai/`（官方 12.67MB / 209 片 woff2 离线打包）。
- **Rust**：复用既有 `tauri-plugin-dialog`（`2`）与既有文件读取命令；如缺命令再补（G1 定稿）。
- **规格**：`openspec/specs/reading/spec.md`（合并后 sync）。
- **数据面**：无新增可配置字段 / 配置文件（见 design.md `## 数据面`；`cw-data-surface.sh new` 期望 SKIP 或六栏说明）。
- **兼容性**：普通 `.md`、其他查看器、Office 永不回写、CSP / 离线硬约束不变；`@excalidraw/excalidraw` 仍 pin 0.18.1。
