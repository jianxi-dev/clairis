# 任务 — drawio-editing-feedback

> 1 任务 = 1 票；票标题前缀 `[change=drawio-editing-feedback/<任务号>]`。
> 验收锚点：`openspec/changes/drawio-editing-feedback/anchors.md`（R-1..R-27）。
> 依赖：1.1 先行（boot/storage shim 与 locale 基础）；2.1 依赖 1.1；3.1 依赖 2.1；4.1 依赖 1.1；5.1、6.1 可并行无依赖。
> QG-6 集成 checkpoint：本 change 共 27 票（第二轮增 7.1–12.1，第三轮增 13.1–17.1，第四轮增 18.1–20.1，第五/六轮增 21.1–22.1，第七轮增 23.1–24.1，第八轮增 25.1–26.1，第九轮增 27.1）；在 4 票合并后与全部合并后各做一次集成检查（tsc + drawio e2e + 构建 + 浏览器打开一次）。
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


## 7. 第二轮：暗色首帧 / 未保存提示 / 长菜单限高（对账 #1 #2）

- [x] 7.1 `[change=drawio-editing-feedback/7.1]` 编辑态首帧即暗色（iframe src 带 `?dark=`）且加载后清掉「修改未保存」红条；长菜单限高可滚
  - **做什么**: `DrawioEditor.tsx` 把 `?dark=1|0` 拼进 iframe src，boot 带 dark；`biaoyue.html` 在 `drawio:editor:load` 与 `importVsdx` 成功后 `ui.clearStatus()`；宿主样式 `.mxPopupMenu { max-height: calc(100vh - 8px); overflow-y:auto }`。
  - **为什么**: 真机进入编辑态会先闪亮色再变暗；打开 drawio/vsdx 就带「修改未保存」红条；长下拉菜单顶出视口。
  - **验收**: 编辑态加载后 `.geStatusAlert` 节点数 0 且 `ui.editor.modified === false`；暗色下 iframe 首帧 `.geEditor` 含 `geDarkMode`；`.mxPopupMenu` 计算 `max-height` 非 none、`overflow-y` 为 auto。e2e 见第二轮反馈用例。
  - **数据面**: 无

## 8. 第二轮：标题栏折叠 / 退出编辑入菜单行 / Share 隐藏 / 全幅（对账 #3 #4）

- [x] 8.1 `[change=drawio-editing-feedback/8.1]` 折叠 drawio 标题栏（logo/文件名行）把菜单行提到顶行；退出编辑移到菜单行最右；Share 容器永久隐藏；编辑宿主画布全幅（官方页签行上移 16px 让出状态热区）
  - **做什么**: `biaoyue.html` 覆盖样式隐藏 `.geAppIcon` / `.geFilenameContainer` / `.geButtonContainer`，`.geMenubarContainer` 高 30px、`.geMenubar` top 0；退出编辑按钮追加进 `.geMenubar`；`.viewer-scope.drawio-editor-host` padding 0；官方页签行 `.geTabContainer` transform translateY(-16px) 让出状态热区。
  - **为什么**: 退出编辑占两行、标题栏占高度、共享按钮在每次更新 UI 后又冒出来、画布左右有留白。
  - **验收**: `.geMenubarContainer` 高 ≤32px；`.geMenubar` 含 `.biaoyue-exit-edit` 且 top 对齐（≤ menubarTop+4）；`.geMenubar .geButtonContainer` display none 且 `[data-biaoyue-hide]` 的 Share display none；宿主 `padding-left/right/bottom=0px`；官方页签行 `.geTabContainer` 上移 16px。
  - **数据面**: 无

## 9. 第二轮：便笺本默认加载 + 拖入 + 重启保留（对账 #5 #10）

- [x] 9.1 `[change=drawio-editing-feedback/9.1]` 便笺本默认加载、可拖入图形、重启后仍加载并保留内容
  - **做什么**: `biaoyue.html` 在 `App.main` 回调与加载后 `ensureScratchpad(ui)`（`ui.scratchpad` 为空且启用时调用 `ui.loadScratchpad()`，修复官方只在首次运行/旧配置版本 toggle、已有 `.drawio-config` 后重启消失的根因）；拖入走官方 `addSelectionToScratchpad` + `.scratchpad` 存储 shim。
  - **为什么**: 真机默认没有勾选便笺本；拖入无反应；重启后便笺本消失。
  - **验收**: 编辑态 `ui.scratchpad` 存在、侧栏出现「便笺本」；拖图形到 `.geDropTarget` 后 `scratchpad.getData()` 长度增长且含 `mxGraphModel`；reload 后仍加载、`.scratchpad` 内容保留。
  - **数据面**: 无

## 10. 第二轮：形状名中文补全 + 主题色变量 + 本地字体（对账 #6 #7 #8）

- [x] 10.1 `[change=drawio-editing-feedback/10.1]` 形状条目名默认中文补全；drawio CSS 变量跟随应用主题色（亮/暗/暖）；本机字体注入 drawio 字体列表
  - **做什么**: `biaoyue.html` 增加 `zhShapeTitle` 候选（规范化空格 + Extra 词表：圆角矩形/文本框等）；新增 `src/lib/drawioTheme.ts` 读取应用 `--app-accent*`/面板色并映射 drawio `--primary-*`/`--accent-*`/`--dark-*` 变量，经 boot/theme 消息注入；`DrawioEditor` 调 `list_system_fonts` 发 `drawio:editor:fonts` 写入 `Menus.prototype.defaultFonts`。
  - **为什么**: 侧栏仍有英文形状名（Rounded Rectangle/Textbox）；暗色/暖色主题下 drawio 按钮仍是默认蓝；drawio 字体列表只有内置字体。
  - **验收**: 侧栏 aria-label 含 矩形/圆角矩形/文本框/椭圆形/正方形/流程/文本；iframe `--primary-color` 严格等于宿主 `--app-accent-fill`、`--accent-color` 严格等于 `--app-accent-soft`；`Menus.prototype.defaultFonts.length > 9` 且含本机字体（mock：PingFang SC）。
  - **数据面**: 无

## 11. 第二轮：vsdx 泳道图色差（对账 #9）

- [x] 11.1 `[change=drawio-editing-feedback/11.1]` 修复 vsdx 导入后大片主题蓝底/泳道配色与本地 drawio 不一致；重建含内容夹具
  - **做什么**: `biaoyue.html` 的 `importVsdx` 在 `setFileData` 前运行 `normalizeVsdxStencilFills(root)`：`shape=stencil(...)` 中无 `<fill>`/`<fillstroke>` 指令的形状（如 Visio「阶段列表」容器）把 style 的 `fillColor` 置 `none`；重建 `e2e/fixtures/viewers/sample-content.vsdx`（无自定义 Geometry 的两个形状夹具）。
  - **为什么**: 真机打开用户 vsdx 时阶段列表容器整块呈主题蓝、说明文字难读；本地 drawio 同一文件为白底；根因是 v32.8.8 官方导入器对无 fill 指令 stencil 仍施加 fillColor。
  - **验收**: 导入含此类形状的 vsdx 后该 cell style 含 `fillColor=none`，整页蓝底消失；含内容夹具 e2e 仍断言文字 Start/End 与形状数 ≥2；原 vsdx 字节不变。
  - **数据面**: 无

## 12. 第二轮：打印适配 + 关闭打印窗不闪（对账 #11 #12）

- [x] 12.1 `[change=drawio-editing-feedback/12.1]` 打印输出按图形内容包围盒生成、fit 纸宽/纸高、多页分页；关闭打印窗口延迟清理避免闪回
  - **做什么**: `biaoyue.html` / DrawioViewer srcdoc 的 `currentSvg` 改为 `graph.getSvg(null,1,8,false,null,true,...,theme)` 内容包围盒 SVG（失败回退旧画布序列化）；`printDrawioSvg` 接受 `string | string[]`，每页包 `.drawio-print-page`；`print.css` 限制 svg `max-height:277mm` 且逐页分页；`afterprint` 后双 rAF + 120ms 再移除打印根。
  - **为什么**: 真机打印截取的是视口画布（只显示当前视口部分/缩放不对）；多页只打印当前视口；关闭打印窗时屏幕闪一下。
  - **验收**: 打印根包含 `.drawio-print-page` 且 SVG 含 `viewBox=`（内容包围盒）；`afterprint` 后打印根异步移除直到最终残留 0；单页/多页 CSS 分页与 fit 生效。
  - **数据面**: 无


## 13. 第三轮：便笺本轻提示 + 拖入兜底（对账第三轮 #1）

- [x] 13.1 `[change=drawio-editing-feedback/13.1]` 便笺本「+」无选中不再弹官方模态错误框，改为应用内轻提示；图形拖入便笺本加独立兜底与防重复
  - **做什么**: `biaoyue.html` 捕获点击 `.geLibraryButton[title=添加]`：无选中时 `stopImmediatePropagation` + `.biaoyue-toast` 提示「请先在画布中选中元素，再点击添加或拖入便笺本」；加 document 级 mousedown/mouseup 捕获：落点在便笺本区域且官方未同步新增 `.geItem` 时，`setTimeout 0` 补调 `ui.addSelectionToScratchpad(event)`，按 `.geItem` 数量与事件消费状态去重。
  - **为什么**: 真机点击 `+` 弹「未选择任何内容」模态报错；WKWebView 下拖入可能被 GraphHandler 复位导致官方 mouseup 不生效。
  - **验收**: 无选中点击 `+` 出现 toast 且无「未选择任何内容」文本；拖图形入便笺本后 `scratchpad.getData()` 中 `"xml"` 条目数精确 +1（不重复）。
  - **数据面**: 无

## 14. 第三轮：vsdx 默认只读预览 / 退出回预览 / 形状选择框悬停保护（对账第三轮 #2）

- [x] 14.1 `[change=drawio-editing-feedback/14.1]` vsdx 打开默认只读预览（点「编辑」再进编辑、退出编辑回预览）；修复「下一个图形」选择框鼠标滑入前消失；去掉 WebKit iframe title 悬浮提示
  - **做什么**: 新增 `src/lib/vsdxImport.ts`：离屏 iframe 经 `import-vsdx` 桥官方离线转 mxfile XML（缓存按 sha）；`DrawioViewer` vsdx 走只读 effect（本地合成页清单送 viewer 渲染），移除自动进编辑 effect；退出编辑 `reloadToken` 复用缓存回预览；`biaoyue.html` 包装 `hideShapePicker` 延迟 240ms，指针进入 `.geShapePicker` 取消、离开才隐藏；编辑 iframe 去掉 `title` 改 `aria-label`。
  - **为什么**: 用户反馈 vsdx 自动出现的图形选择框鼠标滑入前消失；希望 vsdx 与 drawio 一样默认预览，退出编辑能回到预览。
  - **验收**: 打开 vsdx 后无编辑宿主、有「编辑」入口、只读 viewer 输出 SVG；点编辑进入编辑画布；退出编辑回只读预览且 SVG 仍在；`showShapePicker` 后 `hideShapePicker(true)` 不立即消失、鼠标移入保持可见、移出关闭；iframe `title` 为空。
  - **数据面**: 无

## 15. 第三轮：去除「折叠 / 展开」按钮（对账第三轮 #3）

- [x] 15.1 `[change=drawio-editing-feedback/15.1]` 隐藏 drawio 顶栏右侧「折叠 / 展开」按钮（保留全屏与格式按钮）
  - **做什么**: `biaoyue.html` `hideCollapseExpandButton()` 在 `decorateUi`/App.main 回调中查找 `.geToolbarContainer .geButton` 标题为 `mxResources.get('collapseExpand')`（「折叠 / 展开」）设 `display:none` + `data-biaoyue-hide`。
  - **为什么**: 用户要求去除折叠/展开按钮。
  - **验收**: 工具栏中标题含「折叠」的按钮 `display:none`；「全屏」按钮仍可见。
  - **数据面**: 无

## 16. 第三轮：字体中文显示名 + 符号字体过滤（对账第三轮 #4）

- [x] 16.1 `[change=drawio-editing-feedback/16.1]` 字体菜单中文字体显示中文名（写入仍用 family）；过滤符号/图标字体（乱码名称消失）
  - **做什么**: `DrawioEditor` 把 `list_system_fonts` 的 `{family,localized}` 传给 iframe（过滤 symbol 名称兜底）；`biaoyue.html` `__biaoyueApplyFonts` 建 `__BI_FONT_LABELS__` 映射并包装 `Menus.prototype.styleChange` 替换 label（值不变）；Rust `list_system_fonts` 用 NSFont symbolicTraits 过滤 symbolic class 字体（Wingdings/Webdings/Zapf Dingbats/Apple Braille/Bodoni Ornaments/Symbol/Apple Color Emoji）。
  - **为什么**: 中文字体显示英文名；符号字体在字体菜单里把名称渲染成图标（乱码）。
  - **验收**: `__BI_FONT_LABELS__["PingFang SC"] === "苹方-简"`；`Menus.prototype.defaultFonts` 仍含 `PingFang SC`；`styleChange` 已包装；`cargo test fonts` 通过且枚举结果不含 Wingdings/Webdings 等符号字体。
  - **数据面**: 无

## 17. 第三轮：图形/分类名称汉化扩充（对账第三轮 #5）

- [x] 17.1 `[change=drawio-editing-feedback/17.1]` 侧栏图形条目与分类标题大范围汉化（术语短语/单词组合，专有名词保留）
  - **做什么**: `biaoyue.html` 重写 `zhShapeTitle`：短语表 + 单词术语表 + 官方 zh 单词兜底 + `X with Y` 规则 + `/` 分段 + 逐词组合（保留厂商专有名词）；包装 `Sidebar.prototype.createItem`（参数 1 名称）、`createTitle`、`createSection`，原有 createVertexTemplate* 保留兼容。
  - **为什么**: 第二轮后侧栏仍残留 Internal Storage 等 17 个英文条目，以及 Clipart/Atlassian/AWS 等英文分类。
  - **验收**: 默认可见侧栏条目包含 内部存储/数据存储/水平容器/列表项/曲线/双向箭头/虚线/点线/双向连接线/单向连接线/带标签连接线/带符号连接线/文本框/圆角矩形；除 `draw.io` 外无残留英文字母条目；分类含「剪贴画 / 计算机」「数据流图」，不含 `Clipart / Computer`、`Data Flow Diagram`。
  - **数据面**: 无


## 18. 第四轮：字体选中框显示中文名（对账第四轮 #1）

- [x] 18.1 `[change=drawio-editing-feedback/18.1]` 格式面板字体选择框显示本地化中文名（写入/模型仍用原 family）
  - **做什么**: `biaoyue.html` 新增 `localizedFontLabel(value)`（family → localized，兼容带引号 family）并包装 `Toolbar.prototype.setMenuText`，让「文本→字体」按钮文本也走映射；`Menus.prototype.styleChange` 复用该 helper；在 install 与 App.main 回调安装。
  - **为什么**: 字体下拉列表已中文，但选中后字体框仍显示 family 英文名（截图 LingWai SC）；根因是格式面板用 `Toolbar.setMenuText(..., fontFamily)` 显示当前值。
  - **验收**: 选中形状并在「文本」页签把字体设为 `PingFang SC` 后，字体按钮文本为「苹方-简」，模型 style 仍含 `fontFamily=PingFang SC`。
  - **数据面**: 无

## 19. 第四轮：预览态 ⌘+/-/0 缩放画布（对账第四轮 #2）

- [x] 19.1 `[change=drawio-editing-feedback/19.1]` 只读预览态 ⌘+/-/0 缩放 drawio 画布内容而非全局字号/按钮
  - **做什么**: `App.tsx` `handleScaleDelta` 把 `drawio`/`vsdx` 纳入 `viewerScaleKind`（走 `preview-scale` 事件）；键盘处理兼容 `e.key === "+"`；`DrawioViewer` 在非编辑态监听 `preview-scale`（带 paneId 隔离）转发 `handleZoomIn/Out/Reset` 到 viewer iframe（`drawio:zoom` ±1 / `drawio:reset`）。
  - **为什么**: 之前 drawio/vsdx 落入全局字号分支，⌘+/- 放大界面按钮而不是图像；macOS 原生菜单通过 Rust 转发 `preview-scale`，必须接入该通道。
  - **验收**: 只读预览按 ⌘+= 后 drawio:scale 变大、⌘+- 变小、⌘+0 回到 1.0；`--editor-font-size` 不变；全量 e2e 通过。
  - **数据面**: 无

## 20. 第四轮：图形名称中文前置 + 词表完善（对账第四轮 #3）

- [x] 20.1 `[change=drawio-editing-feedback/20.1]` 中英混合名称统一中文前置；补齐 Drop / Sad Smiley / Donut 等非专名并扩充词汇
  - **做什么**: `zhShapeTitle` 对 `/` 分段与逐词组合结果按「已译中文在前、未译英文/专名在后」重排（如 `iOS 图标`→`图标 iOS`、`AWS17 / Analytics`→`分析 / AWS17`、`Atlassian / Apps`→`应用 / Atlassian`）；映射为自身的专名（iOS/Android/UML 等）不视为已翻译；补充 Drop/Donut/Sad/Smiley/Flash/Sun/Moon 以及通用 UI、网络、BPMN、状态等大批术语与短语；暴露 `__biaoyueZhTitle` 供 e2e 直接断言映射。
  - **为什么**: 真机看到 Drop / Sad Smiley / Donut 等仍为英文，且混合条目中文排在英文后。
  - **验收**: `zhShapeTitle` 样例严格等于 水滴 / 甜甜圈 / 悲伤笑脸 / 笑脸 / 中性笑脸 / 闪电 / 图标 iOS / 分析 / AWS17 / 应用 / Atlassian；分类标题含「图标 iOS」「分析 / AWS17」；默认侧栏无残留英文条目（除 draw.io）。
  - **数据面**: 无


## 21. 第五轮：图形名称尽可能全量汉化（对账第五轮 #1）

- [x] 21.1 `[change=drawio-editing-feedback/21.1]` 补全 BPMN / ER / Mockup / Basic / UML / ArchiMate / SysML / iOS / Android / Flowchart 等核心库形状名汉化，尽量覆盖其余长尾非专名
  - **做什么**: `biaoyue.html` 扩充 `NAME_PHRASES` 与 `NAME_WORDS`：BPMN（Decorator/Initiating/Non-Initiating/Multi-Instance/Sequential/Terminate/Participant 等）、ER（Bi-Directional Association 等）、Mockup（Radiobutton/Checkboxes/Rating/Color Picker/Formatting Toolbar 等）、Basic（Arc/Bang/Cone/Diag Strap/Plaque/Polygon/Polyline/Pyramid/Wave 等）、UML/SysML/ArchiMate/iOS7/Android/Flowchart 词汇；资源精确匹配仅接受中文译名（`url=URL` 原样值不再挡住术语表）；token 逗号输出转中文逗号；暴露 `__biaoyueZhTitle` 测试钩子。
  - **为什么**: 用户截图反馈 `带Decorator的消息流程 Initiating`、`Bi-Directional Association`、`Radiobutton`、`Checkboxes`、`Rating`、`Multi-Instance, Sequential` 等仍英文或中英混杂，要求尽可能全译。
  - **验收**: 核心库 829 条标题中未译英文数为 0（除专名/缩写保留）；`__biaoyueZhTitle` 对 Decorator/Bi-Directional Association/Radiobutton/Checkboxes/Rating/Multi-Instance, Sequential/Arc/Terminate/Sort/find/URL/VPN/WiFi/Transfer 输出预期中文。
  - **数据面**: 无

## 22. 第六轮：vsdx 预览打开性能优化（对账第六轮 #1）

- [x] 22.1 `[change=drawio-editing-feedback/22.1]` vsdx 默认预览加载加速：转换结果持久缓存 + 离屏导入引擎单例复用 + 并行加载
  - **做什么**: `src/lib/vsdxImport.ts` 重构：离屏编辑器 iframe 单例（`data-biaoyue-vsdx-converter`）只启动一次，转换请求串行排队；转换结果按 vsdx sha256 缓存到内存 Map 与 localStorage（`biaoyue.vsdx-preview-cache.v2:<sha>`，单条 ≤2MB、最多保留 3 条），命中即返回不启动引擎；`DrawioViewer` 并行 `loadViewerScript()` 与 vsdx 转换/文件读取；`buildFrameSrcdoc` 按 viewer 脚本文本缓存 3.7MB srcdoc 字符串。
  - **为什么**: 真机打开小 vsdx 仍长时间显示「正在读取 Draw.io 图…」；根因是每次预览都新建离屏 iframe 重新加载/解析 app.min.js 12MB + extensions.min.js 4.6MB，并每次重拼 3.7MB srcdoc。
  - **验收**: 首次打开 vsdx 写入 localStorage 缓存键；同会话再开另一个 vsdx 时离屏转换 iframe 仍仅 1 个；reload 后重开同一 vsdx 命中缓存，不创建离屏转换 iframe 且预览渲染成功。
  - **数据面**: 无


## 23. 第七轮：核心库图形名汉化收尾（对账第七轮 #1）

- [x] 23.1 `[change=drawio-editing-feedback/23.1]` 补齐连字符复合词/斜杠组合词与核心库残余英文（如 Compensation-Event 子流程）
  - **做什么**: `zhWord` 支持连字符复合词逐段翻译（Compensation-Event → 补偿事件、Message-Event → 消息事件等，含 `message-event`/`error-event`/`signal-event`/`timer-event`/`conditional-event`/`escalation-event`/`compensation-event`/`multiple-event` 与 `sub-conversation`）；token 内 `A/B` 斜杠组合可拆译（Join/Fork → 汇合/分叉、Prev/next、Provided/Required）；补充 bright/catching/throwing/focused/pressed/scroll 等核心库残余术语；资源精确匹配只接受含中文译名。
  - **为什么**: 真机截图显示「子流程，中断，已折叠 Compensation-Event」等仍残留英文；核心库仍有 252 条部分英文标题。
  - **验收**: `__biaoyueZhTitle("Compensation-Event Sub-Process, Interrupting, Collapsed")` = 「补偿事件子流程，中断，已折叠」；Join/Fork、Prev/next、Provided/Required、Call Sub-Conversation 均中文；核心库 829 标题中除 iPad/iPhone 品牌名外无残留英文。
  - **数据面**: 无

## 24. 第七轮：移除预览加载文案与闪烁（对账第七轮 #2）

- [x] 24.1 `[change=drawio-editing-feedback/24.1]` vsdx/drawio 只读预览加载期间不再显示「正在读取 Draw.io 图…」「正在加载渲染器…」文案，避免闪一下
  - **做什么**: `DrawioViewer` 的 `loading` 初始值设为 `Boolean(filePath)`（首帧即加载态，避免先闪空态/错误态）；`loading` 分支仅渲染空白壳（无文案）；`srcdoc` 尚未就绪分支 `drawio-frame-loading` 内容置空；打开完成后正常渲染预览。
  - **为什么**: 真机速度已可接受，但缓存命中时加载文案仍会闪一下，观感不好；要求去掉闪与文字。
  - **验收**: 打开 vsdx 期间用 MutationObserver 监控 DOM，不出现「正在读取 Draw.io 图」/「正在加载渲染器」文本；最终预览 svg 正常渲染；全量 e2e 通过。
  - **数据面**: 无


## 25. 第八轮：恢复 pako（工程类 stencil/搜索/图形）与补齐缺失图片资产（对账第八轮 #1 #3 #5）

- [x] 25.1 `[change=drawio-editing-feedback/25.1]` 恢复全局 pako 并给 Graph.decompress 加 XML 守卫；补回编辑器 img/ 资源（Atlassian 等 logo 不再显示问号）
  - **做什么**: `biaoyue.html` 在 `install()` 里恢复 `window.pako = PAKO`，并把 `Graph.decompress` 包成 XML 输入原样返回；删除此前临时自建的 `resources/stencils` 与 `mxUtils.get` stencil 拦截（`stencils.min.js` 已内置全部 stencil 压缩数据，pako 恢复后 `loadStencil`/搜索索引解压才可用）；从本机官方 draw.io 包补齐 `public/viewers/drawio/editor/img/**`（含 `img/lib/atlassian` etc）与 `stencils/clipart/Gear_128x128.png`（附 LICENSE）。
  - **为什么**: 根因是 bridge 为让未压缩页通过 Graph.decompress 而删除了 `window.pako`，连带 `stencils.min.js` 的 `decode`（ReferenceError: pako is not defined）与 `updateSearchIndex` 的压解失败，造成工程类/电路类 stencil 分类空白、搜索报 `JSON Parse error`；同时离线包缺 `img/lib` 导致 Atlassian/Jira/Fisheye 等图形显示问号。
  - **验收**: `mxStencilRegistry.loadStencilSet("stencils/electrical/diodes.xml", null, true)` 后 stencils > 10；搜索「图像」无 JSON Parse error 弹窗；`img/lib/atlassian/Jira_Logo.svg` 可加载（naturalWidth>0）。
  - **数据面**: 无

## 26. 第八轮：模型/徽标/电路图形名汉化补全（对账第八轮 #2 #4）

- [x] 26.1 `[change=drawio-editing-feedback/26.1]` 补齐 Notch/Tailed 箭头、Web Logos/Web Icons 品牌名与电路（Diodes/Transistors 等）术语汉化
  - **做什么**: `biaoyue.html` 新增 `BRAND_NAMES`（188 个 Web Logos/Web Icons 标题→中文，如 Facebook=脸书、Google=谷歌、Amazon=亚马逊、Box=盒子、iOS=苹果系统、JSON=轻量数据、RSS=订阅源）；`INLINE_PHRASES` 多词术语内联替换（Field Effect/Flip-Flop/Current Transformer/Bridge Rectifier/Break·Make·Changeover Contact/D Type/JK Flip-Flop 等）；补充箭头与电气词表（Tailed Arrow with Notch→带缺口带尾箭头、Notched Arrow→带缺口箭头、PN Diode、Schottky Diode、Field Effect Diode、Four Layer Diode、Tunnel/Zener/Gunn Diode、N-channel JFET、NMOS/PMOS/IGBT/NPN/PNP 等）；连字符数字处理（2-Way→2路）。
  - **为什么**: 真机反馈「带Notch的箭头 Tailed」未译；未加载的网页徽标/图标库仍英文；电路图分类标题与二极管/晶体管名多英文或半译。
  - **验收**: `__biaoyueZhTitle` 输出预期（见 anchors R-26）；e2e 通过。
  - **数据面**: 无


## 27. 第九轮：高级树形标题修复 + PID/流程工程词表补全（对账第九轮 #1–#3）

- [x] 27.1 `[change=drawio-editing-feedback/27.1]` 修复 `[object Element]` 图形名与 Sub Topic/Orgchart/Organization/Division 未译；补齐流程工程（PID/Compressors/Driers/Feeders）词表并按「仅多词缩写保留原文」扩大翻译
  - **做什么**: `biaoyue.html` 的 `createItem`/方法参数包装对 DOM Element 标题（`setAttributeForCell` 包裹成 UserObject 后 `l.value` 为 Element）取 `label`/`textContent` 再翻译；补充 sub/topic/organization/division/orgchart/tree/parent/child/central/idea 等词；针对流程工程补 180+ 词（pump/compressor/drier/feeder/valve/exchanger/centrifuge/agitator/transmitter/pressure/flange/turbine/damper/...）；翻译策略改为只对多词缩写/专有代号保留原文，其余词翻译。
  - **为什么**: 真机反馈 `主题 Sub`、`Orgchart` 未译；高级库某图形显示 `[object Element]` 且缩略图无名称；流程工程 / Compressors ISO / Driers / Feeders 大量名称仍英文。
  - **验收**: `__biaoyueZhTitle` 输出 Sub Topic=子主题、Orgchart=组织结构图、Organization=组织、Division=部门、Sub Section=子区域、Tree Container=树容器、Central Idea=中心想法、Gear Pump=齿轮泵、Heat Exchanger=热交换器；展开高级库无包含 `[object` 的标题且出现 子主题/组织结构图/子区域。
  - **数据面**: 无

## 28. 第十轮：整词整体翻译 + 分类 / 添加元素窗口中文（对账第十轮 #1 #2）

- [x] 28.1 `[change=drawio-editing-feedback/28.1]` 整词短语翻译（Directed/Sankey Link/Jump-In Arrow/再沸器/蛇形/bzzzzt）与图形分类、添加元素窗口分类/条目全中文
  - **做什么**: `biaoyue.html` 将整词短语（`directed / directed data association`→有向数据关联、`sankey link`→桑基图连线、`jump-in arrow`→跳入箭头、`reboiler`→再沸器、`snake`→蛇形、`bzzzzt`/`bzzzt`→调用编排活动）加入 `NAME_PHRASES`；单字分类/厂商词移入 `NAME_WORDS` 末尾覆盖旧条目（engineering/electrical/software/networking/atlassian/archimate/... 及 alibaba cloud/google cloud platform/ibm cloud/atlassian (legacy) 等短语）；`translateSidebarEntries(ui)` 在 `App.main` 回调递归翻译 `sidebar.entries` 标题，使添加元素（更多图形）窗口分类标题与条目名中文。
  - **为什么**: 用户第 10 轮反馈图形名要整体翻译而非只译某个单词（Sankey/Directed/Jump-In 等），bzzzt 名称错误，部分词/分类未译，并要求添加元素窗口中的分类名称也翻译。
  - **验收**: `__biaoyueZhTitle` 整词/分类样本严格等于预期；添加元素窗口分类头为 标准/软件/网络/商务/其他，条目含 阿里云/谷歌云平台/旧版艾特莱森/旧版思杰/架构建模 4/价值流图/系统建模语言/威胁建模/流体动力（ISO 1219）且无 Alibaba Cloud/Google Cloud/legacy/Atlassian ( 残留。
  - **数据面**: 无

## 29. 第十轮：现代 Web Icons / Web Logos 品牌替换（对账第十轮 #3）

- [x] 29.1 `[change=drawio-editing-feedback/29.1]` 网页徽标/网页图标库改为 68 个当前主流互联网品牌本地 SVG
  - **做什么**: 新增 `public/viewers/drawio/editor/resources/brands/*.svg`（68 个，simple-icons 图标 + 品牌色圆角底）；`biaoyue.html` 新增 `MODERN_BRANDS` 与 `installModernBrandPalettes()`，覆盖 `Sidebar.prototype.addWebLogosPalette`（网页徽标，64px）与 `addWebIconsPalette`（网页图标，48px），条目使用本地 `resources/brands/<slug>.svg` 并保留搜索标签；现代品牌标签加入 `MODERN_BRAND_LABELS` 跳过二次翻译，保持官方名称（GitHub/YouTube/微信/哔哩哔哩/OpenAI 等）。
  - **为什么**: 用户要求把网页徽标和图标换成当前流行品牌，旧库绝大多数已过时、使用频率低。
  - **验收**: 启用 Web Icons 库后侧栏出现「网页图标」「网页徽标」；展开网页徽标有 ≥60 个条目，aria-label 含 微信/哔哩哔哩/小红书/OpenAI/Claude/GitHub，不含 Windows/Skype/Picasa；`resources/brands/wechat.svg` 可加载（naturalWidth > 0）。
  - **数据面**: 无

## 30. 第十一轮：箭头 / 标识 / 运动图形名补全（对账第十一轮 #1 #2）

- [x] 30.1 `[change=drawio-editing-feedback/30.1]` 补全箭头（Triad/Quad/Bent/Chevron/Slender/Stylised 等）、Eject、标识/运动（Sports 全 80 项）及全部标识分类（动物/食品/医疗/自然/人物/安全/科学/运动/科技/交通/旅行）图形名；修正中英混合分类标题翻译
  - **做什么**: `biaoyue.html` 在 `NAME_PHRASES` 补 304 条整词短语：箭头库 Triad Arrow=三向箭头、Quad Arrow=四向箭头、Callout Quad Arrow=标注四向箭头、Bent Left/Right/Up Arrow=左/右/上弯箭头、Chevron Arrow=V 形箭头、Circular Arrow=环形箭头、Slender/Sharp/Notched 箭头等；Eject=弹出、Tape Ejecting=纸带弹出；basic Cloud Rect=云形矩形、Parallelepiped=平行六面体；flowchart Summing Function=求和功能；`signs/*` 十一类 pictogram 全量中文（如 Amphiteater=露天剧场、Cross Country Skiing 1=越野滑雪 1、Jet Ski=水上摩托、Picnic Table 1=野餐桌 1、Whale Viewing=观鲸、Billboard 类同）；`zhShapeTitle` 对已含中文的标题保留原文，但对 `"标识 / Sports"` 这类含 ` / ` 的中英混合标题仍翻译英文分段（→ 标识 / 运动）；新增 `sports=运动` 词。
  - **为什么**: 用户第十一轮截图反馈 `箭头 Triad`、`箭头 Quad` 未译、`Eject` 未译，以及「标识 / Sports」栏大量运动图形名仍英文/半译（Amphi.../Archery/Baseball/...）。要求再检查这类名称并全部翻译。
  - **验收**: `__biaoyueZhTitle` 输出 Triad Arrow=三向箭头、Quad Arrow=四向箭头、Eject=弹出、标识 / Sports=标识 / 运动、Amphiteater=露天剧场、Cross Country Skiing 1=越野滑雪 1、Jet Ski=水上摩托、Picnic Table 1=野餐桌 1、Rock Collection=岩石采集、Snow Shoeing=雪鞋徒步、Whale Viewing=观鲸、Arrow NE=东北箭头；`signs/*` + arrows + basic + flowchart 全部 stencil 名称除 TDD/USB 缩写外无英文残留。
  - **数据面**: 无

## 31. 第十一轮：网页徽标/网页图标视觉区分 + 现代品牌扩充（对账第十一轮 #3 #4）

- [x] 31.1 `[change=drawio-editing-feedback/31.1]` 网页徽标（彩色圆角底）与网页图标（透明底品牌色图形）视觉区分；品牌从 68 扩充到 171 个，补充中美 AI 模型、网站与工具，TikTok 默认显示「抖音」
  - **做什么**: 生成 `resources/brands/*.svg` 171 个品牌色圆角底徽标与 `resources/brand-icons/*.svg` 171 个透明底品牌色图形；`MODERN_BRANDS` 扩充至 171 条（新增 DeepSeek、Kimi、通义千问、MiniMax、网易云音乐、快手、字节跳动、微信读书、阿里巴巴、Signal、Anthropic、Google Gemini、Perplexity、Hugging Face、Cursor、GitHub Copilot、Windsurf、Meta AI、Meta、Ollama、Mistral AI、OpenRouter、LangChain、Replicate、Suno、ElevenLabs、Railway、Vercel、Cloudflare、Netlify、DigitalOcean、AWS、Azure、Firebase、Supabase、WordPress、Webflow、Wix、Trello、Jira、Confluence、Bitbucket、Asana、ClickUp、Linear、Zapier、IFTTT、Airtable、Miro、Grafana、Postman、Prometheus、Datadog、Sentry、MongoDB、PostgreSQL、MySQL、Redis、Stripe、Coinbase、Binance、Steam、Xbox、PlayStation、Epic Games、Roblox、Quora、Yelp、Tripadvisor、Vimeo、SoundCloud、IMDb、Duolingo、Coursera、Udemy、Grammarly、必应、DuckDuckGo、Yandex、Google 文档/表格/日历、Chrome、Firefox、Safari、Edge、Brave、Opera、Linux、Ubuntu、Windows、React、Vue.js、Next.js、Node.js、TypeScript、Python、Rust、Go、Tailwind CSS、Bootstrap、Git 等）；`tiktok` 条目名改为「抖音」；`addWebLogosPalette` 与 `addWebIconsPalette` 分别引用两套资产与提示，保持 64/48px 尺寸和搜索标签；`MODERN_BRAND_LABELS` 跳过名称二次翻译。
  - **为什么**: 用户反馈网页徽标与网页图标内容完全相同没有区分意义，覆盖图标还不够，要求列出中美知名 AI 模型、网站、工具等，并指定 TikTok 默认显示抖音。
  - **验收**: 启用 Web Icons 库后展开「网页徽标」「网页图标」各 ≥150 项（171 项）；徽标图片引用 `resources/brands/`，图标引用 `resources/brand-icons/`，两者图片均可加载；aria-label 含 微信/抖音/DeepSeek/Kimi/通义千问/Google Gemini/Perplexity/Cursor/GitHub Copilot/OpenAI/Claude/GitHub/网易云音乐/快手/Vercel/Cloudflare，不含 TikTok/Skype/Picasa。
  - **数据面**: 无

## 32. 第十二轮：热门 AI / 开发工具品牌扩充（对账第十二轮 #1）

- [x] 32.1 `[change=drawio-editing-feedback/32.1]` 加入 OpenCode、Pi、Orca、Omarchy 等热门 AI 与开发工具品牌（品牌库 171 → 206）
  - **做什么**: `MODERN_BRANDS` 新增 35 个热门 AI/开发工具与桌面工具品牌：OpenCode、Pi（官方 `pi.dev/logo-auto.svg` 彩色像素 π）、Orca（官方 `Orca.app` logo SVG 重着色）、Omarchy；Claude Code、Cline、Amp、Trae、Warp；Zed、VS Code、VSCodium、JetBrains、IntelliJ IDEA、PyCharm、WebStorm、Neovim、Vim、Sublime Text；Ghostty、Alacritty、kitty、tmux、iTerm2、fish shell、Homebrew、Raycast；Arch Linux、CachyOS、Hyprland、GNOME、KDE、NixOS；Obsidian、Anytype。重新生成 `resources/brands/*.svg` 与 `resources/brand-icons/*.svg` 各 206 个（徽标为品牌色圆角底，图标为透明底图形）。
  - **为什么**: 用户第十二轮反馈要求把现在热门的 opencode/pi/orca 等及 omarchy 等加入图形库。
  - **验收**: 展开「网页徽标」「网页图标」各 ≥200 项（206 项），aria-label 含 OpenCode/Pi/Orca/Omarchy/Claude Code/Cline/Amp/Trae/Warp/Zed/VS Code/Neovim/Ghostty/Obsidian/Raycast/Homebrew/Arch Linux/Hyprland 等；`brands` 与 `brand-icons` 下 opencode/pi/orca/omarchy SVG 均可加载；Pi 保留官方三色路径、Orca 使用官方鲸鱼路径与 `#242424` 底。
  - **数据面**: 无
