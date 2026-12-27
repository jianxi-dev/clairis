# requirements.md — excalidraw-editor-4

> 需求定义面见 spec issue [#3289](https://github.com/jianxi-dev/clairis/issues/3289)（`## 输入对账` 7 行已确认：其他默认 + #3 合并去掉独立「小赖字体」/改走官方手绘字体 + 离线打包 12.67MB 小赖字体包；#4 按钮已有只补齐中文提示；#7 浏览素材库右侧「...」按钮及菜单里的打开为弹出本地文件选择窗口导入素材库文件）。前置 change：excalidraw-editor-3（归档 `2026-12-27-excalidraw-editor-3`）。基线 `origin/main` `7765dfb8`。

## What（做什么）

对 excalidraw 编辑能力做第三批体验修正（7 条用户反馈，spec issue #3289 输入对账 7 行已确认）：

1. **预览态官方菜单去「保存到...」**：只读预览态官方菜单仍出现「保存到...」项（打开空弹窗），与编辑态不一致；预览态 SHALL 与编辑态同样隐藏该项（保留「导出图片」）。
2. **字体选择器中文优先排序 + 本地中文字体真实生效**：字体选择器条目按 `text.toLowerCase()` 排序，拉丁字族排在中文字族之前；且选中本地中文字体后仅保存了 fontFamily id，画布文字并未真正切换到该字族（缺字 / 回退）。SHALL 让中文名 / 本地化名字排在英文字族之前，并让所选本地中文字体在画布（预览与编辑）真实渲染、保存往返可回显。
3. **手绘字体真实生效 + 合并去掉独立「小赖字体」项**：点「手绘」按钮字体无变化；1.9 把 Xiaolai 变成独立可选字族但仍跳过打包（`SKIPPED_FONT_FAMILIES` 含 Xiaolai，字体 URL 改写为 `local:Xiaolai`，metadata `local:!0`），官方 12.67MB / 209 片 Xiaolai woff2 未离线打包。SHALL 让官方「手绘」字体（Excalifont / CJK 回退）真实渲染中文手写字形、离线零远程；并移除 1.9 新增的独立「小赖字体 / Xiaolai」选择器项（合并回手绘字体，不保留重复入口）。
4. **字体分类按钮中文提示补齐**：文字属性面板的字体分类按钮（手绘 / 正常 / 代码）已存在，但提示 / 标签仍为英文（Hand-drawn / Normal / Code）。SHALL 补齐中文提示，无英文残留；不新增按钮。
5. **保存按钮不加宽、真正解决抖动**：1.8 用 `.excalidraw-editor-save { min-width: 5.5rem; }` 把按钮撑宽来避免抖动。SHALL 去掉加宽（恢复 1.8 前原宽），文案恒定为「保存」（不切换为更长的「保存中…」），保存中状态用不改宽的方式表达（内联 spinner / disabled / aria-busy / `data-saving`），按钮宽度与空闲态一致且不跳变。
6. **椭圆 / 菱形双击文字错位下移**：双击椭圆 / 菱形进入文字编辑后，绑定文字不再垂直居中（相对容器中心下移），与预览位置不一致。SHALL 让文字保持垂直居中（与预览一致），仍单行、容器 100x50，保存往返位置 / 尺寸保持。
7. **素材库链路**（3 个子项）：
   - (a) **编辑会话跨页签保持**：编辑态点「浏览素材库」经应用内浏览器页签打开后，切回白板页签时本地 `editing` React state 丢失 / 重置，回到只读预览而非继续编辑。SHALL 保持编辑会话（dirty / 编辑器状态跨页签切换不丢）。
   - (b) **addLibrary 深链拦截导入**：素材库页「Add to Excalidraw」/ `#addLibrary=` 深链在应用内浏览器里导航到本应用 origin（referrer 来自本应用），加载出本应用副本页而非导入素材库。SHALL 拦截该导航 / 解析官方 `#addLibrary=` hash，把素材库条目安装进当前 Excalidraw 编辑器（官方 `mergeLibraryItems` / 库导入通路），不在浏览器页签加载本应用页面。
   - (c) **「...」菜单打开 / 导入接系统本地文件选择**：素材库侧栏「浏览素材库」右侧「...」更多菜单里的打开 / 导入动作，因 `src/lib/excalidrawFileAccess.ts` 的 `browser-fs-access` shim（`fileOpen` / `fileSave` 抛 `NOT_SUPPORTED_MESSAGE`）而失败，弹「错误 / 无法加载素材库」。SHALL 让该动作弹出系统本地文件选择窗口，选择 `.excalidrawlib` 等本地素材库文件后导入到当前编辑器（复用 Tauri dialog 插件 / 既有文件读取命令），不再弹错误。

## Why（为什么）

excalidraw-editor-3 交付后用户真机复测反馈：预览态菜单仍出现「保存到...」空弹窗；字体选择器中文条目排在英文之后、选中本地中文字体后画布文字未真正切换；「手绘」按钮点了字体无变化，且 1.9 多出一个独立「小赖字体」选择项（与官方手绘字体重复）；字体分类按钮提示仍是英文；保存按钮为防抖动被撑宽（用户要求解决抖动本身而非加宽）；双击椭圆 / 菱形后文字下移不再居中；素材库链路三个问题（切页签丢编辑态、addLibrary 深链加载本应用副本、「...」菜单打开 / 导入报「无法加载素材库」）。

## Scope（范围）

- **前端**：`ExcalidrawReadonlyView.tsx`（预览态 `canvasActions.export: false`）、`scripts/excalidraw-patches.mjs`（字体选择器排序 / 本地字体渲染 / Xiaolai 离线打包与独立项移除 / 字体分类按钮中文提示 / bound-text 居中等构建期补丁）、`public/excalidraw-assets/fonts/`（Xiaolai 12.67MB woff2 离线资源）、`excalidrawInitialData.ts`（`fontFamilyOf` / 本地字体 metadata / fontFaces / CSS family 映射 / FontFace 注册）、`excalidrawLocale` / zh-CN locale 补丁、`ExcalidrawEditor.tsx` / `styles/viewers.css`（保存按钮宽度 / 保存中指示）、bound-text 补丁（椭圆 / 菱形垂直居中）、`ExcalidrawViewer.tsx`（编辑态跨页签持久化）、`BrowserView.tsx` / `stores/index.ts` / `App.tsx`（addLibrary 拦截与浏览器页签处理）、`excalidrawFileAccess.ts`（本地文件选择导入素材库）、e2e / vitest。
- **Rust**：复用既有 Tauri dialog 插件（`tauri-plugin-dialog = "2"`）与既有文件读取命令（`open_file_direct` / `read_file_base64`）；如缺命令再补，G1 定稿。
- **构建期补丁**：`scripts/excalidraw-patches.mjs` 扩展，由 `predev` / `prebuild` / `postinstall` 触发，`vite.config.ts` 的 `assertPatched` 校验。
- **规格**：`reading` spec delta（导出 / 编辑菜单与素材库 / 字体与本地字体 / 编辑会话与保存 4 条 MODIFIED，必要时新增字体分类提示 / 素材库导入子需求）。
- **测试**：e2e 扩展 + 新增；vitest 回归。
- **不做**：升级 `@excalidraw/excalidraw@0.18.1`；不改 CSP / Office 边界；不新增独立「小赖字体」选择器项；不做完整离线素材库 Web 应用；不改数据面可配置字段。

## Non-goals

- 不升级 `@excalidraw/excalidraw`（仍 pin 0.18.1）；不改 CSP；不改 Office 永不回写边界。
- 不新增独立「小赖字体 / Xiaolai」字体选择器项（1.9 已加，本 change 合并 / 移除）。
- 不做完整离线素材库网页（仅拦截 addLibrary 深链 + 本地文件导入）。
- 不新增可配置字段 / 配置文件（无数据面路径改动）。
- 不改官方引擎上游其他行为（椭圆 / 菱形文字居中为本 change 构建期修正目标）。
