## ADDED Requirements

### Requirement: pptx 全屏演示隐藏底部工具条

pptx 全屏演示（`PresentationOverlay`）SHALL NOT 渲染底部悬浮工具条（上一页 / 页码 / 下一页 / 退出按钮）；演示态 SHALL 只呈现幻灯片。翻页 SHALL 由键盘（`→` / `←` / `PageUp` / `PageDown` / `空格` / `Enter`）与点击舞台驱动，`Esc` SHALL 退出演示并回到原页签与滚动位置。本要求只作用于 pptx 全屏演示，SHALL NOT 改变 Markdown 演示模式的既有条款（含右下角页码指示与不循环语义）。

#### Scenario: 演示态无底部工具条

- **WHEN** 用户进入 pptx 全屏演示
- **THEN** `.pptx-presentation-controls` 节点数 SHALL 为 0，`[data-testid="pptx-presentation"]` SHALL 可见且只呈现幻灯片

#### Scenario: 键盘与点击翻页、Esc 退出

- **WHEN** 用户在演示态按 `→` / `←` / `PageUp` / `PageDown` / `空格` / `Enter` 或点击舞台
- **THEN** 幻灯片 SHALL 相应翻页；按 `Esc` SHALL 退出演示并回到原页签与滚动位置

### Requirement: pptx 全屏演示翻页循环

pptx 全屏演示的翻页 SHALL 首尾循环：末页再「下一页」SHALL 回到第 1 页，第 1 页再「上一页」SHALL 跳到末页。键盘、点击舞台与翻页控件 SHALL 行为一致；`Home` / `End` SHALL 仍直达首 / 末页；SHALL NOT 在首尾夹取或禁用。本要求只作用于 pptx 全屏演示。

#### Scenario: 末页与首页循环

- **WHEN** 3 页演示停在第 3 页，用户按 `→`；或停在第 1 页，用户按 `←`
- **THEN** 演示 SHALL 分别回到第 1 页与第 3 页，SHALL NOT 停住

#### Scenario: 点击舞台与 Home/End

- **WHEN** 用户在末页点击舞台，或按 `Home` / `End`
- **THEN** 点击舞台 SHALL 回到第 1 页；`Home` / `End` SHALL 分别直达第 1 页与第 3 页

### Requirement: pptx 全屏演示入场动画

pptx SHALL 解析每页 `<p:timing>` 的入场动画为有序步骤（目标 shape id、效果类型、触发方式 onClick / withPrevious / afterPrevious、delay），随受控幻灯片节点下发。演示进入含动画的页时，尚未播放动画的对象 SHALL 先隐藏，按点击或自动延时逐步出现（出现 / 淡入 / 飞入 / 擦除 / 缩放等常见入场动画）；当前页动画未播完时「下一页」SHALL 先推进动画步骤，动画播完再翻页；无动画页 SHALL 立即翻页。动画 SHALL 只用受控属性 / 样式（CSS transition / opacity / transform），SHALL NOT 执行脚本 / 外链。强调 / 退出 / 路径动画 / 切换效果不在本要求范围。

#### Scenario: 入场动画逐步出现

- **WHEN** 演示进入含 2 个入场动画的页
- **THEN** 动画对象初始 SHALL 不可见；第 1 次点击 / `→` 出现第 1 组，第 2 次出现第 2 组，第 3 次 SHALL 翻到下一页

#### Scenario: 自动播放与无动画页

- **WHEN** 页含带 delay 的自动播放动画，或页无动画
- **THEN** 自动播放步骤 SHALL 无需点击也会出现；无动画页按 `→` SHALL 直接翻页

### Requirement: HTML 预览骨架无脉冲动画

HTML 预览（`HtmlPreview`）加载期间 SHALL 保留骨架占位（主规格 A-17），但骨架 SHALL NOT 带脉冲淡入淡出动画（`animate-pulse`）；骨架 SHALL 为静态占位且 opacity 稳定，iframe `load` 后 SHALL 移除骨架并直接显示页面，SHALL NOT 添加淡入淡出过渡。

#### Scenario: 骨架静态无脉冲

- **WHEN** HTML 预览 iframe 尚未触发 `load`
- **THEN** `[data-testid="html-preview-skeleton"]` SHALL 可见，计算 `animation-name` SHALL 为 `none`（改前为 `pulse`），opacity SHALL 稳定为 1

#### Scenario: load 后骨架移除

- **WHEN** iframe 触发 `load`
- **THEN** 骨架节点数 SHALL 为 0，iframe SHALL 直接可见

### Requirement: 只读查看器打开无整页文字加载态

PPTX / DOCX 只读查看器打开时 SHALL NOT 出现整页「正在读取…」文字加载态；查看器容器 SHALL 保持挂载，首屏 SHALL 直接呈现内容（解析 / 渲染并行或缓存、先出首屏再补全），加载期 SHALL NOT 出现整页文字占位闪烁。二次打开同一文件 SHALL 命中会话级缓存（不再等待 IPC 或立即显示）。本要求不改变只读 / 零执行边界。

#### Scenario: pptx 加载期无整页文字

- **WHEN** mock 延迟 `read_pptx_document` 期间
- **THEN** 页面文本 SHALL NOT 含「正在读取 PPT 演示」，查看器容器 SHALL 已挂载；就绪后幻灯片 SHALL 可见

#### Scenario: docx 加载期无整页文字与缓存命中

- **WHEN** mock 延迟 docx 读取期间，或二次打开同一 docx
- **THEN** 页面文本 SHALL NOT 含「正在读取 Word 文档」；二次打开 SHALL 命中缓存立即显示

### Requirement: 图片查看器加载无空白

图片查看器加载期间 SHALL NOT 出现整页空白：SHALL 保留上一帧（同查看器切换图片时）或显示占位（上一张 / 缩略图 / 低清），解码完成 SHALL 直接替换，SHALL NOT 添加淡入淡出（opacity 稳定 1，无 transition）。加载失败 SHALL 走既有错误 / 回退路径。

#### Scenario: 加载期非空白

- **WHEN** mock 延迟图片加载期间
- **THEN** `[data-testid="image-preview"]` 内 SHALL 仍有可见上一帧或占位（非空白）

#### Scenario: 就绪后无淡入

- **WHEN** 图片解码完成
- **THEN** `[data-testid="image-preview-img"]` SHALL 可见，计算 `opacity` SHALL 为 1 且 `transition` SHALL 无淡入

### Requirement: excalidraw 只读画布缩放不裁切

excalidraw 只读画布缩放 / 平移后 SHALL 按放大尺寸撑开布局，外层页面 SHALL 可滚动看到全部内容（含底部）；SHALL NOT 被容器 `overflow: hidden` 或 `max-height` 截断。缩放通道（0.5–3 倍、⌘+/−/0、捏合 / ⌘滚轮、工具条）与拖拽平移 SHALL 保留，reset SHALL 重置缩放与平移。

#### Scenario: 缩放后底部可达

- **WHEN** 用户把 excalidraw 画布缩放到 1.33 / 1.5
- **THEN** 滚动容器 `scrollHeight` SHALL 覆盖缩放后内容高度；滚动到底后底部元素 boundingRect 底边 SHALL 在可视区内，SHALL NOT 被 `overflow: hidden` 裁切

#### Scenario: 拖拽平移与 reset

- **WHEN** 用户拖动画布或点击 reset
- **THEN** 拖拽 SHALL 改变平移（`data-dragging` true→false、transform 变化）；reset SHALL 回到 100% 且平移归零
