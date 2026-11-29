# editor-surface-batch24 — 图片查看 / 大纲 / 字体 / 搜索替换 / 页签 / 视频 22 项优化与新增

**Spec issue**: https://github.com/jianxi-dev/clairis/issues/1835
**日期**: 2026-11-30
**输入源**: 用户 2026-11-30 实测反馈 34 条（22 优化/需求 + 11 缺陷 + 1 空条目）+ 截图 4 张（`视频画面图标.png`、`移动到图标.png`、`字体样式截图.png`、`多文件全屏恢复后视频显示截图.png`）+ spec issue #1835 的 `## 输入对账` 评论（34 行，含「确认：全按默认」）
**上游冻结**: `editor-surface-batch20`（0/29）冻结不删不改；重叠 task `2.1/2.6/2.9/3.4/5.4/6.1` 在本 change 的 design 标 superseded。

## What

用户可见的终态，按六个模块：

1. **图片查看**：独立图片页签打开即进入图片查看态，复用 Markdown 内嵌图片双击的放大层（缩放/平移/旋转/下载/多图切换）；支持连续无级放大并可横向滚动；移除图下「滚轮/双指捏合缩放 · 双击复位」提示文案。
2. **大纲**：拖动时插入指示条与被拖项保持稳定间距（同一参考系）；大纲每项按标题级别使用设置中的标题字体；正文滚动时大纲自动高亮当前视口顶部标题。
3. **字体**：设置新增正文字体选择（编辑/预览正文生效、持久化）；标题与正文字体候选列表每项用该字体自身字形显示名称。
4. **搜索和替换**：浮窗拖到右缘可停靠为右栏面板、拖离恢复；浮窗在前台时 ↑↓ 即可切换结果（无需焦点在输入框）；悬停预览默认关闭、设置可开启、仅结果行左半触发；空查询不显示结果区，有查询可双击标题栏收起为「输入 + 命中分布条」，点分布条刻度或重新输入展开。
5. **页签文件**：右键菜单新增「复制文件」（把文件本身写入系统剪贴板，复用信息窗现有能力，仅 macOS 渲染）；「移动到…」改用截图所示右折箭头；信息窗复制图标默认更淡、悬停高亮、图形更明确。
6. **单视频播放**：画面图标改为截图所示「显示器 + 播放三角」；播放列表头部增加「+ 添加当前视频 / − 移除选中项」；独立视频页签恢复全屏按钮；左半亮度手势增加左上角指示；画面面板在亮度下增加对比度滑条；单击显示/隐藏控制条、右键播放/暂停、双击全屏，移除右键菜单；新增随机播放；悬浮小窗显示当前视频并在当前播放位置续播；悬浮窗与 MD 内嵌视频统一到 `VideoPlayer`（ArtPlayer）的 embedded 能力；画中画支持拖动进度（自绘置顶迷你窗）。

## Why

用户反馈的集中问题均有 spec 条款或实现事实支撑，属「规格内缺陷清偿 + 已批准规格的增量」，不是新方向探索：

- **两套图片查看实现**：`reading:769` 已定义 Markdown 内嵌图片放大层，`imageToolbar.ts:1334` 的 `openImageMaximize` 是共享实现；独立图片页签现为另一套改 `width` 缩放（`PreviewView.tsx:815` 容器 `overflow:auto`、`:826-832` 仅 Ctrl/⌘+滚轮缩放），且图下仍有提示文案 → 收敛为一套。
- **大纲三处脱节**：`editing` E-10 要求指示条随指针实时移动，实现按整项取整 + 项边界锚定（`OutlineMenu.tsx:255-279`），ghost 用 `clientY+14` 连续（`:289`），两者参考系不一致 → 间距随拖动方向漂移；`currentIndex` 的 `useMemo` 依赖不含 viewport（`OutlineMenu.tsx:202`），无滚动订阅 → 高亮不跟随；大纲 text 现 `font: inherit`（`editor.css:4082`），`configuration` 标题字体条款只覆盖编辑/预览标题面 → 规格缺口 + 未接线。
- **正文字体不可配**：`configuration` 明写「标题字体 SHALL NOT 改变正文与代码字体」，且正文栈在 `editor.css:156-159` 内联硬编码、非变量 → 须先改 var 再开配置，命中数据面。
- **字体候选名未用自身字形**：自绘列表已交付，但标签未应用自身 `font-family`（`HeadingFontField.tsx:239-249` 的 `<span>` 无 `font-family`）→ 增量。
- **搜索浮窗四冲突**：S-1 规定浮窗 + 八向缩放 + 位置三档、无 dock；S-5 限定「焦点在浮窗内」；S-3/S-4 强制悬停结果行弹全文预览卡（无开关、整行）；S-3 要求分布条常显但无收起态 → 均需 MODIFIED。
- **页签文件**：菜单 12 项来自数据面且有硬断言（`navigation:111`）；「移动到…」现图标为文件夹 + 右箭头两段（`ui/icons.ts:211-217`），与截图不符；`navigation:113` 已规定 `--app-text-3` 且复制组右对齐，但「更浅」需新增色档（`design§6` 缺口）。
- **视频**：`file-management:147` 仍要求独立页签全屏按钮，与 2026-11-20 旧裁定（独立播放移除全屏/宽度，#1230 据此 gate）冲突 → 以主规格为准 supersede 旧裁定；播放列表现仅 `list_media_in_dir` 只读（`VideoPlayer.tsx:453/1870-1937`）无 state/持久化；`FloatingPreview.tsx:135/151` 用捕获 url prop、只 seek 0.1s 取首帧（`:177-184`）→ 悬浮窗显示旧画面；生产无任何 `embedded=true` 挂载，`MediaPlayerHost` 传 false → 与 F3/F6 一起设计。

## Scope

22 条优化/新需求，id 与对账表一一对应：

| id | 模块 | 需求（行为化） | 对账行 |
|---|---|---|---|
| A1 | 图片查看 | 独立图片页签连续无级放大到超出窗格宽并横向滚动；滚轮/捏合缩放，双击复位保留 | A1 |
| A2 | 图片查看 | 独立图片进入与 md 双击相同的放大层（缩放/平移/旋转/下载/多图），移除提示文案 | A2 |
| B2 | 大纲 | 大纲每项按级别用设置中的 H1–H6 字体渲染 | B2 |
| C1 | 字体 | 设置新增正文字体（原始族名），作用于编辑/预览正文，持久化重启生效 | C1 |
| C2 | 字体 | 候选列表每项用该字体自身字形渲染名称，标题与正文选择器都适用 | C2 |
| D1 | 搜索替换 | 浮窗拖到窗格右缘阈值内吸附为右栏面板，拖离恢复浮窗 | D1 |
| D2 | 搜索替换 | 浮窗可见且前台时，焦点在编辑器也能 ↑↓ 切换结果 | D2 |
| D3 | 搜索替换 | 新增悬停预览开关默认关；开启后仅结果行左半触发 | D3 |
| D4 | 搜索替换 | 空查询隐藏结果区；有查询可双击标题栏收起为「输入+分布条」；点刻度或重新输入展开 | D4 |
| E1 | 页签文件 | 右键菜单新增「复制文件」：把当前文件写入系统剪贴板（复用 copy_file_to_clipboard），仅 macOS 渲染 | E1 |
| E3 | 页签文件 | 「移动到…」改用截图所示纯右折箭头 | E3 |
| E4 | 页签文件 | 复制图标默认更淡、hover 变亮、换更清晰图标；标题与路径保持左对齐 | E4 |
| F1 | 视频 | 控制条「画面」按钮改用截图「显示器+播放三角」图标 | F1 |
| F2 | 视频 | 播放列表头部右侧加「+ 添加当前视频」「− 移除选中项」，列表可增删并持久化 | F2 |
| F3 | 视频 | 独立视频页签控制条恢复全屏按钮（移除 #1230 embedded gate） | F3 |
| F4 | 视频 | 左半调亮度时左上角显示与音量同款亮度指示，短暂淡出 | F4 |
| F5 | 视频 | 画面调整面板亮度下滑块下新增对比度滑块，作用 `filter: contrast(...)` | F5 |
| F6 | 视频 | 单击显隐控制条、右键播放/暂停、双击全屏、无右键菜单（独立与嵌入同一模型） | F6 |
| F7 | 视频 | 播放列表新增随机模式，播完随机下一首 | F7 |
| F9 | 视频 | 悬浮窗与 MD 内嵌视频改挂 `VideoPlayer` embedded，统一菜单/全屏/播放列表/字幕/续播 | F9 |
| F11 | 视频 | 画中画改为自绘置顶迷你窗，可拖进度/播放暂停，替换原生 PiP | F11 |
| F13 | 视频 | 两处统一到 `VideoPlayer`(ArtPlayer) 一套含 embedded 分支 | F13 |

## Non-goals

- **11 条缺陷**走缺陷线（单独建 `[bug]` 票）：B1、B3、B4、D6、D7、D8、E2、F8、F10、F12、F14；其中 B4+D8、F8+F9 按同根因合并票。本 change 不修缺陷。
- **D5**（用户原文仅「5.」无内容）暂缓，见 L-1 第 2 条 `open-question: input-empty`。
- **多画中画并存**：仍保持单文档单例。
- **AirPlay / airplayer 集成**：仓库无此能力；`airplayer` 判读为 ArtPlayer。
- **代码字体选择**：本轮只做正文字体。
- **非 macOS 的系统字体枚举**：仍降级手输。
- **`editor-surface-batch20` 的其余未重叠条目**。
- **页签宽度 E2 的规格改动**：需真机复现后再定，先走缺陷线。

## 需求输入包（L-1 五条契约）

> 本节是 batch24 的需求输入门（L-1）记录，回答「需求从哪来、模糊处怎么定、一手证据是什么、冲突在哪、怎么验收」。它不改变上文四要素，只把下游拆票所需的输入显式化。

### 1. 来源可追溯

| 来源 | 类型 | 支撑的决策 |
|---|---|---|
| spec issue #1835（https://github.com/jianxi-dev/clairis/issues/1835） | 父规格票 | 22 条优化/新需求收口、11 缺陷分线、D5 暂缓 |
| #1835 `## 输入对账` 评论（34 行） | 逐条对账 + 用户确认 | 每条的理解/歧义/冲突/处置；「确认：全按默认」 |
| 截图 `视频画面图标.png` | 一手截图 | F1 画面按钮新图标（显示器 + 播放三角） |
| 截图 `移动到图标.png` | 一手截图 | E3 「移动到…」纯右折箭头 |
| 截图 `字体样式截图.png` | 一手截图 | C2 字体候选名以自身字形呈现 |
| 截图 `多文件全屏恢复后视频显示截图.png` | 一手截图 | F12 缺陷现象（本 change 不做，仅溯源） |
| `openspec/specs/search-replace-float/spec.md` S-1/S-3/S-4/S-5 | canonical spec | D1/D2/D3/D4 的 MODIFY 对象 |
| `openspec/specs/editing/spec.md` E-10 | canonical spec | B2 补条款、B1/B3 缺陷溯源 |
| `openspec/specs/configuration/spec.md`「标题字体逐级配置」 | canonical spec | C1 禁止条款修订、C2 自绘列表既有实现 |
| `openspec/specs/file-management/spec.md` C-6 / C-16 | canonical spec | F3 恢复全屏、E1 菜单项、E3 移动图标 |
| `openspec/specs/navigation/spec.md`「页签条与格头」 | canonical spec | E1 菜单元数、E4 复制图标色档 |
| `openspec/specs/reading/spec.md`「预览态图片双击查看」 | canonical spec | A2 放大层复用对象 |
| `docs/design/system/spec.md` §2/§4/§6/§7.4/§7.5 | 设计系统 | 图标/字阶/语义色/信息窗/页签宽度锚点 |

### 2. 空白显式化（open-question）

| 编号 | 模糊点 | 归属 | 已记录 DEFAULT | 下游可否被阻塞 |
|---|---|---|---|---|
| `open-question: input-empty` | D5 用户原文仅「5.」无内容，无行为可对账 | D5 | 暂缓；补一句即可并入相邻项 | **仅阻断 D5 自身**，不阻断其他 21 条 |

除 D5 外无其他空白：22 条均已有行为化复述与默认候选，且用户已「全按默认」确认。

### 3. 一手证据

- **A1**：`src/components/Content/PreviewView.tsx:815` 容器 `overflow: auto`（可超宽）；`:826-832` 仅 `ctrlKey || metaKey` + 滚轮缩放，步进 ×1.1/×0.9；`:833` 双击 `setZoom(1)` 复位。
- **A2**：`src/editors/decorations/imageToolbar.ts:1334` `openImageMaximize(src, alt, crop, from, options)` 为共享放大层入口；`reading/spec.md:769` 已定义 md 放大层。
- **B2**：`src/styles/editor.css:4082` 大纲项 `font: inherit`；`configuration/spec.md`「标题字体逐级配置」只写「作用于编辑态与预览态的标题面」。
- **C1**：`src/styles/editor.css:156-159` 正文 `font-family` 内联硬编码（非变量）；`configuration/spec.md` 明写「SHALL NOT 改变正文与代码字体」。
- **C2**：`src/components/HeadingFontField.tsx:239-249` 候选 `<span className="truncate">{font.localized}</span>` 未设 `font-family`。
- **D1/D2**：`search-replace-float/spec.md` S-1（浮窗 + 八向缩放 + 位置三档，无 dock）、S-5（局部键限定「焦点在浮窗内」）。
- **D3/D4**：同 spec S-3（分布条常显、无收起态）、S-4（悬停结果行弹全文预览卡，无开关、整行）。
- **E1**：`navigation/spec.md:111` 页签右键菜单「恰含 12 项」；`file-management/spec.md` C-16 现只有「复制路径」「移动到…」；Rust 已有 `copy_file_to_clipboard`（信息窗「复制文件」在用），E1 复用它、无需新增落盘命令。
- **E3**：`src/ui/icons.ts:211-217` `moveTo` 为文件夹 + 向右箭头两段。
- **E4**：`navigation/spec.md:113` 已规定 `--app-text-3` 且复制组右对齐；`design/system/spec.md` §6 语义色板无更淡档。
- **F1**：`src/ui/icons.ts` + `icons.default.json` 双源；截图 `视频画面图标.png`。
- **F2/F7**：`src/components/Content/VideoPlayer.tsx:65-78` `LoopMode = none/single/playlist`，`:453/1870-1937` 列表仅 `list_media_in_dir` 只读。
- **F3**：`file-management/spec.md:147` 要求全屏按钮；`VideoPlayer.tsx:61-63` `embedded` 注释「仅此上下文提供满页面宽度/全屏」。
- **F6**：`VideoPlayer.tsx:1139-1142` ArtPlayer `dblclick` 触发 `fullscreenWeb`，单击先触发 toggle 播放暂停。
- **F9/F13**：`src/components/Content/MediaPlayerHost.tsx:125-128` 注释「独立媒体页签 embedded=false；未来 MD 内嵌挂载传 true」；生产无 `embedded=true` 挂载。
- **F8（缺陷，溯源）**：`src/components/Preview/FloatingPreview.tsx:135/151` 用捕获 url prop，`:177-184` 只 seek 0.1s 取首帧。
- **B4/D8（缺陷，溯源）**：`src/components/Content/ContentArea.tsx:1044` CM focus 只 `setActivePanel(panelId)`；`src/App.tsx:682` 用 `store.focusedPaneId`。

### 4. 冲突显式

| 冲突 | 裁定 |
|---|---|
| **S-1（dock vs floating）**：S-1 规定浮窗 + 八向缩放 + 位置三档、无 dock | D1 新增右栏停靠态，浮窗仍为默认；MODIFY S-1，右栏容器需确认 |
| **S-3/S-4（hover preview）**：强制悬停结果行弹全文预览卡，无开关、整行触发 | D3 改为「默认关 + 设置开 + 左半触发」；MODIFIED S-3/S-4，命中数据面 |
| **S-5（scope）**：局部键限定「焦点在浮窗内」 | D2 放宽到「浮窗在前台」；MODIFY S-5，浮窗打开时 ↑↓ 优先于编辑器 |
| **configuration（正文 vs 标题）**：标题字体条款明写「SHALL NOT 改变正文与代码字体」 | C1 新增 `body_font`，修订该禁止条款；正文栈先改 var，命中数据面 |
| **F3 vs 2026-11-20 旧裁定**：旧裁定「独立播放移除全屏/宽度，仅 MD 嵌入」，#1230 据此 gate | F3 恢复独立页签全屏，supersede 旧裁定；同步修订 batch20 C-6 delta 与相关单测/e2e |
| **batch20 重叠**：task `2.1/2.6/2.9/3.4/5.4/6.1` 与本批重叠 | batch20 冻结不删不改；重叠 task 在 batch24 的 design 标 superseded |
| **E4 阅读方向**：「标题及路径右对齐」与现行左对齐冲突 | E4 只做「默认更淡 + hover 高亮 + 换图标」；标题与路径保持左对齐 |
| **F11 工作量**：自绘置顶迷你窗属较大新能力 | 先给方案/工作量探针；若超范围则拆独立 change，本 change 先交付原生 PiP 说明与降级提示 |

### 5. 验收锚点

每条 scope 行 ≥1 锚点。`source` 取 `issue#1835` / `screenshot:<filename>` / `spec:<domain>:<clause>` / `decision:<text>`；`type` ∈ {exact, state-machine, perceptual}。

| id | requirement | assert | source | type |
|---|---|---|---|---|
| A1 | 独立图片连续无级放大并横向滚动 | 滚轮/捏合后缩放倍率连续变化（步进 <10%，区间 0.2–20×），图片宽度可超容器宽且容器 `overflow-x` 为 `auto` | issue#1835 | state-machine |
| A2 | 独立图片复用 md 放大层 | 打开独立图片页签即出现放大层容器（`data-testid="image-maximize"` 或等价），图下提示文案节点不存在 | spec:reading:预览态图片双击查看 | exact |
| B2 | 大纲项按级别用标题字体 | 大纲项计算 `font-family` 等于该级别 `--heading-h{n}-font` 的值 | spec:editing:E-10 | exact |
| C1 | 新增正文字体配置 | 设置写入 `body_font` 后重启，正文计算 `font-family` 等于该原始族名；未配置时等于 `--type-font-sans` | spec:configuration:标题字体逐级配置 | state-machine |
| C2 | 候选名以自身字形呈现 | 候选 `<span>` 计算 `font-family` 等于该字体原始族名（非 `inherit`） | screenshot:字体样式截图.png | exact |
| D1 | 浮窗停靠右栏 | 拖到右缘 24px 内后浮窗计算 `position` 为右栏面板态；拖离后回到浮窗态 | spec:search-replace-float:S-1 | state-machine |
| D2 | 前台 ↑↓ 切换结果 | 浮窗打开且焦点在编辑器时，`keydown ↑/↓` 使 `activeIndex` 变化；浮窗关闭后编辑器 ↑↓ 行为不变 | spec:search-replace-float:S-5 | state-machine |
| D3 | 悬停预览默认关、左半触发 | `search_hover_preview` 默认 `false`；开启后指针在结果行左半（x < 行宽 50%）才唤出预览卡，右半不唤出 | spec:search-replace-float:S-3 | state-machine |
| D4 | 空查询隐藏 + 标题栏收起 | 空查询时结果区节点不存在；双击标题栏后收起为「输入 + 分布条」，点刻度或重新输入后结果区恢复 | spec:search-replace-float:S-3 | state-machine |
| E1 | 右键菜单「复制文件」 | 菜单项数 12 → 13，含「复制文件」；点击后系统剪贴板含该文件引用（macOS 可在访达粘贴），不生成新文件 | spec:navigation:页签条与格头 | state-machine |
| E3 | 「移动到…」右折箭头 | 菜单项图标计算 `d` 路径与截图所示纯右折箭头一致（非文件夹 + 箭头两段） | screenshot:移动到图标.png | exact |
| E4 | 复制图标默认淡、hover 亮 | 复制图标默认计算色等于新增弱化色档（比 `--app-text-3` 更淡），hover 等于 `--app-text`；标题与路径计算 `text-align` 为 `left` | spec:navigation:页签条与格头 | exact |
| F1 | 画面按钮图标 | 「画面」按钮 `innerHTML` 图标与截图「显示器 + 播放三角」一致 | screenshot:视频画面图标.png | exact |
| F2 | 播放列表增删 | 头部出现「+」「−」按钮；`+` 把当前视频入列、`−` 移除选中项，列表状态持久化到派生 state（非 config） | issue#1835 | state-machine |
| F3 | 独立页签恢复全屏 | 独立视频页签控制条存在全屏按钮，点击后进入全屏态；`embedded` gate 不再拦截独立页签 | spec:file-management:C-6 | state-machine |
| F4 | 亮度指示 | 左半调亮度时左上角出现亮度指示浮层，约 1.5–2s 后淡出；图标与音量指示不同 | issue#1835 | perceptual |
| F5 | 对比度滑条 | 画面面板亮度下存在对比度滑块，范围 60%–160%、默认 100%，作用 `filter: contrast(...)` | issue#1835 | exact |
| F6 | 点击模型 | 单击切换控制条显隐、右键切换播放/暂停、双击进入全屏且不触发暂停；无右键菜单节点 | issue#1835 | state-machine |
| F7 | 随机播放 | 循环控件出现随机态；开启后下一首为随机选择，一轮内不重复 | issue#1835 | state-machine |
| F9 | 悬浮窗/MD 内嵌统一 embedded | 悬浮窗与 MD 内嵌均挂 `VideoPlayer` 且 `embedded=true`，具备菜单/全屏/播放列表/字幕/续播 | issue#1835 | state-machine |
| F11 | PiP 可拖进度 | 画中画为自绘置顶迷你窗，窗内进度条可拖动并 seek；原生 PiP 调用不再触发 | issue#1835 | state-machine |
| F13 | 统一播放器能力 | 两处均使用 `VideoPlayer`(ArtPlayer) 一套实现，无第二套播放器引擎 | issue#1835 | exact |

## 范围映射（22 条）

| id | 模块 | 需求（简） | 验收锚点 |
|---|---|---|---|
| A1 | 图片查看 | 无级放大 + 横向滚动 | A1 |
| A2 | 图片查看 | 复用 md 放大层 + 删提示 | A2 |
| B2 | 大纲 | 大纲项用标题字体 | B2 |
| C1 | 字体 | 正文字体配置 | C1 |
| C2 | 字体 | 候选名自身字形 | C2 |
| D1 | 搜索替换 | 右栏停靠 | D1 |
| D2 | 搜索替换 | 前台 ↑↓ 切换 | D2 |
| D3 | 搜索替换 | 悬停预览开关 + 左半 | D3 |
| D4 | 搜索替换 | 空查询隐藏 + 收起态 | D4 |
| E1 | 页签文件 | 复制文件到剪贴板 | E1 |
| E3 | 页签文件 | 移动到图标 | E3 |
| E4 | 页签文件 | 复制图标弱化 + 换图形 | E4 |
| F1 | 视频 | 画面图标 | F1 |
| F2 | 视频 | 播放列表增删 | F2 |
| F3 | 视频 | 独立页签全屏 | F3 |
| F4 | 视频 | 亮度指示 | F4 |
| F5 | 视频 | 对比度滑条 | F5 |
| F6 | 视频 | 点击模型 | F6 |
| F7 | 视频 | 随机播放 | F7 |
| F9 | 视频 | embedded 统一 | F9 |
| F11 | 视频 | PiP 拖进度 | F11 |
| F13 | 视频 | 统一播放器 | F13 |

## 验收锚点

见上方「需求输入包（L-1 五条契约）§5 验收锚点」表，共 22 条 scope 行、22 个锚点（每行 1 个）。锚点 `assert` 均含具体期望值/token，无 `TBD`；`source` 取 `issue#1835` / `screenshot:<filename>` / `spec:<domain>:<clause>` / `decision:<text>`；`type` ∈ {exact, state-machine, perceptual}。

**open-question**：`open-question: input-empty`（D5，仅阻断自身）。

**风险与真机确认**：A1、E2、F10、F14 需真机复现，交付说明必须标注「需真机确认」；F11 自绘 PiP 工作量最大，优先做可行性探针。
