## Context

视频播放器在 `src/components/Content/VideoPlayer.tsx`（~2700 行，ArtPlayer 封装）。现状：

- 随机池逻辑只挂在 `video:ended` 自动连播（`shufflePlayedRef`，本轮未播集合）；N/P 热键（约 :1380/:1385）与上一/下一集控制条按钮（约 :1021/:1034）直接 `playIndex(currentIndex ± 1)`，绕过随机池——这是用户实测「切文件还是顺序」的根因。
- shuffle 图标是 #1858 票内联临时 SVG（`loopControlSvg` 分支，:109），未注册进图标表。
- 播放列表头部按钮用 `playlistHeaderBtnStyle`（:1989，带边框）；列表项当前单击即播放。
- 亮度 HUD（#1860）带 `<Icon name="sunBright">`（:2451）；音量提示无图标。
- 「+」现状语义 = 添加当前视频（`addCurrentToPlaylist`，已在列表时静默 no-op）；用户心智模型 = 弹文件选择框。
- 媒体文件对话框基建已有：`@tauri-apps/plugin-dialog`（package.json + Cargo.toml 均装），`src/lib/mediaPicker.ts` 是「导入到文档 assets」语义，不可直接复用于「取绝对路径入列」。
- 播放列表持久化为目录键控派生 state（`state.json` 的 `mediaPlaylists`，Rust 五锚点同步）。

## Goals / Non-Goals

**Goals:**

- 随机模式语义贯通：任何「换一个」入口（N/P、上/下一集按钮、播完自动连播）都尊重当前循环模式；随机态图标通用化。
- 「+」可用：点击弹系统对话框选文件，选中即入列可播。
- 列表交互符合「先选中、再操作」心智：单击选中、双击播放、− 移除选中。
- 视觉一致性：+/− 裸符号；亮度提示与音量提示同构（无图标纯百分比）。

**Non-Goals:**

- 画中画自绘迷你窗（独立 change `video-pip-mini-window`，承接 #1864）。
- 文件悬浮小窗（已有悬浮预览窗）与悬浮小窗标题栏自动隐藏（用户明确暂缓）。
- 播放列表数据结构/持久化格式变更（沿用目录键控 `mediaPlaylists`）。

## Decisions

1. **「取下一项」收敛**：**随机池语义**收敛为纯函数 `decideNextIndex`（未播池取、排除当前项、一轮播完重开并排除当前）+ 重置探测 `shuffleRoundNeedsReset`（列表除去当前项后全部已播 = 轮次重开），组件内单一入口 `pickShuffleNext()`（探测→清零→决策→落账）；上/下一集按钮、N/P 热键（经 `nextIndexByMode`）、`video:ended` 三处共用该入口，随机档的「上一首」同样从池取（历史无意义，随机即随机）。**顺序档不进决策函数**：列表循环环绕由 `nextIndexByMode` 既有取模承担、默认模式「顺序 + 仅视频连播」由 `video:ended` 既有规则承担（行为不变，避免无接线的重复抽象）。手动双击列表项经 `playIndex` 落已播集合，保持手动直达语义。
2. **shuffle 图标进图标表**：替换内联 SVG 为通用交叉箭头 shuffle 形（与其他循环态图标同线宽同盒），注册 `LOOP_ICON_NAME`；随机态不再走 `loopControlSvg` 特判。数据面见下。
3. **「+」= 弹窗添加文件**：新增 `src/lib/playlistMediaPicker.ts`——`pickMediaPaths(): Promise<string[] | null>`，plugin-dialog `open({ multiple: true, filters: [视频/音频扩展名] })`，返回绝对路径（不 import、不落 assets）。选中路径追加到当前播放列表并随目录键控持久化；重复路径（已在列表）跳过并计入反馈。按钮 title/aria 改「添加文件」。原 `addCurrentToPlaylist` 语义废弃删除（重启后当前视频不在列表的场景由弹窗选文件覆盖）。
4. **列表项交互状态化**：新增选中索引态（默认无选中）；单击只置选中（高亮行）；双击 `playIndex`。`−` 继续以选中项为目标（现有 `removeSelectedFromPlaylist` 语义微调：优先选中项，无选中时回退当前项——保持「移除当前视频」旧能力不回退）。单击与双击用 250ms 定时器区分（与画面点击模型同款）。
5. **+/− 裸符号**：`playlistHeaderBtnStyle` 去边框去背景，保留 padding 命中盒与 `aria-label`。
6. **亮度提示去图标**：HUD 只留百分比文本，容器样式对齐音量提示（同字体、同内边距）；`sunBright` 引用移除（图标本身保留在图标表，音量控件等其他使用方不动）。

## 数据面

> 本批命中信号：图标（shuffle 图标注册、随机态消费点变更）。+/− 去外框为纯样式、「+」弹窗与单击/双击为交互行为、亮度提示去图标为视图渲染变更（`sunBright` 图标定义保留不动），均无新增配置字段与持久化变更。按 `docs/agents/data-surface.md` 六栏表登记（每行单一符号）。

| 落点 | 位置 | 载体 / 符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2 | — | 图标尺寸/笔画/成对规则引用 §2.1–§2.4；shuffle 交叉箭头与其他循环态同线宽同盒（22px 盒） |
| 存储 | src/ui/icons.ts | loopShuffle | 组件图标表登记（通用交叉箭头 shuffle 形，path 逐字锁定） |
| 存储 | src-tauri/src/resources/icons.default.json | loopShuffle | 数据面默认集合登记（与组件表一致） |
| 存储 | e2e/mocks/tauri-mock.js | loopShuffle | e2e mock 默认集合与 default.json 同步 |
| 校验 | src-tauri/src/ai_agent.rs | icons | 面项计数断言随登记更新（136→137，防漏登记） |
| 校验 | e2e/video-feedback.spec.ts | loopShuffle | e2e 断言随机态渲染注册图标（`data-icon` + path 与 `ICONS.loopShuffle.s` 逐字一致，非内联分支） |
| 桥接 | src/components/Content/VideoPlayer.tsx | controlSvg | `loopControlSvg` 经 `controlSvg(LOOP_ICON_NAME[mode])` 消费注册图标 |
| 消费 | src/components/Content/VideoPlayer.tsx | loopShuffle | 随机态取注册图标（内联临时 SVG 分支已删） |
| 回滚 | snapshots/ | restore_config_snapshot | 无配置写入；revert PR 一步回滚，回滚前经确认卡确认（快照机制沿用缺省回落） |

## Risks / Trade-offs

- **e2e 无法驱动原生对话框**：Playwright 起的是浏览器层，plugin-dialog 只有 Tauri 环境可用。方案：`e2e/mocks/tauri-mock.js` 增加 `dialog.open` 桩（返回固定路径数组），e2e 经 `window.__tauri_dialog_stub__` 注入期望值；真实对话框行为标「需真机确认」。
- **单击/双击区分引入 250ms 延迟**：与画面点击模型一致（已有先例），可接受；拖拽/滚动不受影响。
- **随机「上一首」也从池取**：与部分播放器「上一首=历史回退」不同，但与随机语义自洽；若用户后续要求历史回退再迭代。
- **− 的回退目标**：无选中时移除当前项（延续旧能力）；有选中时移除选中项——两义并存需在 e2e 各断言一条。
