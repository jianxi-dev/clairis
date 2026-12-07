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

**在线 URL 约束**：http(s) 视频链接 SHALL 保持既有远程媒体 / iframe 链路（`classifyFileEmbed` 对远程视频扩展名返回 null，交既有远程渲染；非媒体扩展名走 iframe），SHALL NOT 改走 `media://` 或 ArtPlayer——远程源受防盗链与 referer 约束，无法走 Range 流式。本约束自本 change 起生效，作为「embedded 统一」的显式例外。

二级菜单 SHALL 在 hover 时显示、移出 180ms 后隐藏，网页全屏态可用。截图 SHALL 写入剪贴板并在按钮上方提示。快捷键 SHALL 覆盖截图、画中画、画面、播放列表、循环、倍速、旋转、字幕、时间戳笔记、快捷键说明，并出现在总览「媒体」家族。

#### Scenario: 第二栏打开视频不影响第一栏

- **WHEN** 第一栏正在播放视频 A，用户在第二栏打开视频 B
- **THEN** 第一栏视频 A SHALL 继续播放且画面不变黑，第二栏视频 B SHALL 正常播放
