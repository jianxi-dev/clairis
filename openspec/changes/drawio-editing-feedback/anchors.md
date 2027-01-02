# 验收锚点 — drawio-editing-feedback

> 无原型 change；锚点来源全部为用户一手观察（spec issue #3466 输入对账 #N）与显式设计决策（design.md D-N）。断言含具体期望值与来源。

## R-1 编辑态中文本地化 / 主题跟随 / 全幅画布 / 隐藏文件名（对账 #1 #2 #3 #6）

进入编辑态后界面默认中文、主题跟随应用、画布全幅且无页面边界、drawio 顶栏不显示文件名。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 编辑态默认中文界面 | 打开 drawio 页面进入编辑态后，drawio 菜单/侧栏出现中文文案（如「通用」「文件」）；`mxLanguage` 严格等于 `zh`；侧栏分类文本不含 `General` | 一手观察:对账#1;决策:D1 |
| A-1.2 | exact | 主题跟随应用 | 应用为暗色时 drawio `.geEditor` 的 classList 含 "geDarkMode" 且 `color-scheme` 严格等于 "dark"；切回亮色后不含 "geDarkMode" | 一手观察:对账#2;决策:D2 |
| A-1.3 | exact | 画布全幅与无页宽边界 | 编辑宿主 `.drawio-editor-host` 计算 `max-width` 严格等于 "none"；`ui.editor.graph.pageVisible` 严格等于 false（"false"） | 一手观察:对账#3;决策:D3 |
| A-1.4 | exact | 隐藏 drawio 文件名 | drawio 顶栏 `ui.fnameWrapper` 计算 `display` 严格等于 "none"；界面不含 "Untitled Diagram" / "未命名绘图" 文本 | 一手观察:对账#6;决策:D4 |

## R-2 宿主顶栏移除与保存 / 退出联动（对账 #4 #5 #9）

宿主不渲染编辑态顶部按钮区；drawio 顶栏「退出编辑」可用；drawio 保存与宿主落盘联动并清未保存提示；另存与文件菜单动作接线。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 宿主顶栏移除 | 编辑态 `[data-testid="drawio-editor-status"]` / `drawio-editor-save` / `drawio-editor-exit` 节点数严格等于 0 | 一手观察:对账#4;决策:D5 |
| A-2.2 | state-machine | drawio 顶栏退出编辑替代 Share | `ui.shareButton` 不显示；drawio 顶栏出现「退出编辑」按钮，点击后退出回只读（编辑宿主节点数 = 0）且无残留 | 一手观察:对账#4;决策:D5 |
| A-2.3 | state-machine | drawio 保存联动宿主落盘 | 改动后触发 drawio `save` 动作或 ⌘S：磁盘字节变化、`drawo:editor:changed` 流正常；完成后 `.geStatusAlert` 节点数 = 0 且 `ui.editor.modified === false` | 一手观察:对账#5;决策:D6 |
| A-2.4 | state-machine | 另存为与正确动作 id | 触发 drawio 动作 "saveAs..." 后宿主另存为落盘（新路径非空、页签 path 变为 "新路径"、sha 更新）；"save"/"saveAs..."/"print..." 三个动作的 funct 非原始官方实现（被覆盖） | 一手观察:对账#9;决策:D6 |

## R-3 drawio 打印图形（对账 #9 #10）

drawio 文件菜单打印 / ⌘P 与页签右键「打印」输出图形（SVG）而非 XML 源码。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 页签右键打印输出图形 | 对 drawio 页签触发右键「打印」后 `#biaoyue-print-root` 存在且含 `<svg` 或 `data:image/svg+xml`，其 `innerHTML` 不含 `<mxfile`；`window.print` 调用次数 ≥ 1 | 一手观察:对账#10;决策:D7 |
| A-3.2 | state-machine | drawio 文件菜单打印同通道 | 触发 drawio `print...` 动作后同样出现打印根且输出 SVG；`afterprint` 后打印根残留 = 0 | 一手观察:对账#9;决策:D7 |

## R-4 drawio 本地存储持久化（对账 #8 #12）

编辑态 iframe localStorage 快照写入宿主 localStorage 并在重启/重挂后恢复（便笺本 / 更多图例库 / 设置）。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 写入同步到宿主快照 | 在编辑态 iframe 写入 `localStorage.setItem('probeKey','probeValue')` 后宿主 localStorage 键 `biaoyue.drawio-storage.v1` 的 JSON 中 `probeKey` 严格等于 `probeValue` | 一手观察:对账#12;决策:D8 |
| A-4.2 | state-machine | 重启恢复 | 重挂 DrawioEditor 后 boot 注入快照，iframe `localStorage.getItem('probeKey')` 严格等于 `probeValue`；`ui.isScratchpadEnabled() === true`；便笺本侧栏存在且不残留旧监听 | 一手观察:对账#8,#12;决策:D8 |

## R-5 切页签回来不空白（对账 #7）

编辑态切到其它页签再切回，画布内容保持；打开编辑另一个 drawio 文件也正常。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | state-machine | 切页签后画布仍非空 | 打开 drawio 页面进入编辑态（画布 `svg` 文本长度 > 0）→ 切到另一页签 → 切回 → 画布 `geDiagramContainer svg` 文本长度仍 > 0 且 iframe window 未重载（marker 仍在或重载后画布已恢复非空） | 一手观察:对账#7;决策:D9 |
| A-5.2 | state-machine | 另一个 drawio 编辑也正常 | 再打开编辑另一个 `.drawio` 页签，画布 `geDiagramContainer svg` 文本长度 > 0；取消退出后无残留 | 一手观察:对账#7;决策:D9 |

## R-6 vsdx 含内容夹具（对账 #11）

新增含形状/文字/连线的 `.vsdx` 样本并通过导入渲染验证。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 含内容 vsdx 渲染可见 | 打开含内容 vsdx 夹具进入画布后，画布 `geDiagramContainer svg` 文本包含夹具内文字（如 `Start`），且存在 ≥ 1 个形状；原 vsdx 磁盘字节不变 | 一手观察:对账#11;决策:D10 |


## R-7 第二轮：暗色首帧 / 未保存提示 / 长菜单限高（对账第二轮 #1 #2）

进入编辑态首帧即暗色、加载后无未保存红条、长菜单不超过视口并可滚动。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | 加载后无未保存提示 | 打开 drawio 或 vsdx 编辑态后 `.geStatusAlert` 节点数 = 0 且 `ui.editor.modified === false` | 一手观察:二轮对账#1;决策:D13 |
| A-7.2 | exact | 首帧暗色 | 暗色主题下 iframe src 含 `dark=1` 且加载后 `.geEditor` classList 含 `geDarkMode` | 一手观察:二轮对账#1;决策:D13 |
| A-7.3 | exact | 长菜单限高 | `.mxPopupMenu` 计算 `max-height` 非 none 且 `overflow-y` = auto | 一手观察:二轮对账#2;决策:D13 |

## R-8 第二轮：标题栏折叠 / 退出入菜单行 / Share 隐藏 / 全幅（对账第二轮 #3 #4）

drawio 标题栏折叠为单行菜单行，退出编辑位于菜单行最右；Share 永久隐藏；编辑宿主横向全幅。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | 标题栏折叠与 Share 隐藏 | `.geMenubarContainer` 高 ≤32px；`.geMenubar .geButtonContainer` 计算 display = none；隐藏 Share 的 display = none | 一手观察:二轮对账#3;决策:D14 |
| A-8.2 | exact | 退出编辑在菜单行 | `.biaoyue-exit-edit` 在 `.geMenubar` 内且 top ≤ menubarTop+4；点击退出回只读 | 一手观察:二轮对账#3;决策:D14 |
| A-8.3 | exact | 宿主横向全幅 | `.drawio-editor-host` padding = 0px；官方页签行 `.geTabContainer` 上移 16px 让出状态热区 | 一手观察:二轮对账#4;决策:D14 |

## R-9 第二轮：便笺本默认加载 / 拖入 / 重启保留（对账第二轮 #5 #10）

便笺本默认显示并可拖入图形，重启后仍加载并保留内容。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-9.1 | state-machine | 便笺本加载与重启恢复 | 编辑态 `ui.scratchpad` 存在且侧栏含「便笺本」；reload 后 `ui.scratchpad` 仍存在且 `.scratchpad` 内容保留（含 `mxGraphModel`） | 一手观察:二轮对账#5,#10;决策:D15 |
| A-9.2 | state-machine | 拖图形进便笺本 | 把画布形状拖到 `.geDropTarget` 后 `scratchpad.getData()` 长度增长且含 `mxGraphModel` | 一手观察:二轮对账#5;决策:D15 |

## R-10 第二轮：形状名中文 / 主题色变量 / 本地字体（对账第二轮 #6 #7 #8）

侧栏形状名默认中文；drawio 强调色变量跟随应用主题；本机字体注入字体列表。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-10.1 | exact | 形状条目名中文 | 侧栏 aria-label 含 矩形、圆角矩形、文本框、椭圆形、正方形、流程、文本 | 一手观察:二轮对账#6;决策:D16 |
| A-10.2 | exact | 主题色变量映射 | iframe `--primary-color` 严格等于宿主 `--app-accent-fill`；`--accent-color` 严格等于宿主 `--app-accent-soft` | 一手观察:二轮对账#7;决策:D16 |
| A-10.3 | exact | 本地字体注入 | `Menus.prototype.defaultFonts.length > 9` 且包含 `PingFang SC` | 一手观察:二轮对账#8;决策:D16 |

## R-11 第二轮：vsdx 泳道图色差（对账第二轮 #9）

导入 vsdx 时无 fill 指令的 stencil 形状不再填主题色；含内容夹具可渲染。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-11.1 | exact | 无 fill 的 stencil 不填充 | 导入后此类 cell 的 style 含 `fillColor=none`；含内容 vsdx 夹具仍渲染 Start/End 文本且形状数 ≥2 | 一手观察:二轮对账#9;决策:D17 |

## R-12 第二轮：打印适配 / 关闭不闪（对账第二轮 #11 #12）

打印输出内容包围盒 SVG 并 fit 纸张/分页；关闭打印窗口延迟清理不闪回。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-12.1 | exact | 打印内容包围盒 SVG | `#biaoyue-print-root` 含 `.drawio-print-page` 且 SVG 含 `viewBox=` 属性；打印根不含 `<mxfile` | 一手观察:二轮对账#11;决策:D18 |
| A-12.2 | state-machine | afterprint 延迟清理 | 触发 `afterprint` 后打印根在下一帧后异步移除，最终残留 = 0 | 一手观察:二轮对账#12;决策:D18 |


## R-13 第三轮：便笺本轻提示 / 拖入兜底（第三轮对账 #1）

便笺本「+」无选中给轻提示不弹官方错误框；图形拖入新增且不重复。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-13.1 | state-machine | 无选中点添加不弹错误 | 无选中点击便笺本添加按钮后 `.biaoyue-toast` 文本含「请先在画布中选中元素」，body 文本不含「未选择任何内容」 | 一手观察:三轮#1;决策:D19 |
| A-13.2 | state-machine | 拖图形入便笺本仅新增一条 | 拖可见图形到 `.geDropTarget` 后 `scratchpad.getData()` 中 `"xml"` 出现次数 = 1（从 0 → 1） | 一手观察:三轮#1;决策:D19 |

## R-14 第三轮：vsdx 默认预览 / 退出回预览 / 图形选择框悬停保护（第三轮对账 #2）

vsdx 默认只读预览、可编辑、退出回预览；图形选择框延迟隐藏且可滑入；iframe 无 title 提示。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-14.1 | state-machine | vsdx 默认预览 | 打开 vsdx 后 `drawio-editor-host` 数 = 0、`drawio-edit-entry` 可见、只读 iframe 中存在可见 svg | 一手观察:三轮#2;决策:D20 |
| A-14.2 | state-machine | vsdx 编辑与退出回预览 | 点编辑后编辑宿主数 = 1 且画布可编辑；点退出编辑后宿主数 = 0、编辑入口可见、只读 iframe svg 可见 | 一手观察:三轮#2;决策:D20 |
| A-14.3 | state-machine | 图形选择框可滑入 | `showShapePicker` 后 `hideShapePicker(true)` 不立即移除；mouseover 350ms 后仍在；mouseout 后关闭 | 一手观察:三轮#2;决策:D20 |
| A-14.4 | exact | iframe title 悬浮提示去除 | 编辑 iframe `title` 属性为空且保留 `aria-label` | 一手观察:三轮#2;决策:D20 |

## R-15 第三轮：去除折叠 / 展开按钮（第三轮对账 #3）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-15.1 | exact | 折叠 / 展开按钮隐藏 | 顶栏标题含「折叠」的按钮计算 display = none；「全屏」按钮 display 不等于 none | 一手观察:三轮#3;决策:D21 |

## R-16 第三轮：字体中文名 / 符号字体过滤（第三轮对账 #4）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-16.1 | exact | 中文字体显示中文名 | `__BI_FONT_LABELS__["PingFang SC"]` = 「苹方-简」；`Menus.prototype.defaultFonts` 仍含 `PingFang SC`；styleChange 已包装 | 一手观察:三轮#4;决策:D22 |
| A-16.2 | exact | 符号字体过滤 | `cargo test fonts` 通过；本机字体枚举不含 Wingdings/Webdings/Wingdings 2/Wingdings 3/Zapf Dingbats/Symbol/Apple Braille/Bodoni Ornaments/Apple Color Emoji | 一手观察:三轮#4;决策:D22 |

## R-17 第三轮：图形 / 分类名称汉化扩充（第三轮对账 #5）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-17.1 | exact | 默认侧栏条目中文 | 侧栏 aria-label 含 内部存储/数据存储/水平容器/列表项/曲线/双向箭头/虚线/点线/双向连接线/单向连接线/带标签连接线/带符号连接线/文本框/圆角矩形；除 `draw.io` 外无残留纯英文条目 | 一手观察:三轮#5;决策:D23 |
| A-17.2 | exact | 分类标题中文 | `.geTitle` 含「剪贴画 / 计算机」「数据流图」，不含 `Clipart / Computer`、`Data Flow Diagram` | 一手观察:三轮#5;决策:D23 |


## R-18 第四轮：字体选中框中文名（第四轮对账 #1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-18.1 | exact | 选中字体后字体框显示中文名 | 选中形状并把 fontFamily 设为 `PingFang SC` 后，`a.geStyleBtn[title="字体"]` 文本 = 「苹方-简」；模型 style 仍为 `fontFamily=PingFang SC` | 一手观察:四轮#1;决策:D24 |

## R-19 第四轮：预览态 ⌘+/-/0 缩放画布（第四轮对账 #2）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-19.1 | state-machine | 预览快捷键缩放画布不改字号 | 只读预览按 Cmd+= 后 `drawio:scale` 增大、Cmd+- 后减小、Cmd+0 复位到 1.0；`--editor-font-size` 前后不变 | 一手观察:四轮#2;决策:D25 |

## R-20 第四轮：图形中文前置 + 词表完善（第四轮对账 #3）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-20.1 | exact | 中文前置与补词 | `zhShapeTitle` 输出：Drop=水滴、Donut=甜甜圈、Sad Smiley=悲伤笑脸、Smiley=笑脸、Neutral Smiley=中性笑脸、Flash=闪电、iOS Icons=图标 iOS、AWS17 / Analytics=分析 / AWS17、Atlassian / Apps=应用 / Atlassian | 一手观察:四轮#3;决策:D26 |
| A-20.2 | exact | 分类标题中文化前置 | `.geTitle` 含「图标 iOS」「分析 / AWS17」；默认侧栏 aria-label 无残留纯英文（除 `draw.io`） | 一手观察:四轮#3;决策:D26 |


## R-21 第五轮：图形名称全量汉化（第五轮 #1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-21.1 | exact | 核心库图形名汉化补全 | `__biaoyueZhTitle` 输出：Initiating Message Flow with Decorator=带装饰器的发起消息流程、Bi-Directional Association=双向关联、Radiobutton=单选按钮、Checkboxes=复选框、Rating=评分、Multi-Instance, Sequential=多实例，顺序、Arc=圆弧、Terminate=终止、Sort/find=排序/查找、URL=网址、VPN=虚拟专用网络、WiFi=无线网络、Transfer=传输 | 一手观察:五轮#1;决策:D27 |
| A-21.2 | exact | 核心库无残留未译 | 核心库（BPMN/ER/Mockup/Basic/UML/ArchiMate/SysML/iOS/Android/Flowchart）829 个标题中未译英文数 = 0 | 一手观察:五轮#1;决策:D27 |

## R-22 第六轮：vsdx 预览打开性能优化（第六轮 #1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-22.1 | state-machine | 转换结果缓存 | 首次打开 vsdx 后 localStorage 出现 `biaoyue.vsdx-preview-cache.v2:` 缓存键；再次打开第二个不同 vsdx 后缓存键数 = 2 | 一手观察:六轮#1;决策:D28 |
| A-22.2 | state-machine | 离屏导入引擎单例 | 同会话连续打开两个不同 vsdx 后 `iframe[data-biaoyue-vsdx-converter]` 数量 = 1 | 一手观察:六轮#1;决策:D28 |
| A-22.3 | state-machine | 缓存命中不再启动引擎 | reload 后重开同一 vsdx，预览 svg 渲染成功，期间新建的 `data-biaoyue-vsdx-converter` iframe 数 = 0 | 一手观察:六轮#1;决策:D28 |


## R-23 第七轮：核心库图形名汉化收尾（第七轮 #1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-23.1 | exact | 复合词/斜杠词/残余术语补全 | `__biaoyueZhTitle` 输出：`Compensation-Event Sub-Process, Interrupting, Collapsed`=补偿事件子流程，中断，已折叠、`Join/Fork Node`=汇合/分叉节点、`Prev/next button`=上一个/下一个按钮、`Provided/Required Interface`=提供/必填接口、`Call Sub-Conversation`=呼叫子会话 | 一手观察:七轮#1;决策:D29 |
| A-23.2 | exact | 核心库无残留非品牌英文 | 核心库 829 标题翻译结果除 iPad/iPhone 品牌名外无 ASCII 英文残留 | 一手观察:七轮#1;决策:D29 |

## R-24 第七轮：移除预览加载文案与闪烁（第七轮 #2）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-24.1 | state-machine | 加载期间无加载文案 | 打开 vsdx 期间 DOM 不出现「正在读取 Draw.io 图」或「正在加载渲染器」文本；最终只读预览 svg 可见 | 一手观察:七轮#2;决策:D30 |


## R-25 第八轮：pako 恢复（stencil/搜索）与缺失图片资产（第八轮 #1 #3 #5）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-25.1 | state-machine | stencil 可解码加载 | iframe 内 `typeof pako === "object"`；`loadStencilSet("stencils/electrical/diodes.xml", null, true)` 后 `mxStencilRegistry.stencils` 键数 > 10 | 一手观察:八轮#1;决策:D31 |
| A-25.2 | state-machine | 搜索不报 JSON Parse error | 侧栏搜索输入「图像」后无 `JSON Parse error` 文本且无错误弹窗 | 一手观察:八轮#5;决策:D31 |
| A-25.3 | exact | logo 图片资产可加载 | 编辑 iframe 内 `new Image()` 加载 `img/lib/atlassian/Jira_Logo.svg` 成功且 naturalWidth > 0 | 一手观察:八轮#3;决策:D31 |

## R-26 第八轮：徽标/电路/箭头名称汉化补全（第八轮 #2 #4）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-26.1 | exact | 箭头/电路/徽标名称翻译 | `__biaoyueZhTitle`：Tailed Arrow with Notch=带缺口带尾箭头、Notched Arrow=带缺口箭头、PN Diode=PN 二极管、Schottky Diode=肖特基二极管、Field Effect Diode=场效应二极管、Four Layer Diode=四层二极管、N-channel JFET 1=N沟道结型场效应管 1、Facebook=脸书、Google=谷歌、Amazon=亚马逊、Box=盒子、iOS=苹果系统、JSON=轻量数据、RSS=订阅源 | 一手观察:八轮#2,#4;决策:D32 |


## R-27 第九轮：高级树形标题/PID 词表（第九轮 #1–#3）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-27.1 | exact | 高级树形名称翻译 | `__biaoyueZhTitle`：Sub Topic=子主题、Orgchart=组织结构图、Organization=组织、Division=部门、Sub Section=子区域、Tree Container=树容器、Central Idea=中心想法、Branch=分支 | 一手观察:九轮#1;决策:D33 |
| A-27.2 | exact | 流程工程词表 | `__biaoyueZhTitle`：Centrifugal Pump 1=离心泵 1、Gear Pump=齿轮泵、Heat Exchanger=热交换器 | 一手观察:九轮#3;决策:D33 |
| A-27.3 | state-machine | 不再出现 [object Element] 标题 | 展开高级库后侧栏 aria-label 不含 `[object`，并包含 子主题/组织结构图/子区域 | 一手观察:九轮#2;决策:D33 |

## R-28 第十轮：整词整体翻译 + 分类/添加元素窗口中文（第十轮 #1 #2）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-28.1 | exact | 整词短语与分类名称翻译 | `__biaoyueZhTitle`：Directed / Directed Data Association=有向数据关联、Sankey Link=桑基图连线、Jump-In Arrow=跳入箭头、Jump-In Arrow 1=跳入箭头 1、bzzzzt=调用编排活动、bzzzt=调用编排活动、Reboiler=再沸器、Snake=蛇形、Engineering=工程、Process Engineering=流程工程、Electrical=电路、Software=软件、Networking=网络、Other=其他 | 一手观察:十轮#1;决策:D34 |
| A-28.2 | state-machine | 添加元素窗口分类与条目中文 | 打开「更多图形」窗口：分类标题严格等于 标准/软件/网络/商务/其他；条目含 通用/阿里云/谷歌云平台/旧版艾特莱森/旧版思杰/架构建模 4/价值流图/系统建模语言/威胁建模/流体动力（ISO 1219）；不含 Alibaba Cloud/Google Cloud/legacy/Atlassian ( 等英文残留 | 一手观察:十轮#2;决策:D34 |

## R-29 第十轮：现代 Web Icons / Web Logos 品牌库（第十轮 #3）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-29.1 | state-machine | 现代网页品牌徽标/图标 | 启用 Web Icons 库后侧栏出现 网页图标/网页徽标；展开网页徽标后 `.geItem` 数 ≥ 60，aria-label 含 微信/哔哩哔哩/小红书/OpenAI/Claude/GitHub 且不含 Windows/Skype/Picasa；`resources/brands/wechat.svg` 加载 naturalWidth > 0 | 一手观察:十轮#3;决策:D35 |

## R-30 第十一轮：箭头/标识/运动图形名补全（第十一轮 #1 #2）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-30.1 | exact | 箭头与 Eject 等名称翻译 | `__biaoyueZhTitle`：Triad Arrow=三向箭头、Quad Arrow=四向箭头、Callout Quad Arrow=标注四向箭头、Eject=弹出、Tape Ejecting=纸带弹出、Cloud Rect=云形矩形、Parallelepiped=平行六面体、Summing Function=求和功能 | 一手观察:十一轮#1;决策:D36 |
| A-30.2 | exact | 标识/运动图形名与混合标题翻译 | `__biaoyueZhTitle`：标识 / Sports=标识 / 运动、Sports=运动、Amphiteater=露天剧场、Cross Country Skiing 1=越野滑雪 1、Jet Ski=水上摩托、Picnic Table 1=野餐桌 1、Rock Collection=岩石采集、Snow Shoeing=雪鞋徒步、Whale Viewing=观鲸、Arrow NE=东北箭头、Escalator Down=下行扶梯 | 一手观察:十一轮#1,#2;决策:D36 |
| A-30.3 | state-machine | 标识/箭头类无英文残留 | 加载 signs/* 11 个文件 + arrows/basic/flowchart 后，全部 stencil 名称经 `__biaoyueZhTitle` 翻译，除 TDD/USB 多词缩写外不含 ASCII 英文残留 | 一手观察:十一轮#1,#2;决策:D36 |

## R-31 第十一轮：网页徽标/图标区分与品牌扩充（第十一轮 #3 #4）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-31.1 | state-machine | 徽标与图标视觉区分 | 启用 Web Icons 库并展开网页徽标/网页图标后，两栏各有 ≥150 个条目（171 个）；网页徽标的图片引用 `resources/brands/`（品牌色圆角底），网页图标引用 `resources/brand-icons/`（透明底品牌色图形）；两套 wechat.svg 均可加载 naturalWidth > 0 | 一手观察:十一轮#3;决策:D37 |
| A-31.2 | exact | 中美 AI/网站/工具覆盖与抖音命名 | 两个品牌栏 aria-label 均含 微信/抖音/DeepSeek/Kimi/通义千问/Google Gemini/Perplexity/Cursor/GitHub Copilot/OpenAI/Claude/GitHub/网易云音乐/快手/Vercel/Cloudflare；不含 TikTok/Skype/Picasa | 一手观察:十一轮#3,#4;决策:D37 |

## R-32 第十二轮：热门 AI / 开发工具品牌扩充（第十二轮 #1）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-32.1 | state-machine | 热门 AI/开发工具品牌加入两套图标库 | 展开网页徽标/网页图标后各 ≥200 项（206 项），aria-label 含 OpenCode/Pi/Orca/Omarchy/Claude Code/Cline/Amp/Trae/Warp/Zed/VS Code/Neovim/Ghostty/Obsidian/Raycast/Homebrew/Arch Linux/Hyprland；两套库 opencode/pi/orca/omarchy SVG 全部可加载；Pi 保留官方三色（#F09082）、Orca 使用官方路径（底 #242424） | 一手观察:十二轮#1;决策:D38 |
