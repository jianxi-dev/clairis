## MODIFIED Requirements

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
