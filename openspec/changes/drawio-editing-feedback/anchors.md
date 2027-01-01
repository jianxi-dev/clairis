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
