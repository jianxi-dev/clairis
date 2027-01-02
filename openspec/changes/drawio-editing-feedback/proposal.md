# Why

用户 2027-01-01 真机测试 `drawio-editing`（`npm run tauri dev`）反馈 6 条 + 1 条补充（更多图例 / 便笺本重启后丢失）+ 1 条测试样本说明（vsdx 预置文件无内容）。spec issue: #3466（含 `## 输入对账` 12 行；确认：全按默认，`#6` 选 B 隐藏文件名，追加 `#12`）。

- 编辑态界面英文（只打包英文 `dia.js`），未默认中文；形状库分类名也英文。
- 编辑态不跟应用主题；drawio 菜单「外观→自动」勾不上（沙箱 `localStorage` 抛 SecurityError → `isLocalStorage=false` → `Editor.isSettingsEnabled()` false）。
- 编辑态有页面宽度限制：宿主 `.viewer-scope` 只对只读豁免 max-width（1200px），编辑态未豁免；drawio Page View 默认开（纸张页宽边界）。
- 宿主顶栏（编辑提示 / 保存 / 退出编辑）冗余：保存与 drawio 自身状态未联动（「Unsaved changes…」红条不消失）；退出编辑真机无响应；应改用 drawio 自身保存与键盘组合，并把「退出编辑」放进 drawio 顶栏右上（Share 位置）并去除 Share。
- drawio 顶栏文件名显示 `Untitled Diagram`，与页签名不同步 → 隐藏文件名。
- 编辑态切到其它文件再切回显示空白；打开编辑其他 drawio 文件也空白（headless 已复现：keep-alive 重排 DOM 导致 iframe 重载 + ready 布尔不变不重发 load）。
- v32.8.8 editor 有 Scratchpad（便笺本）但被沙箱 `isLocalStorage=false` 禁用不可见；添加的便笺本图例、更多图例库与设置重启后丢失。
- drawio 文件菜单 保存 / 另存 / 打印（⌘P）没反应（bridge 覆盖的动作 id 写错——实际带省略号 `saveAs...` / `print...`；`save` 被设成只 flush 不落盘）；本应用页签右键菜单「打印」对 drawio 页签打印 XML 源码。
- `.vsdx` 预置样本（`.artifacts/drawio-editing/minimal.vsdx`）只有空页，无法验证导入后的格式显示。

# What Changes

- **编辑态中文**：打包官方 `dia_zh` 语言包（v32.8.8，与 `dia.js` 同样 `<script>` 内联），编辑态默认 `zh`；侧栏分类/形状名随之中文；语言口径参考 excalidraw（可选 config.language/locale，缺省 zh）。
- **主题跟随**：宿主主题消息调用官方 `ui.setDarkMode(dark)`；为 iframe 注入内存 `localStorage`（`Object.defineProperty`）使 drawio 设置（含「外观→自动」）可用。
- **画布全幅**：CSS 豁免编辑态 `.viewer-scope.drawio-editor-host` 的 1200px max-width；载入后关闭 drawio `pageVisible`（无纸张页宽边界）。
- **隐藏 drawio 文件名**：`fnameWrapper` 隐藏，不再显示 Untitled Diagram。
- **顶栏与保存/退出联动**：删除宿主编辑态顶部按钮区（状态/保存/退出编辑）；drawio 顶栏右上（Share 位）注入「退出编辑」并隐藏 Share，点击 postMessage 退出；drawio `save` 动作与 ⌘S → 宿主保存；保存成功回信清 `modified` 与状态条；`saveAs...` → 宿主另存为；修正确 action id（带省略号）。
- **打印**：drawio `print...`（⌘P）与本应用页签右键「打印」输出图形（官方渲染 SVG 生成打印页再 `window.print`），不再打印 XML 源码。
- **切页签空白修复**：keep-alive 渲染顺序稳定（LRU 与渲染顺序分离，避免 React 移动含 iframe 的 DOM 节点）；`drawio:editor:ready` 重入时重发 load 兜底。
- **本地存储持久化**：iframe localStorage 进入宿主 `localStorage` 快照（boot 握手在 drawio 脚本执行前注入、写入同步回宿主），重启保留便笺本 / 更多图例库 / 设置。
- **vsdx 夹具**：新增含形状/文字/连线的 `.vsdx` 预置样本与 e2e 断言。

# Capabilities

## Modified Capabilities

- `reading`：MODIFIED `drawio 编辑会话与保存` —— 增加中文默认界面 / 主题跟随 / 编辑态全幅无页宽边界 / 隐藏 drawio 顶栏文件名 / 无宿主顶栏 + drawio 自身保存与退出入口 / 保存后清未保存态 / 切页签保持 / 打印图形 / 编辑态本地存储持久化（便笺本、更多图例库、设置）。

# Impact

- 前端：`src/components/Content/DrawioEditor.tsx`、`src/components/Content/DrawioViewer.tsx`、`src/components/Content/ContentArea.tsx`、`src/components/TabBar.tsx`、`src/lib/`（drawio 语言 / 打印 / 存储辅助）、`src/styles/viewers.css`。
- 静态资源：`public/viewers/drawio/editor/biaoyue.html`（boot 握手 / 语言选择 / bridge 改造）、新增 `public/viewers/drawio/editor/resources/dia_zh.js`（官方 zh 包 v32.8.8）、`PROVENANCE.md` 记录。
- 数据面：无（不新增设置字段/前端菜单/主题 token；宿主 localStorage 快照为运行时缓存，不是用户可改的设置面）。`cw-data-surface.sh` 判定结果见 design.md。
- 测试：`src/__tests__/**`（drawio 相关）、`e2e/tauri/drawio-editing.spec.ts`、vsdx 夹具。


## 第二轮反馈（2027-01-01，spec #3466）

基于首轮真机复测的 12 条反馈（## 输入对账（第二轮），用户确认：全按默认），补齐：暗色首帧与无未保存提示、长菜单限高、标题栏折叠/退出编辑入菜单行/Share 永久隐藏/全幅、便笺本默认加载与拖入及重启保留、形状名中文补全、主题色变量完全跟随、本机字体、vsdx 泳道色差（stencil 无 fill 不填充）、打印内容包围盒与分页、关闭打印不闪。验收锚点 R-7..R-12。


## 第三轮反馈（2027-01-01，spec #3466）

基于第二轮真机复测的 5 条反馈（## 输入对账（第三轮），用户确认：全按默认），补齐：便笺本无选中轻提示与拖入兜底、vsdx 默认只读预览与退出回预览、图形选择框悬停保护/去 iframe title 提示、去除顶栏「折叠 / 展开」按钮、字体中文名与符号字体过滤、图形与分类名称汉化扩充。验收锚点 R-13..R-17。


## 第四轮反馈（2027-01-01，spec #3466）

基于第三轮真机复测的 3 条反馈（## 输入对账（第四轮），用户确认：全按默认），补齐：字体选中框显示中文名、只读预览态 ⌘+/-/0 缩放 drawio 画布而非界面字号、图形混合名称中文前置与 Drop/Sad Smiley/Donut 等词表扩充。验收锚点 R-18..R-20。


## 第五/六轮反馈（2027-01-02，spec #3466）

- 第五轮：用户附 6 张截图要求继续汉化 BPMN/ER/Mockup 等图形名（带 Decorator 消息流程、Bi-Directional Association、Radiobutton、Checkboxes、Rating、Multi-Instance, Sequential），尽可能全译。补全核心库词表与短语，核心库残留英文 0。验收锚点 R-21。
- 第六轮：小 vsdx 打开仍长时间显示「正在读取 Draw.io 图…」，优化加载：离屏导入引擎单例复用 + 转换结果持久缓存 + viewer 脚本/转换并行 + srcdoc 缓存。验收锚点 R-22。


## 第七轮反馈（2027-01-02，spec #3466）

用户反馈：截图标题「子流程，中断，已折叠 Compensation-Event」仍残留英文，要求翻译完全；vsdx 加载速度已可接受，但加载文案仍闪一下，要求去掉闪与文字。补齐连字符/斜杠复合词与核心库残余术语；只读预览加载期改为空白壳、移除加载文案。验收锚点 R-23..R-24。


## 第八轮反馈（2027-01-02，spec #3466）

- 用户反馈：① 仍有图形未译全（截图：带 Notch 的箭头 Tailed）；② 未加载的库（如网页徽标 Web Logos）形状名未翻译，要求都翻译；③ 工程类下面好多分类没有图形；④ 电路图（Diodes/Transistors）名称仍英文且图形异常；⑤ 部分图形显示问号图标；⑥ 搜索报 JSON Parse error。
- 定位：bridge 删除全局 pako 导致 stencils.min.js 与搜索索引解压失败；离线包缺 img/lib 图片资产；品牌/电路/箭头术语表不完整。
- 修复：恢复 pako + Graph.decompress XML 守卫；补齐 img 资源；补全品牌/电路/箭头词表与多词短语内联翻译。验收锚点 R-25..R-26。


## 第九轮反馈（2027-01-02，spec #3466）

用户反馈：① Sub Topic 显示为「主题 Sub」、Orgchart/Organization/Division 未译；② 高级树形某图形显示 `[object Element]` 且缩略图无标题；③ 流程工程 / Compressors ISO / Driers / Feeders 仍有大量未译；要求仅多词缩写不译、其余都译。修复对象标题解包并补树形/流程工程词表。验收锚点 R-27。

## 第十轮反馈（2027-01-02，spec #3466）

用户反馈：① 图形名要作为一个整体翻译，不是只翻译某个单词（Directed/Sankey/Jump-In 等）；② bzzzt 名称错误；③ 仍有未译图形名与分类；④ 图形分类也要翻译，包括添加元素窗口中的分类名称；⑤ 把网页徽标和图标换成当前流行品牌（旧库大多过时/低频）。修复：补整词短语与分类词表、使添加元素窗口分类/条目中文；新增 68 个现代品牌本地 SVG 并重建 Web Logos/Web Icons 库。验收锚点 R-28..R-29。

## 第十一轮反馈（2027-01-02，spec #3466）

用户反馈：① 截图 `箭头 Triad`、`箭头 Quad`、`Eject` 未译；② 截图「标识 / Sports」栏大量运动图形名仍英文/半译（以及同类标识图形）；③ 网页徽标与网页图标内容相同没有区分意义；④ 品牌图标覆盖不够，要求补中国和美国知名 AI 模型、网站、工具等；⑤ TikTok 默认显示「抖音」。修复：补全箭头/标识/运动 304 条整词映射并修正中英混合标题翻译；生成 171 个彩色底徽标与 171 个透明底图标两套本地资源并扩充品牌库。验收锚点 R-30..R-31。

## 第十二轮反馈（2027-01-02，spec #3466）

用户补充：将现在热门的 OpenCode / Pi / Orca 等以及 Omarchy 等加入图形库。修复：品牌库从 171 扩充到 206，新增 OpenCode、Pi、Orca、Omarchy 及热门 AI/开发工具/终端/编辑器/桌面工具 35 个，两套徽标/图标资产同步重生成。验收锚点 R-32。
