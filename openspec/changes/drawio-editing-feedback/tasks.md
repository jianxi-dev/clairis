# 任务 — drawio-editing-feedback

> 1 任务 = 1 票；票标题前缀 `[change=drawio-editing-feedback/<任务号>]`。
> 验收锚点：`openspec/changes/drawio-editing-feedback/anchors.md`（R-1..R-6）。
> 依赖：1.1 先行（boot/storage shim 与 locale 基础）；2.1 依赖 1.1；3.1 依赖 2.1；4.1 依赖 1.1；5.1、6.1 可并行无依赖。
> QG-6 集成 checkpoint：本 change 共 6 票（≥6）；在 4 票合并后与全部合并后各做一次集成检查（tsc + drawio e2e + 构建 + 浏览器打开一次）。
> 数据面：无（`cw-data-surface.sh` 判定 SKIP；见 design.md `## 数据面`）。

## 1. 编辑态中文 / 主题 / 全幅画布 / 隐藏文件名

- [x] 1.1 `[change=drawio-editing-feedback/1.1]` 编辑态默认中文（官方 dia_zh 语言包）＋主题跟随（ui.setDarkMode + 内存 localStorage shim）＋编辑态全幅（去 viewer-scope max-width + 关 Page View）＋隐藏 drawio 顶栏文件名；boot 握手加载脚本
  - **做什么**: 新增 `resources/dia_zh.js`（官方 v32.8.8 zh 文本，`window.__DIA_TEXT__` 形态）；`biaoyue.html` 改为内联 loader（`drawio:editor:hello` → 宿主 `drawio:editor:boot` 带 `lang`/`dark`/`storage`）按序动态加载语言脚本→bootstrap→pako→app.min→bridge→main；`Object.defineProperty(window,'localStorage',{value:shim,configurable:true})` 内存存储；`setDarkMode` 接 load/theme 消息；载入后 `pageVisible=false`、`fnameWrapper.style.display='none'`；`viewers.css` 给 `.viewer-scope.drawio-editor-host` 加 `max-width:none;margin-inline:0`；`DrawioEditor.tsx` 增加 boot 消息（读 config.language → 默认 zh；带 dark）与 hello 响应。
  - **为什么**: 用户真机反馈编辑态英文、不跟主题、自动勾不上、有页宽限制、显示 Untitled Diagram。
  - **验收**: `e2e/tauri/drawio-editing.spec.ts`（扩展）：打开 drawio 页面进入编辑态后菜单/侧栏出现中文（如「通用」）、`ui.isAutoDarkMode` 可勾（`isLocalStorage=true`）、切暗色后 `.geEditor` 含 `geDarkMode` 且 color-scheme 严格等于 dark、`.drawio-editor-host` 计算 max-width 严格等于 none 且 `ui.editor.graph.pageVisible === false`、`fnameWrapper` 计算 display 严格等于 none；取消/退出后无残留。
  - **数据面**: 无

## 2. 顶栏移除 + 保存/退出/文件菜单联动

- [x] 2.1 `[change=drawio-editing-feedback/2.1]` 删宿主编辑态顶栏（编辑提示/保存/退出编辑）；drawio 顶栏右上注入「退出编辑」并隐藏 Share；drawio save 动作/⌘S → 宿主保存 + 保存后清未保存提示；修正文件菜单动作 id（saveAs.../print...）并接 → 宿主另存为 / 打印钩子
  - **做什么**: `DrawioEditor.tsx` 删除 `.drawio-editor-leading` 与 `drawio-editor-status/save/exit`；处理 `drawio:editor:exitRequest` → 退出；处理 `drawio:editor:saveRequest` → 既有 save()；处理 `drawio:editor:saved` 回信；`biaoyue.html` 隐藏 `shareButton`、在 `buttonContainer` 插入「退出编辑」按钮（点击 post exitRequest）；`ui.actions.get('save').funct` → post saveRequest；`saveAs...` → post saveAsRequest（宿主 save_as_file + 更新页签 path/baseSha）；保存后 post `{type:'drawio:editor:saved'}`；bridge 收 saved 设 `editor.setModified(false)` + `clearStatus()` + `updateUi()`。
  - **为什么**: 用户反馈保存与 drawio 未联动、退出编辑无响应、按钮区该取消、用 drawio 自身保存和键盘组合、文件菜单保存/另存没反应。
  - **验收**: drawio 页面编辑态中宿主顶栏 `drawio-editor-status/save/exit` 节点数严格等于 0；drawio 顶栏内出现「退出编辑」按钮且 Share 不可见（display none）；点击「退出编辑」退出回只读、编辑宿主残留=0；drawio 模型改动后触发 File→Save（或调 drawio save 动作）落盘（磁盘字节变化）、`.geStatusAlert` 未保存红条节点数=0；另存为后页签路径/标题更新；`e2e/tauri/drawio-editing.spec.ts` 对应用例全部通过（原宿主按钮用例改写）。
  - **数据面**: 无

## 3. drawio 打印（页签右键 + 文件菜单 ⌘P）

- [x] 3.1 `[change=drawio-editing-feedback/3.1]` 页签右键「打印」对 drawio 页签打印图形（SVG）而非 XML 源码；drawio File→Print / ⌘P 走同一打印通道
  - **做什么**: 新增 `printDrawioSvg(svg)`（照 printMarkdownPreview 模式写 `#biaoyue-print-root`，内嵌 SVG/`<img>`、`window.print()`、afterprint 清理）；`TabBar.tsx` `case "print"` 对 drawio/vsdx/vsd 走 `drawioPrintRegistry.getSvg(sessionKey)`（DrawioViewer 注册；读 iframe 消息 `drawio:get-svg` → `drawio:svg` 序列化 `#drawio-canvas svg`）；bridge 的 `print...` 动作从当前 graph 取 SVG → `printRequest`；宿主调 `printDrawioSvg`。
  - **为什么**: 用户反馈本应用页签右键打印显示源码；drawio 文件菜单打印/⌘P 没反应。
  - **验收**: 打开 drawio 页面后触发页签右键打印 → `#biaoyue-print-root` 出现且包含 `<svg` 或 `data:image/svg+xml`（断言 innerHTML 不含 `<mxfile` 源码文本），`window.print` 被调用一次；drawio 文件菜单 print... 动作触发同样打印根；取消/清理后打印根残留=0。
  - **数据面**: 无

## 4. drawio 本地存储持久化（便笺本 / 更多图例 / 设置）

- [x] 4.1 `[change=drawio-editing-feedback/4.1]` iframe localStorage 快照持久化到宿主 localStorage（键 `biaoyue.drawio-storage.v1`），boot 注入、写回同步；重启后便笺本条目、更多图例库（.drawio-config libraries）与设置仍在
  - **做什么**: `biaoyue.html` loader 用 boot.storage 初始化 shim，并在 setItem/removeItem/clear 后 post `drawio:editor:storage`；`DrawioEditor.tsx` 收 `storage` 写宿主 localStorage；hello 时读快照回 boot；`DrawioEditor` 必须在 iframe 之前可用。
  - **为什么**: 用户反馈添加的更多图例 / 便笺本条目重启后消失。
  - **验收**: 在 drawio 页面编辑态通过 iframe `localStorage.setItem('.drawio-config', ...)`/写入 scratchpad 后，宿主 localStorage 键 `biaoyue.drawio-storage.v1` 严格等于对应快照（含该键值）；重新挂载 DrawioEditor（模拟重启/重开）boot 注入后 iframe `localStorage.getItem(...)` 严格等于原值、`ui.isScratchpadEnabled() === true`、侧栏出现便笺本；取消/卸载后无残留 listener。
  - **数据面**: 无

## 5. 切页签回来空白修复

- [x] 5.1 `[change=drawio-editing-feedback/5.1]` 修复编辑态切页签回来空白与打开编辑其他 drawio 空白：keep-alive 渲染顺序稳定 + `drawio:editor:ready` 重入重发 load
  - **做什么**: `ContentArea.tsx` 保持 LRU 淘汰逻辑不变，但 JSX 按稳定顺序渲染 kept viewers（避免 React 移动含 iframe 的 keyed wrapper 节点触发 iframe 重载）；`DrawioEditor.tsx` 用 `readyNonce`（每次 ready 消息自增）作 load effect 依赖，重载后再发 `drawio:editor:load`。
  - **为什么**: 用户真机反馈编辑态切页签再切回空白、编辑其他 drawio 也空白（headless 已复现：iframe 文档重载、view states 10→2）。
  - **验收**: `e2e/tauri/drawio-editing.spec.ts` 或新 e2e：打开 drawio 页面进入编辑态（画布非空）→ 切到另一页签 → 切回 → 画布仍有内容（`geDiagramContainer svg` 文本长度 > 0 且 iframe window 的 marker 未丢失/或重新载入后画布恢复）→ 再打开另一个 drawio 编辑也非空；取消/退出无残留。
  - **数据面**: 无

## 6. vsdx 含内容夹具

- [x] 6.1 `[change=drawio-editing-feedback/6.1]` 新增含形状 / 文字 / 连线的 `.vsdx` 预置样本并通过导入渲染 e2e
  - **做什么**: 新增内容型 vsdx 夹具（如 `e2e/fixtures/viewers/sample-content.vsdx` + mock 数据），e2e 断言导入后的画布出现文字/形状（如文本包含 "Start" 等），更新 `e2e/tauri/drawio-editing.spec.ts` 的 vsdx 用例；现有 minimal.vsdx 保留。
  - **为什么**: 用户反馈 vsdx 可以打开但预置文件无内容，无法验证格式显示。
  - **验收**: 打开新 vsdx 夹具后官方导入渲染出至少 1 个文本框与 1 条连线（画布文本不含/非空断言，文本严格等于夹具内文字）；原 vsdx 字节保持不变；取消退出无残留。
  - **数据面**: 无
