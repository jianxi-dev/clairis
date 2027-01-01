# file-management — 文件管理基础当前规格

## Purpose

file-management 域定义标月桌面端的文件管理基础能力：按格式分流打开文件、拖拽打开、自动保存、新建文档，以及统一文件面板中的"全部文件"视图。本规格是 file-management 域可验收功能行为的唯一真相源；条目编号（C-1 至 C-5）与 `docs/MVP-需求跟踪表.md` 模块 C 一一对应。保存写入的原子性与写入保护规格见 editing 域 E-3。

## 设计来源与参考

- 需求基线：`docs/CORE-REQUIREMENTS-clairis.md` §二 阶段矩阵（Phase M：打开文件、拖拽打开、新建文档、自动保存 2s debounce；Phase R：全部文件视图）、§三 快捷键体系（Cmd+O / Cmd+N）；`docs/MVP-需求跟踪表.md` 模块 C（C-1 至 C-5 均标 ✅）
- C-5 批准设计（全部文件视图）：`docs/design/approved/navigation/spec.md` §3.2（经由统一文件面板呈现，面板整体规格见 navigation 域 B-3）
## Requirements
### Requirement: C-1 打开文件

⌘O / 点击打开文件 SHALL 弹出系统文件选择器，过滤器 SHALL 至少包含：文档（含 `md`、`html`、`txt`、`sh`、`bash`、`zsh`、`py`、`json`、`css` 等文本/脚本）、图片（含 `png`、`jpg`、`heif`、`heic`、`svg`、`webp`、`avif`）、视频、音频（含 `mp3`、`wav`、`m4a`、`flac`、`ogg`、`aac`）、PDF。选中的脚本 SHALL 以源码打开；HEIF/HEIC SHALL 进入图片预览；音频 SHALL 进入音频播放器。

#### Scenario: 打开脚本文件

- **WHEN** 用户通过 ⌘O 选择一个 `.sh` 文件
- **THEN** SHALL 以源码模式打开该文件，内容可见可编辑

#### Scenario: 打开 HEIF 图片

- **WHEN** 用户通过 ⌘O 选择一个 `.heif` 文件
- **THEN** SHALL 进入图片预览，不得按文本读取

#### Scenario: 打开音频

- **WHEN** 用户通过 ⌘O 选择一个 `.mp3` 文件
- **THEN** SHALL 进入音频预览播放器

### Requirement: C-2 拖拽打开

应用 SHALL 支持将文件拖入窗口、松开即打开，支持的格式范围 SHALL 与 C-1 完全一致（文本类进源码模式、媒体类进预览模式）。**一次拖入多个文件时 SHALL 全部打开**：SHALL 读取本次 drop 的全部路径并校验，**全部通过才整体打开**（任一不支持则整体不打开、不产生半开状态）。打开后 SHALL 调用既有分栏 / 自动布局能力把新文件排布为多栏，并播放**一次性**布局动效；动效结束后相关节点 SHALL 移除，不残留、不重复播放。SHALL NOT 新增持久化「布局方案」配置项。

#### Scenario: 拖入窗口即打开

- **WHEN** 用户将一个支持格式的文件从 Finder 拖入标月窗口并松开
- **THEN** 该文件 SHALL 直接打开（无需额外确认），打开模式按 C-1 的格式分流规则确定

#### Scenario: 多文件全部打开

- **WHEN** 用户一次拖入 3 个支持格式的文件
- **THEN** 3 个文件 SHALL 全部成为页签/栏目，布局 SHALL 按既有自动布局规则排成多栏

#### Scenario: 全部校验通过才打开

- **WHEN** 本次 drop 含一个不支持格式的文件
- **THEN** SHALL NOT 打开其中任何文件，页面 SHALL 保持 drop 前状态

#### Scenario: 一次性布局动效

- **WHEN** 多文件拖入完成自动布局
- **THEN** 布局动效类 SHALL 出现且仅出现一次，动效结束后该节点数 SHALL 为 0

### Requirement: C-3 自动保存

编辑停止后 SHALL 经过 2 秒防抖（debounce）自动写入磁盘，无需用户手动触发。

#### Scenario: 停止编辑自动写入

- **WHEN** 用户在文档中输入后停止编辑并保持 2 秒
- **THEN** 应用 SHALL 自动将内容写入磁盘

#### Scenario: 持续编辑不重复写入

- **WHEN** 用户以小于 2 秒的间隔连续输入
- **THEN** 自动保存 SHALL 被防抖延后到停止输入 2 秒后执行

### Requirement: C-4 新建文档

`Cmd+N` SHALL 建立一个新建编辑页，初始内容 SHALL 为最小 frontmatter（`title`/`created`/`updated`），SHALL NOT 插入正文问候语或默认正文模板；若 `new-doc` 数据面显式配置了模板，初始内容 SHALL 为模板内容。默认标题 SHALL 由 `new-doc` 面的文件名模式决定，未配置时为「未命名」。新建文档 SHALL 默认为 Markdown 类型（`.md`），页签 SHALL 显示 Markdown 类型图标（SHALL NOT 显示文本图标）。新建 SHALL 使用户进入工作区栏目页（SHALL NOT 停留在首页/门户场景）。首次保存时 SHALL 由用户选择路径与文件名；若配置中存在默认保存路径，保存对话框的初始目录 SHALL 为该路径，文件名 SHALL 预填页签标题。设置页 SHALL 提供默认保存路径的读取、选择与清除入口，该值 SHALL 持久化并在重启后保持。内置示例文件经由独立释放机制提供（见 application-shell 域 B-4），不进入新建文档流程。

#### Scenario: 新建图表文件命令入口

- **WHEN** 用户在命令面板或窗格菜单点「新建 Excalidraw 白板」/「新建 Drawio 图」
- **THEN** SHALL 开一个无标题页签（`fileKind` 分别为 excalidraw / drawio，初始内容为种子最小内容——excalidraw 为最小场景 JSON、drawio 为最小 mxfile XML）并直接进编辑态可编辑；首次保存 SHALL 走另存为落盘对应扩展名（`.excalidraw` / `.drawio`）；该命令 SHALL NOT 绑定全局快捷键，既有 `Cmd+N` 新建 Markdown 行为 SHALL 保持不变

#### Scenario: 新建为最小 frontmatter

- **WHEN** 用户按 `Cmd+N` 且未配置模板
- **THEN** 应用 SHALL 打开一个初始内容只含 title/created/updated 三项 frontmatter 的新建编辑页，SHALL NOT 含正文文案

#### Scenario: 新建为纯空白页

- **WHEN** 用户按 `Cmd+N` 且未配置模板
- **THEN** 应用 SHALL 打开一个只含 title/created/updated 三项 frontmatter 的新建编辑页，SHALL NOT 插入正文问候语或模板内容（原「纯空白页」行为已由最小 frontmatter 取代）

#### Scenario: 配置模板后套用

- **WHEN** `new-doc` 面配置了模板后再按 `Cmd+N`
- **THEN** 新文档初始内容 SHALL 为该模板内容

#### Scenario: 默认 Markdown 与图标

- **WHEN** 用户新建一个 Markdown 文件
- **THEN** 页签 SHALL 显示 Markdown 类型图标，该页签 SHALL 为 Markdown 类型

#### Scenario: 新建后进入栏目页

- **WHEN** 用户在首页/门户点击「新建文件」
- **THEN** 应用 SHALL 离开首页进入工作区栏目页并显示该新建页签

#### Scenario: 首次保存选择路径

- **WHEN** 用户对尚未落盘的新建文档首次执行保存
- **THEN** 应用 SHALL 弹出路径与文件名选择，随后才写入磁盘

#### Scenario: 默认保存路径预填

- **WHEN** 设置页已配置默认保存路径 `/Users/test/Docs`，用户对未保存的新建页签按 `Cmd+S`
- **THEN** 保存对话框 SHALL 以 `/Users/test/Docs` 作为初始目录，文件名 SHALL 预填页签标题
- **AND** 确认后文件 SHALL 落在该目录，页签 SHALL 变为已保存

#### Scenario: 默认路径持久化

- **WHEN** 用户设置默认保存路径并重启应用
- **THEN** 设置页 SHALL 仍显示该路径

#### Scenario: 未配置默认路径时行为不变

- **WHEN** 默认保存路径为空，用户首次保存新建文档
- **THEN** 保存对话框 SHALL 按系统默认目录打开，应用 SHALL NOT 报错

#### Scenario: 新建 Excalidraw 白板

- **WHEN** 用户在命令面板点「新建 Excalidraw 白板」或在窗格菜单点对应项
- **THEN** 应用 SHALL 打开一个无标题 Excalidraw 页签并直接进入可编辑画布；首次 `Cmd+S` SHALL 走另存为落盘 `.excalidraw`

#### Scenario: 新建 Drawio 图

- **WHEN** 用户在命令面板点「新建 Drawio 图」或在窗格菜单点对应项
- **THEN** 应用 SHALL 打开一个无标题 Drawio 页签并直接进入可编辑画布；首次 `Cmd+S` SHALL 走另存为落盘 `.drawio`

### Requirement: C-5 全部文件视图

统一文件面板的"全部"视图 SHALL 列出工作目录下的所有文件，按修改时间（mtime）倒序排列；默认显示 20 条，超出部分 SHALL 折叠为"显示全部 →"入口，点击后展开完整列表。

#### Scenario: mtime 倒序与默认条数

- **WHEN** 用户在统一文件面板进入"全部"视图
- **THEN** 文件 SHALL 按 mtime 倒序排列，默认最多显示 20 条

#### Scenario: 超 20 条折叠

- **WHEN** 工作目录文件数超过 20
- **THEN** 列表 SHALL 截断为 20 条并显示"显示全部 →"；点击后 SHALL 展开全部文件

### Requirement: C-6 视频预览播放器

应用 SHALL 以 `media://` 协议 Range 流式播放本地视频。播放器 SHALL 提供自定义控制条、快捷键、记忆播放位置、网页全屏与倍速播放。多栏场景下，每一格 SHALL 独立持有播放器实例与播放源：任一格打开新媒体 SHALL NOT 替换其他格的源，正在显示的视频 SHALL NOT 变黑或中断；同格切走页签 SHALL 保持播放并移出视口。

**同一格内打开不同的视频 SHALL 更新为该视频**：当前格显示的视频 URL 与标题 SHALL 等于最近一次打开的那个视频，SHALL NOT 停留在先前视频（修复「打开不同视频总是同一个」的串台缺陷）。切换视频后控制条时间戳、字幕与记忆位置 SHALL 按新视频重置。

应用 SHALL 以暂停态打开视频文件：`autoplay` SHALL 关闭、`autoPlayback` SHALL 关闭；程序重启恢复工作区后 SHALL NOT 自动播放。已有观看进度 MAY 被恢复为起始位置，但 SHALL NOT 因此开始播放。任一打开/恢复路径 SHALL NOT 触发播放，点击播放后 SHALL 仅存在一路声音（SHALL NOT 出现双音轨）。**打开完成后 SHALL 显示视频首帧画面，SHALL NOT 显示加载页或加载指示（loading spinner）**：元数据就绪后 SHALL 定位到首帧并暂停呈现（SHALL NOT 调用播放）；重启恢复路径同样 SHALL NOT 自动播放（与 batch20 task 2.4 约束共存）。**画中画 SHALL 为单文档单例**：同一文档同一时刻 SHALL 只存在一个画中画窗口；对另一个视频发起画中画 SHALL 替换当前窗口（先退出旧元素再进入新元素）；SHALL NOT 声称支持多画中画并存。

多个栏目同时显示视频时，每格 SHALL 持有独立的播放器与播放状态，播放/暂停/静音 SHALL 互不影响；多个视频 SHALL 可同时输出声音（SHALL NOT 只允许一路出声，SHALL NOT 自动静音非焦点格）。

字幕 SHALL 按「同文件名」收敛：字幕面板与快捷键 SHALL 只列出与当前视频 `file_stem` 相同的字幕文件；打开视频 SHALL 自动加载其同名字幕。

播放器窗口 SHALL 自动适配其所在格的内容区尺寸；格尺寸变化（含分栏比例变化至 90%）后 SHALL 重新适配并保持宽高比。进度条悬停缩略图 SHALL 稳定浮在进度条的上侧（锚定进度条实际位置），SHALL NOT 因播放器高度/控制条显隐而漂移。

控制条 SHALL 采用控制高度 38px、图标盒 24px、自绘图标 22px；右侧按钮 SHALL 统一 38×38 命中盒。倍速主控件与二级每档 SHALL 使用同一表盘几何，仅指针角度不同。全屏按钮 SHALL 使用与画中画相同线宽、相同尺寸的自绘图标。时间戳笔记图标 SHALL 与截图图标等高；播放列表图标底部 SHALL 与画面图标底部对齐。

**画面按钮图标**：「画面」按钮 SHALL 使用「显示器 + 播放三角」图形（`design-system:§2`），SHALL NOT 使用旧图形；`ui/icons.ts` 与 `icons.default.json` 两套源 SHALL 同步。

**亮度指示**：左半调亮度时 SHALL 在画面左上角显示与音量指示同构的亮度指示浮层（图标与音量不同），约 1.5–2s 后淡出。

**对比度**：画面调整面板亮度下滑块下 SHALL 提供对比度滑块（60%–160%，默认 100%），作用 `filter: contrast(...)`，与亮度滤镜组合。

**点击模型**：单击画面 SHALL 切换控制条显隐（SHALL NOT 切换播放/暂停）；右键画面 SHALL 切换播放/暂停；双击画面 SHALL 进入全屏且 SHALL NOT 触发暂停；右键菜单 SHALL NOT 出现。独立视频页签与 MD 内嵌视频 SHALL 共用同一点击模型。

**播放列表增删与随机**：播放列表头部右侧 SHALL 提供「+ 添加当前视频」与「− 移除选中项」；列表可增删并持久化到派生 state（SHALL NOT 写进 config）。循环控件 SHALL 提供随机态：开启后下一首 SHALL 为随机选择，一轮内不重复。

**独立页签全屏**：独立视频页签的控制条 SHALL 提供全屏按钮，点击后 SHALL 进入全屏态。**宽度档（满页面宽度）SHALL 仅 MD 内嵌视频上下文提供**；本条款取代 batch20 C-6 delta 的「独立视频页签 SHALL NOT 显示『全屏』与『满页面宽度』图标；这两项能力 SHALL 仅在 MD 内嵌视频上下文提供」（该行自本 change 起 superseded）。

**embedded 统一**：MD 内嵌视频与悬浮小窗 SHALL 统一挂 `VideoPlayer`（ArtPlayer）的 embedded 分支（`embedded=true`），共享菜单 / 全屏 / 播放列表 / 字幕 / 续播；生产 SHALL NOT 存在无 `embedded=true` 的 MD 内嵌挂载。悬浮小窗 SHALL 显示当前播放源并在当前播放位置续播，SHALL NOT 使用捕获 url 只取首帧。**编辑态 MD 内嵌视频（含标注 / 表格单元格 / 分栏内的内嵌视频）SHALL 同样挂 embedded 分支**，与预览态共用同一控制条 / 快捷键 / 点击模型 / 续播；编辑态播放行为见 editing 域「编辑态媒体播放」条款。

**嵌入态控制条默认隐藏**：MD 内嵌视频（编辑态与预览态）的控制条 SHALL 默认不显示；指针移入视频区域时 SHALL 显示控制条，移出后 SHALL 延时隐藏。独立视频页签控制条 SHALL 保持既有显隐行为（不改为默认隐藏）。

**旋转全向适配**：旋转 0° / 90° / 180° / 270° 后视频 SHALL 都按容器适配，保持宽高比；180° SHALL NOT 出现黑边错位。

**嵌入态按钮裁剪**：MD 内嵌视频控制条 SHALL NOT 显示「全屏」「满页面宽度」「上一集 / 下一集（左右箭头组）」按钮；独立视频页签控制条 SHALL 保留这些按钮。

**嵌入视频两态可调整窗口大小**：MD 内嵌视频在编辑态与预览态 SHALL 都可调整窗口大小（拖拽手柄）；调整值 SHALL 复用既有 `{width=…}` 属性语法持久化到文档，预览态 SHALL 读取同一值。

**在线 URL 约束**：http(s) 视频链接 SHALL 保持既有远程媒体 / iframe 链路（`classifyFileEmbed` 对远程视频扩展名返回 null，交既有远程渲染；非媒体扩展名走 iframe），SHALL NOT 改走 `media://` 或 ArtPlayer——远程源受防盗链与 referer 约束，无法走 Range 流式。本约束自本 change 起生效，作为「embedded 统一」的显式例外。

二级菜单 SHALL 在 hover 时显示、移出 180ms 后隐藏，网页全屏态可用。截图 SHALL 写入剪贴板并在按钮上方提示。快捷键 SHALL 覆盖截图、画中画、画面、播放列表、循环、倍速、旋转、字幕、时间戳笔记、快捷键说明，并出现在总览「媒体」家族。

#### Scenario: 第二栏打开视频不影响第一栏

- **WHEN** 第一栏正在播放视频 A，用户在第二栏打开视频 B
- **THEN** 第一栏视频 A SHALL 继续播放且画面不变黑，第二栏视频 B SHALL 正常播放

#### Scenario: 同格切换视频更新源

- **WHEN** 用户在某格打开视频 A 后再打开视频 B
- **THEN** 该格显示的 `video.src` 与标题 SHALL 等于视频 B，SHALL NOT 仍为视频 A

#### Scenario: 两个不同视频源不相等

- **WHEN** 先后打开路径不同的两个视频
- **THEN** 两次渲染的 `<video>` `src` SHALL 不相等

#### Scenario: 第二栏打开其他格式不影响视频

- **WHEN** 第一栏正在播放视频，用户在第二栏打开 Markdown 文件
- **THEN** 第一栏视频 SHALL 继续播放

#### Scenario: 倍速表盘同形

- **WHEN** 打开倍速菜单
- **THEN** 主控件与每个档位 SHALL 使用同一表盘轮廓，1.0× 的 `data-angle` SHALL 为 0

#### Scenario: 全屏图标与画中画同线宽

- **WHEN** 测量全屏与画中画图标
- **THEN** 两者渲染尺寸 SHALL 均为 22×22，描边宽度 SHALL 相同

#### Scenario: 快捷按钮补齐

- **WHEN** 用户打开快捷键说明
- **THEN** 截图、画中画、画面、播放列表、循环、倍速、旋转、字幕、时间戳笔记 SHALL 均有对应快捷键条目

#### Scenario: 截图入剪贴板

- **WHEN** 用户点击「截取当前画面」
- **THEN** 剪贴板 SHALL 收到 PNG，提示 SHALL 出现在按钮上方

#### Scenario: 打开视频为暂停态

- **WHEN** 用户打开一个视频文件
- **THEN** 500ms 内 `video.paused` SHALL 为 `true`，且 SHALL NOT 自动发声

#### Scenario: 打开后显示首帧画面

- **WHEN** 用户打开一个视频文件并等待元数据就绪
- **THEN** 播放器 SHALL 呈现视频首帧画面（`video.currentTime` > 0 或已绘制首帧），SHALL NOT 显示加载页或加载指示；`video.paused` SHALL 为 `true`

#### Scenario: 重启不自动播放

- **WHEN** 应用重启并恢复含视频的布局
- **THEN** 恢复后的视频 SHALL 处于暂停态，SHALL NOT 自动发声，且 SHALL 显示首帧画面

#### Scenario: 单文档单画中画切换即替换

- **WHEN** 视频 A 已在画中画中，用户再对视频 B 发起画中画
- **THEN** 画中画窗口 SHALL 替换为视频 B（先退出 A 再进入 B），同一时刻 SHALL 只存在一个画中画窗口

#### Scenario: 多格独立控制

- **WHEN** 用户在两个栏目各打开一个视频，并分别点两点各自的播放按钮
- **THEN** 两个 `video` 元素 SHALL 同时为 `paused === false`

#### Scenario: 字幕只显示同名字幕

- **WHEN** 用户打开 `a.mp4`，其目录另有 `a.srt` 与 `b.srt`
- **THEN** 字幕候选 SHALL 只含 `a.srt`，且打开时 SHALL 自动加载 `a.srt`

#### Scenario: 进度缩略图在进度条上侧

- **WHEN** 用户把指针移到进度条上唤出缩略图
- **THEN** 缩略图浮层上缘 SHALL 位于进度条上缘之上（top < 进度条 top）

#### Scenario: 格尺寸变化后重新适配

- **WHEN** 用户在分栏中把比例拖到 90%
- **THEN** 播放器渲染尺寸 SHALL 随之适配格内容区并保持宽高比

#### Scenario: 独立页签恢复全屏

- **WHEN** 用户在独立视频页签点击控制条的全屏按钮
- **THEN** 播放器 SHALL 进入全屏态；`embedded` gate SHALL NOT 拦截独立页签的全屏控制

#### Scenario: 宽度档仍内嵌专属

- **WHEN** 用户在独立视频页签查看控制条
- **THEN** SHALL NOT 出现「满页面宽度」档；该档 SHALL 仅在 MD 内嵌视频上下文提供

#### Scenario: 播放列表增删

- **WHEN** 用户点击播放列表头部「+」
- **THEN** 当前视频 SHALL 入列；点击「−」SHALL 移除选中项；列表状态 SHALL 持久化到派生 state

#### Scenario: 随机播放

- **WHEN** 用户开启随机态并播放到列表末尾前
- **THEN** 下一首 SHALL 为随机选择，且一轮内不重复

#### Scenario: 单击显隐控制条

- **WHEN** 用户单击视频画面
- **THEN** 控制条显隐 SHALL 切换，SHALL NOT 切换播放/暂停

#### Scenario: 右键播放暂停、双击全屏

- **WHEN** 用户右键视频画面
- **THEN** 播放/暂停 SHALL 切换；双击画面 SHALL 进入全屏且 SHALL NOT 触发暂停；右键菜单节点数 SHALL 为 0

#### Scenario: 亮度指示

- **WHEN** 用户在画面左半用触控板双指上下滑动调亮度
- **THEN** 左上角 SHALL 出现亮度指示浮层，约 1.5–2s 后淡出

#### Scenario: 对比度滑条

- **WHEN** 用户打开画面调整面板
- **THEN** 亮度下滑块下 SHALL 存在对比度滑块（60%–160%，默认 100%），拖动后画面 `filter` SHALL 含 `contrast(...)`

#### Scenario: 画面按钮图标

- **WHEN** 用户查看控制条「画面」按钮
- **THEN** 其图标 SHALL 为「显示器 + 播放三角」图形

#### Scenario: 悬浮窗与 MD 内嵌统一 embedded

- **WHEN** 用户打开悬浮小窗或 MD 内嵌视频
- **THEN** 两处 SHALL 挂 `VideoPlayer` 且 `embedded=true`，具备菜单 / 全屏 / 播放列表 / 字幕 / 续播

#### Scenario: 自绘置顶迷你窗可拖进度

- **WHEN** 用户进入画中画
- **THEN** 画中画 SHALL 为自绘置顶迷你窗，窗内进度条可拖动并 seek；浏览器原生 PiP 调用 SHALL NOT 触发

#### Scenario: 点击画中画打开置顶迷你窗

- **WHEN** 用户点击播放器画中画控件
- **THEN** 应用 SHALL 创建/复用置顶迷你窗并在窗内播放当前视频，主窗口画面 SHALL 隐藏且无声双播

#### Scenario: 迷你窗内拖动进度生效

- **WHEN** 用户在迷你窗内拖动进度条
- **THEN** 播放位置 SHALL 立即跳转（`currentTime` 变化）且主窗口记录的进度 SHALL 同步更新

#### Scenario: 迷你窗内播放暂停同步

- **WHEN** 用户在迷你窗内点击播放/暂停
- **THEN** 迷你窗与主窗口的播放状态 SHALL 一致

#### Scenario: 关闭迷你窗恢复主窗口

- **WHEN** 用户关闭迷你窗
- **THEN** 主窗口画面 SHALL 恢复显示，播放进度 SHALL 等于迷你窗关闭时刻的进度

#### Scenario: 原生画中画调用归零

- **WHEN** 用户以任意路径触发画中画
- **THEN** `requestPictureInPicture`/`togglePictureInPicture` 的调用数 SHALL 严格等于 0

#### Scenario: 单例替换

- **WHEN** 迷你窗播放视频 A 期间，用户对视频 B 发起画中画
- **THEN** SHALL 只存在一个迷你窗且其内容 SHALL 替换为视频 B

#### Scenario: 嵌入态控制条默认隐藏

- **WHEN** 用户打开含 MD 内嵌视频的文档（编辑态或预览态），指针不在视频区域
- **THEN** 控制条 SHALL 默认不显示；指针移入视频区域后 SHALL 显示，移出后 SHALL 延时隐藏

#### Scenario: 旋转 180° 适配

- **WHEN** 用户在 MD 内嵌视频点击旋转按钮使画面旋转 180°
- **THEN** 视频 SHALL 按容器适配并保持宽高比，SHALL NOT 出现黑边错位

#### Scenario: 嵌入态隐藏全屏满宽箭头

- **WHEN** 用户查看 MD 内嵌视频控制条
- **THEN** SHALL NOT 出现「全屏」「满页面宽度」「上一集 / 下一集」按钮；独立视频页签控制条 SHALL 保留这些按钮

#### Scenario: 嵌入视频两态可调整大小

- **WHEN** 用户在编辑态或预览态拖拽 MD 内嵌视频的宽度手柄
- **THEN** 视频窗口宽度 SHALL 随之变化；文档源码 SHALL 写回 `{width=…}` 属性（编辑态）或预览 SHALL 读取同一值（预览态）

**音频模式**：音频文件播放 SHALL NOT 显示画面（海报/首帧图像层）与全屏按钮；音频 SHALL 仅呈现控制条与频谱。

**控制区右键**：播放控制条与按钮区域（`.art-bottom` 等 chrome 区）右键 SHALL NOT 弹出系统右键菜单，且 SHALL NOT 切换播放/暂停；画面区域右键行为不变（切换播放/暂停）。

#### Scenario: 音频模式不显示画面与全屏

- **WHEN** 用户打开一个音频文件并进入播放器
- **THEN** 画面图像层与全屏按钮 SHALL 均不出现（节点数 0 或不可见），控制条与频谱 SHALL 可见

#### Scenario: 控制条右键不弹菜单

- **WHEN** 用户在播放控制条或按钮上右键
- **THEN** SHALL NOT 出现系统右键菜单，且播放/暂停状态 SHALL 保持不变

### Requirement: 视频控件修正（第十一批）

视频快捷键、播放列表与字幕面板 SHALL NOT 显示右上角关闭按钮。倍速菜单宽度 SHALL 为原宽度的三分之二；倍速档位图标在悬停时 SHALL 保持与刻度弧相同颜色。旋转按钮每次点击 SHALL 让画面逆时针旋转 90°。

#### Scenario: 面板无关闭按钮

- **WHEN** 用户打开快捷键、播放列表或字幕面板
- **THEN** 面板内关闭按钮数量 SHALL 为 0

#### Scenario: 倍速图标不高亮

- **WHEN** 用户把指针停在某个倍速档位上
- **THEN** 档位图标颜色 SHALL 与刻度弧一致，SHALL NOT 变为强调色

#### Scenario: 逆时针旋转

- **WHEN** 用户点击旋转按钮一次
- **THEN** 画面 SHALL 逆时针旋转 90°

### Requirement: C-16 页签右键菜单与文件移动

页签右键菜单 SHALL 在既有分隔线下方提供「复制路径」「复制文件」与「移动到…」三项；栏目「更多」菜单 SHALL NOT 再包含「复制路径」。「复制路径」SHALL 把当前文件的绝对路径写入剪贴板；未落盘页签 SHALL 提示无路径可复制。「复制文件」SHALL 把当前文件本身写入系统剪贴板（复用既有 `copy_file_to_clipboard` 能力），仅 macOS 渲染；SHALL NOT 落盘新文件、SHALL NOT 新增 Rust 命令；未落盘页签 SHALL 提示无文件可复制。「移动到…」SHALL 打开目录选择，把当前文件移动到所选目录，成功后 SHALL 更新页签的文件路径与资源注册，失败 SHALL 保持原路径并提示错误。目标目录已存在同名文件时 SHALL 追加序号避免覆盖。

#### Scenario: 栏目菜单移除复制路径

- **WHEN** 用户打开任一栏目的「更多」菜单
- **THEN** 菜单项 SHALL NOT 包含「复制路径」

#### Scenario: 页签右键菜单分隔线下方含两项

- **WHEN** 用户右键点击一个已保存文件的页签
- **THEN** 菜单 SHALL 在分隔线下方依次包含「复制路径」「复制文件」与「移动到…」（原两项基础新增「复制文件」）

#### Scenario: 复制路径写入剪贴板

- **WHEN** 用户对 `/Users/test/a.md` 的页签点击「复制路径」
- **THEN** 剪贴板内容 SHALL 严格等于 `/Users/test/a.md`

#### Scenario: 复制文件到剪贴板

- **WHEN** 用户对一个已保存文件的页签点击「复制文件」（macOS）
- **THEN** 系统剪贴板 SHALL 含该文件的文件引用（可在访达粘贴出该文件），磁盘 SHALL NOT 新增文件

#### Scenario: 未落盘页签复制文件

- **WHEN** 用户对尚未保存的页签点击「复制文件」
- **THEN** 应用 SHALL 提示无文件可复制，SHALL NOT 写入空引用

#### Scenario: 移动到其他文件夹

- **WHEN** 用户对一个文件点击「移动到…」并选择目录 `/Users/test/target`
- **THEN** 文件 SHALL 出现在 `/Users/test/target`，原目录 SHALL 不再有该文件
- **AND** 页签的文件路径 SHALL 更新为新路径

#### Scenario: 同名不覆盖

- **WHEN** 目标目录已有同名文件，用户移动
- **THEN** 应用 SHALL 以追加序号的新文件名落盘，SHALL NOT 覆盖已有文件

#### Scenario: 未落盘页签复制路径

- **WHEN** 用户对尚未保存的页签点击「复制路径」
- **THEN** 应用 SHALL 提示无路径可复制，SHALL NOT 写入空字符串

### Requirement: 栏目菜单定位文案

系统 SHALL 将栏目「更多」菜单中的「打开所在文件夹」更名为「打开文件位置」，其余菜单项与顺序不变。

#### Scenario: 菜单项文本

- **WHEN** 用户打开栏目「更多」菜单
- **THEN** 菜单第四项文本为「打开文件位置」，且仍触发在文件管理器中定位（A-6.1）

### Requirement: 音频文件走音频表面

系统 SHALL 按文件类型把音频（mp3/wav/m4a/flac/ogg）交给音频播放表面，不得进入 PDF 渲染器。

#### Scenario: 打开 MP3

- **WHEN** 用户打开一个 mp3 文件
- **THEN** 页面不出现 `.pdf-*` 节点，音频控件可见且可播放（A-2.1–A-2.2）

### Requirement: 视频全屏时间戳与播放列表记忆

系统 SHALL 在全屏播放时仍显示时间戳浮层；记录播放列表当前项并在重启后恢复；播放列表顶部不渲染循环按钮；页签名后提供静音切换。

#### Scenario: 全屏、重启与静音

- **WHEN** 用户全屏播放、播放到列表第 2 项后重启，或点击页签喇叭
- **THEN** 时间戳可见、当前项恢复为第 2 项、循环按钮数量为 0、`audio.muted` 翻转为 true（A-3.1–A-3.4）

### Requirement: 视频窄宽降级与手势

系统 SHALL 在播放器宽度收窄时先压缩按钮间距、到极限再按比例缩小图标，保证全部按钮可见。**触控板双指上下滑动 SHALL 调节亮度（画面左半）与音量（画面右半）**：实现 SHALL 监听无修饰键的 `wheel` 事件（触控板派发 `wheel` 而非 `touch`）；`Ctrl` / `Cmd + wheel` 的缩放语义 SHALL 保留；触屏 `touch` 通道 SHALL 保留。

#### Scenario: 收窄、手势与多画中画

> 场景标题沿用旧名以保持条款可追溯；自本 change 起画中画语义移入 C-6（单文档单例，切换即替换），本条款只保留宽度收窄与手势。

- **WHEN** 用户把播放器收窄到阈值，或执行双指上下滑动
- **THEN** 按钮溢出数为 0 且图标尺寸下降；亮度/音量分别变化

#### Scenario: 触控板双指滑动调亮度音量

- **WHEN** 用户在播放器画面左半 / 右半用触控板双指上下滑动（无修饰键）
- **THEN** 左半 SHALL 改变亮度、右半 SHALL 改变音量

#### Scenario: Ctrl 加滚轮缩放保留

- **WHEN** 用户按住 `Ctrl` / `Cmd` 在播放器上滚动滚轮
- **THEN** 缩放 SHALL 随之变化，SHALL NOT 触发亮度 / 音量调节

### Requirement: 导出菜单顺序与 PDF 导出

系统 SHALL 按 word、mdpkg、图片、pdf、html、zip 的顺序渲染导出菜单，并提供 PDF 导出（复用 md-bundle 能力）。应用内 PDF 导出 SHALL 保证单页产物内容完整：栅格化前 SHALL 等待内容（含图片）完成解码并按真实高度量高；画布高度 SHALL 按缩放系数折算为设备像素后再与上限比较；超出上限时 SHALL 显式拒绝并给出可读错误，SHALL NOT 产出被裁切或残缺的图。

页签右键「导出」子菜单 SHALL 默认向**右**展开；当子菜单右缘触及视口右边界时 SHALL 翻转向左展开，SHALL NOT 被窗口裁切。翻转判据 SHALL 复用既有浮层裁剪逻辑，SHALL NOT 新写一套。

#### Scenario: 菜单顺序与 PDF

- **WHEN** 用户打开导出菜单并点击 PDF
- **THEN** 菜单文本序列与约定一致，PDF 文件生成或给出可读错误（A-10.1–A-10.2）

#### Scenario: 子菜单默认右开

- **WHEN** 用户在页签右键菜单点击「导出」
- **THEN** 子菜单 SHALL 出现在导出项的右侧

#### Scenario: 触右边界翻左

- **WHEN** 用户把窗口收窄到子菜单右侧空间不足后点击「导出」
- **THEN** 子菜单 SHALL 出现在导出项的左侧，完整可见，右缘越出视口像素为 0

#### Scenario: 单页导出内容完整

- **WHEN** 用户导出含图片的长文档为 PDF
- **THEN** 产物 SHALL 在单页内包含文档全部内容（含图片之后的文本），SHALL NOT 在未解码图片之后被裁断

#### Scenario: 超长文档显式拒绝

- **WHEN** 文档高度按缩放折算后超出画布上限
- **THEN** 导出 SHALL 显式拒绝并提示，SHALL NOT 产出残缺图

### Requirement: 播放列表交互与添加文件（反馈修正批）

播放列表项 SHALL 支持选中态：单击列表项 SHALL 仅置该行为选中（高亮），SHALL NOT 触发播放；双击列表项 SHALL 立即播放该项。「− 移除」SHALL 以选中行为目标；无选中项时 SHALL 回退移除当前播放项，且移除后当前播放 SHALL NOT 中断。播放列表头部「+」SHALL 语义为「添加文件」：点击 SHALL 弹出系统文件选择框（支持多选，过滤视频与音频扩展名），选中文件的绝对路径 SHALL 追加到当前播放列表并按目录键控持久化；已在列表中的路径 SHALL 跳过重复添加。SHALL NOT 保留「添加当前视频」的静默语义。头部 +/− 按钮 SHALL 以裸符号呈现（无边框、无背景填充），并保留点击热区与无障碍标签。

#### Scenario: 单击仅选中不播放

- **WHEN** 用户单击播放列表中未在播放的某一项
- **THEN** 该项 SHALL 呈现选中高亮，`video.paused` 状态 SHALL 保持不变

#### Scenario: 双击立即播放

- **WHEN** 用户双击播放列表中某一项
- **THEN** 该项 SHALL 立即开始播放且成为当前项

#### Scenario: 加号弹出文件选择并追加

- **WHEN** 用户点击播放列表头部「+」并在文件选择框选中 2 个视频文件确认
- **THEN** 播放列表 SHALL 追加这 2 个文件（已存在的路径 SHALL NOT 重复出现），列表持久化 SHALL 包含新路径

#### Scenario: 减号移除选中项

- **WHEN** 用户单击选中一项后点击「−」
- **THEN** 该项 SHALL 从列表移除；若该项不是当前播放项，当前播放 SHALL NOT 中断

#### Scenario: 头部按钮裸符号

- **WHEN** 用户查看播放列表头部 +/− 按钮
- **THEN** 按钮 SHALL NOT 有边框与背景填充，符号 SHALL 为裸 +/−，且均带无障碍标签

### Requirement: 随机播放切换一致性与提示视觉（反馈修正批）

循环模式处于随机播放时，上一集/下一集控制条按钮与 N/P 快捷键 SHALL 从「本轮未播」池随机选取下一项（排除当前项，SHALL NOT 固定落在顺序下一项），一轮播完后 SHALL 重开一轮且 SHALL NOT 连续播放同一项；手动点击列表某一项 SHALL 保持直达该项（手动指定不受随机影响）。随机播放态图标 SHALL 为通用交叉箭头 shuffle 形，与其他循环态图标同线宽同盒。亮度提示浮层 SHALL 只显示百分比文本（SHALL NOT 显示图标），其字体与内边距 SHALL 与音量提示一致。

#### Scenario: 随机模式下按 N 不落在顺序下一项

- **WHEN** 循环模式为随机播放且列表含 ≥3 项，用户按 N 切换下一集多次
- **THEN** 切换目标 SHALL 来自未播池且 SHALL NOT 恒为顺序下一项；一轮内 SHALL NOT 重复

#### Scenario: 上一集在随机模式下随机选取

- **WHEN** 循环模式为随机播放，用户点击上一集按钮
- **THEN** 切换目标 SHALL 来自未播池，SHALL NOT 恒为顺序上一项

#### Scenario: 手动点击列表项不受随机影响

- **WHEN** 循环模式为随机播放，用户双击列表中任一项
- **THEN** 播放器 SHALL 播放被双击的那一项

#### Scenario: 随机图标为通用 shuffle 形

- **WHEN** 用户查看循环模式按钮的随机态
- **THEN** 图标 SHALL 为交叉箭头 shuffle 形并注册于图标表（SHALL NOT 为内联临时形状）

#### Scenario: 亮度提示与音量提示同构

- **WHEN** 用户在视频左半屏滑动调整亮度
- **THEN** 提示浮层 SHALL 只含百分比文本且 SHALL NOT 含图标元素，样式 SHALL 与音量提示一致

### Requirement: C-7 媒体播放器表面主题

音视频播放器表面（画面底色、底栏渐变、控制条、菜单与浮层、提示、进度条）SHALL 按媒体主题档位取色，取值为固定暗色（默认）或跟随应用主题。

- 固定暗色档：播放器表面 SHALL 使用暗色语义 token，SHALL NOT 解析为浅色主题的 `--app-*` 值。
- 跟随档：播放器表面 SHALL 跟随应用当前主题（浅色 / 深色 / 暖色）。
- 挂到 `body` 的自绘浮层（倍速、播放列表、快捷键说明、画面、字幕、时间戳等）SHALL 与播放器本体同源取色，SHALL NOT 因脱离播放器 DOM 而回退为应用主题浅底。
- 该行为 SHALL 对独立视频/音频页签、Markdown 内嵌视频与悬浮预览小窗中的播放器实例一致生效。
- 切换档位 SHALL 立即热应用，SHALL NOT 要求重开文件或重启应用。

#### Scenario: 浅色主题下默认固定暗色

- **WHEN** 应用处于浅色主题，用户从未修改媒体主题
- **THEN** 打开视频页面后播放器的媒体主题作用域 SHALL 为 `dark`，播放器底色 SHALL 为暗色值，控制条文字 SHALL 为暗色前景值

#### Scenario: 切换为跟随应用主题

- **WHEN** 用户在设置中关闭「音视频固定暗色背景」
- **THEN** 已打开的播放器 SHALL 立即取消暗色作用域，播放器底色 SHALL 严格等于当前浅色主题的 `--app-bg`

#### Scenario: 浮层同源取色

- **WHEN** 固定暗色档下用户打开倍速菜单或播放列表
- **THEN** 这些挂到 `body` 的浮层底色 SHALL 为暗色 surface 值，SHALL NOT 为浅色底

#### Scenario: 暗色应用主题下两档一致

- **WHEN** 应用处于深色主题
- **THEN** 无论媒体主题为固定暗色还是跟随，播放器表面 SHALL 均为暗色，SHALL NOT 出现浅色残留

### Requirement: Office 文档在文件面可见

文件面 SHALL 将 `.docx` / `.xlsx` / `.pptx` 登记为受支持文档，使它们进入最近扫描、检索与打开过滤；「文档扩展名」集合 SHALL 与「二进制扩展名」口径一致（Office 二进制品 SHALL NOT 以纯文本方式读取）。

#### Scenario: xlsx/pptx 进入最近与检索

- **WHEN** 工作区存在 `.xlsx` 或 `.pptx` 文件且执行最近扫描或检索
- **THEN** 该文件 SHALL 出现在结果中（此前被排除）

#### Scenario: 打开框可选中 Office

- **WHEN** 用户在打开对话框按扩展名过滤
- **THEN** `.docx` / `.xlsx` / `.pptx` SHALL 可被选中打开

### Requirement: Visio 文档在文件面可见

文件面 SHALL 将 `.vsdx`（Visio OOXML）登记为受支持文档，使它们进入最近扫描、检索与打开过滤；打开后 SHALL 路由至 drawio 编辑器表面（见 reading 域「Visio 格式打开与导入」）。老式 `.vsd`（二进制 Visio）SHALL NOT 登记为受支持文档，打开时 SHALL 显示可读提示（离线不支持老式二进制转换）。

#### Scenario: .vsdx 进入最近与检索

- **WHEN** 工作区存在 `.vsdx` 文件且执行最近扫描或检索
- **THEN** 该文件 SHALL 出现在结果中

#### Scenario: 打开框可选中 .vsdx

- **WHEN** 用户在打开对话框按扩展名过滤
- **THEN** `.vsdx` SHALL 可被选中打开

#### Scenario: .vsd 可读提示

- **WHEN** 用户打开一个 `.vsd` 文件
- **THEN** 页面 SHALL 显示可读提示（离线不支持老式二进制 Visio 转换），SHALL NOT 静默按普通文档读取

