# 验收锚点 — viewer-feedback-1221

> 无原型 change；锚点来源全部为用户一手观察（spec issue #2925 输入对账 #N）与显式设计决策（design.md D-N）。断言含具体期望值与来源。

## R-1 pptx 全屏演示隐藏底部工具条（对账 #4）

演示态不再渲染底部悬浮工具条，只呈现幻灯片；键盘与点击驱动翻页，Esc 退出。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 演示态无底部工具条 | 进入演示后 `.pptx-presentation-controls` 节点数 = 0；`[data-testid="pptx-presentation"]` 可见且只呈现幻灯片 | 一手观察:对账#4;决策:D1 |
| A-1.2 | state-machine | 键盘 / 点击翻页且 Esc 退出 | 按 `→` 到下一页、按 `←` 到上一页、点击舞台前进；按 `Esc` 退出演示回到原页签与滚动位置 | 一手观察:对账#4;决策:D1 |

## R-2 pptx 全屏演示翻页循环（对账 #5）

末页再「下一页」回到第 1 页，第 1 页再「上一页」跳到末页；键盘、点击舞台与控件一致。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 首尾循环 | 3 页演示在 `3 / 3` 按 `→` 回到第 1 页；`1 / 3` 按 `←` 到第 3 页；SHALL NOT 停住 | 一手观察:对账#5;决策:D2 |
| A-2.2 | state-machine | 点击舞台循环且 Home/End 直达 | 点击舞台在末页回到第 1 页；`Home` / `End` 分别直达第 1 页与第 3 页 | 一手观察:对账#5;决策:D2 |

## R-3 pptx 全屏演示入场动画（对账 #6）

演示解析并播放 `<p:timing>` 入场动画，按点击或自动延时逐步出现；动画未播完时「下一页」先推进步骤。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 入场动画逐步出现 | 含 2 个入场动画的页：初始动画对象不可见 → 第 1 次点击 / `→` 出现第 1 组 → 第 2 次出现第 2 组 → 第 3 次翻到下一页 | 一手观察:对账#6;决策:D3 |
| A-3.2 | exact | 自动播放与无动画页 | 带 delay 的动画进入页后自动播放（无需点击）；无动画页按 `→` 直接翻页 | 一手观察:对账#6;决策:D3 |

## R-4 HTML 预览骨架无脉冲动画（对账 #7）

加载期间保留静态骨架占位，去掉脉冲淡入淡出；load 后骨架移除直接显示页面。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 骨架静态无脉冲 | `[data-testid="html-preview-skeleton"]` 计算 `animation-name` = `none`（改前 `pulse`）、opacity = 1 稳定 | 一手观察:对账#7;决策:D4 |
| A-4.2 | state-machine | load 后骨架移除 | iframe `load` 后骨架节点数 = 0，iframe 可见且无淡入淡出过渡 | 一手观察:对账#7;决策:D4 |

## R-5 只读查看器打开无整页文字加载态（对账 #8a）

PPTX / DOCX 打开不出现整页「正在读取…」；容器常驻，首屏直接呈现；二次打开命中缓存。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | pptx 加载期无整页文字 | mock 延迟 `read_pptx_document` 期间页面文本不含「正在读取 PPT 演示」（该字符串出现次数 = 0）且 `[data-testid="pptx-viewer"]` 容器已挂载；就绪后 `[data-testid="pptx-slide"]` 节点数 ≥ 1 | 一手观察:对账#8a;决策:D5 |
| A-5.2 | exact | docx 无整页文字且缓存命中 | docx 加载期页面文本不含「正在读取 Word 文档」（该字符串出现次数 = 0）；二次打开同一文件命中缓存立即显示（`[data-testid="docx-viewer-content"]` 可见） | 一手观察:对账#8a;决策:D5 |

## R-6 图片查看器加载无空白（对账 #8b）

图片加载期间不出现整页空白，保留上一帧或占位；解码完成直接替换，无淡入淡出。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 加载期非空白 | 延迟加载期间 `[data-testid="image-preview"]` 内有可见上一帧 / 占位（非空白） | 一手观察:对账#8b;决策:D6 |
| A-6.2 | exact | 就绪后无淡入 | 就绪后 `[data-testid="image-preview-img"]` 可见、计算 `opacity` = 1 且 `transition` 无淡入 | 一手观察:对账#8b;决策:D6 |

## R-7 excalidraw 只读画布缩放不裁切（对账 #9）

缩放 / 平移后画布按放大尺寸撑开布局，页面可滚动看到全部内容；拖拽平移与 reset 保留。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | 缩放后底部可达 | 缩放到 1.33 后滚动容器 `scrollHeight` 覆盖缩放后高度；滚动到底后底部元素 boundingRect 底边在可视区内，不被 `overflow: hidden` 裁切 | 一手观察:对账#9;决策:D7 |
| A-7.2 | state-machine | 拖拽平移与 reset | 拖拽改变平移（`data-dragging` true→false、transform 变化）；reset 回到 100% 且平移归零 | 一手观察:对账#9;决策:D7 |
