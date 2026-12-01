# 设计 — editor-surface-batch24

来源：spec issue #1835；需求四要素 `docs/requirements/editor-surface-batch24/requirements.md`（含 L-1 需求输入包，22 条 scope 行、22 个验收锚点）。

## Context

本批 22 条以「已批准规格的增量 + 规格内缺陷清偿」为主。程序化定位（`openspec/specs/**/spec.md` 条款 + 代码）确认：独立图片页签是另一套改 `width` 缩放（`PreviewView.tsx:815/826-832`），Markdown 放大层 `openImageMaximize`（`imageToolbar.ts:1334`）未复用；正文字体栈在 `editor.css:156-159` 内联硬编码、非变量，`configuration` 明写「SHALL NOT 改变正文与代码字体」；搜索浮窗 S-1/S-3/S-4/S-5 四条与用户期望冲突；页签菜单 12 项来自数据面且有硬断言；视频沿用 2026-11-20 旧裁定（#1230 据此 gate），与主规格 `file-management:147` 冲突。故设计第一原则是**收敛到既有 contract、只补差异**，确需改契约的显式 supersede。

**上游冻结**：`editor-surface-batch20`（0/29）冻结不删不改。重叠 task 在本 change 标 superseded：

| batch20 task | 标题 | 本 change 承接 |
|---|---|---|
| 2.1 | B1 卡片视频缩略图与悬浮窗画面 | 由 #1837（F8 缺陷）与 F9/F13 承接，batch24 不重复 |
| 2.6 | B6 视频进度缩略图定位与格内适配 | F9/F13 统一 embedded 时一并收口 |
| 2.9 | B9 MD 嵌入视频宽度档与全屏 | F3/F9/F13 承接（embedded 统一后重定） |
| 3.4 | C4 移动到图标与图标去重规则 | E3 承接（右折箭头） |
| 5.4 | E4 大纲按钮/等级/拖拽 | B2 承接（大纲字体）；按钮/拖拽缺陷走 #1839/#1840 |
| 6.1 | F1 标题字体显示与预设 | C1/C2 承接（正文字体 + 候选自身字形） |

## Goals / Non-Goals

**Goals:** 把 22 条用户可见终态落到既有实现面；对冲突条款（S-1/S-3/S-4/S-5、正文 vs 标题、F3 vs 旧裁定、E4 阅读方向）做出显式裁决；数据面（配置/图标/菜单/设置）走既有链路。

**Non-Goals:** 11 条缺陷（#1836–#1845）；D5（原文为空）；多画中画并存；AirPlay 集成；代码字体选择；非 macOS 系统字体枚举；`editor-surface-batch20` 其余未重叠条目；页签宽度 E2 规格改动。

## Decisions

### D1 独立图片查看态复用放大层（A1/A2）

- 独立图片页签打开即进入图片查看态，复用 `imageToolbar.ts:1334` 的 `openImageMaximize(src, alt, crop, from, options)` 共享放大层（缩放/平移/旋转/下载/多图切换），SHALL NOT 在 `PreviewView` 内另写一套改 `width` 的缩放。
- 缩放：滚轮/捏合连续无级（步进 <10%，区间 0.2–20×），双击复位保留；图片宽度可超容器宽，容器 `overflow-x: auto` 横向滚动。`PreviewView.tsx:826-832` 的「仅 Ctrl/⌘+滚轮」守卫移除，改为无修饰键滚轮即缩放（与放大层一致）。
- 移除图下「滚轮/双指捏合缩放 · 双击复位」提示文案节点。

### D2 大纲滚动高亮与级别字体（B2）

- **滚动高亮**：`OutlineMenu` 的 `currentIndex` 计算 SHALL 订阅 CM6 viewport（编辑/源码）与预览容器滚动，取「视口顶部第一个标题」为当前项；`useMemo` 依赖补 viewport，SHALL NOT 只在点击时更新。
- **级别字体**：大纲项计算 `font-family` SHALL 等于该级别 `--heading-h{n}-font` 的值（未配置回落 `--type-font-sans`）；`editor.css:4082` 的 `font: inherit` 改为按 `data-level` 取变量。`configuration` 标题字体条款的「作用于编辑态与预览态的标题面」扩到含大纲面。
- 拖动指示条参考系（B1 缺陷）走 #1839，本 change 不改。

### D3 正文字体配置（C1）

- 新增 `body_font`（原始族名，`Option<String>`），未配置回落现有正文栈；`validate_config` 复用 `check_font_family`（非法字符/空值拒绝并回落）。
- 正文栈先改为可被变量覆盖：`editor.css:156-159` 的硬编码栈改为 `var(--type-font-sans)`（既有 token，值不变），正文渲染再叠加 `var(--body-font, var(--type-font-sans))`。
- 修订 `configuration`「标题字体逐级配置」的禁止条款：标题字体仍不改代码字体；正文字体由 `body_font` 独立承载，标题与正文互不覆盖。
- 设置面板新增「正文字体」选择入口，复用字体枚举与自绘候选列表。

### D4 字体候选名自身字形（C2）

- `HeadingFontField.tsx:239-249` 的候选 `<span>` 补 `font-family` = 该字体原始族名（非 `inherit`），标题与正文选择器共用同一渲染。
- 显示名仍为本地化名（`font.localized`），写盘仍为原始族名；显示名与存储名分离不变。

### D5 搜索浮窗右栏停靠（D1）

- S-1 新增「右栏停靠态」：浮窗拖到窗格右缘阈值内（24px）吸附为右栏面板，拖离恢复浮窗；浮窗仍为默认形态，八向缩放与位置三档语义不变。
- 右栏容器复用既有右栏面板外壳（surface/border/圆角/投影），SHALL NOT 新写一套；停靠态下状态栏贴底语义不变。

### D6 搜索前台 ↑↓ 切换（D2）

- S-5 局部键 scope 由「焦点在浮窗内」放宽到「浮窗在前台」：浮窗打开且可见时，↑↓ 切换 `activeIndex`，优先于编辑器同名键段；输入框内 ↑↓ 仍归输入框（光标/历史）；浮窗关闭即归还。
- 快捷键仍注册进 `shortcuts.ts` 唯一真相源，标注 scope 与生效条件。

### D7 悬停预览开关 + 左半触发（D3）

- 新增 `search_hover_preview`（默认 `false`）；开启后仅结果行左半（x < 行宽 50%）唤出全文预览卡，右半不唤出。
- S-3/S-4 的「悬停必弹」改为「默认关 + 设置开 + 左半触发」；`search_hover_preview` 命中数据面（配置 + 桥接 + 消费）。

### D8 空查询隐藏 + 标题栏收起（D4）

- 空查询 SHALL NOT 渲染结果区（结果区节点不存在）；有查询时可双击标题栏收起为「输入 + 命中分布条」，点分布条刻度或重新输入展开。
- 双击标题栏与拖动标题栏移动共用 `pointerdown`，SHALL 以 4px 阈值区分意图；S-3 增加收起态，分布条常显语义在完整态保持。

### D9 页签「复制文件」到剪贴板（E1）

- 页签右键菜单新增「复制文件」（`tab-copy-file`，label「复制文件」，icon `copyFile`），把当前文件写入系统剪贴板，复用既有 `copy_file_to_clipboard`（`commands/file.rs:71`）；SHALL NOT 落盘新文件、SHALL NOT 新增 Rust 命令。
- 仅 macOS 渲染（`canCopyFile()` 门禁）；菜单 12→13 项，`navigation` 硬断言同步修订为 13 项。
- 菜单位次：置于「复制路径」之后（与「打开文件位置」相邻），order 重排。

### D10 「移动到…」右折箭头（E3）

- `moveTo` 图标由「文件夹 + 右箭头两段」改为截图所示纯右折箭头；`ui/icons.ts` 与 `icons.default.json` 两套源同步（一个概念一个图标，SHALL NOT 复用 folder/locate path）。

### D11 信息窗复制图标弱化 + hover（E4）

- 复制图标默认色取比 `--app-text-3` 更淡的新增弱化色档（`design-system:§6` 先补条款），hover 变亮到 `--app-text`；图形换更明确的 `copyPath`/`copyFile`。
- 标题与路径保持现行左对齐，SHALL NOT 改为右对齐（用户「标题及路径右对齐」一句不做，已裁定）。

### D12 视频控制条与画面调整（F1/F4/F5/F6）

- **F1 画面图标**：`visual` 图标改截图「显示器 + 播放三角」，两套图标源同步。
- **F4 亮度指示**：左半调亮度时左上角显示与音量同构的亮度指示浮层（图标不同），约 1.5–2s 淡出；复用音量指示组件。
- **F5 对比度滑条**：画面调整面板亮度下滑块下新增对比度滑块（60%–160%，默认 100%），作用 `filter: contrast(...)`；`frame` 增 `contrast` 字段，`video.style.filter` 组合 brightness + contrast。
- **F6 点击模型**：单击切换控制条显隐（不再 toggle 播放/暂停）、右键切换播放/暂停、双击进入全屏（`dblclick` 前抑制单击误触）、移除右键菜单；独立与嵌入同一模型。

### D13 播放列表增删 + 随机（F2/F7）

- 播放列表头部右侧加「+ 添加当前视频」「− 移除选中项」；列表状态按文档/目录持久化到派生 state（`state/state.json`），SHALL NOT 写进 config。
- 循环控件增第四态「随机」：开启后下一首为随机选择，一轮内不重复；与 F2 合并改同一块。

### D14 独立页签恢复全屏（F3，supersede）

- 独立视频页签控制条恢复全屏按钮，移除 `embedded` gate **仅对全屏控制**；宽度控制（满页面宽度档）仍 embedded-only。
- **supersede 2026-11-20 旧裁定**「独立播放移除全屏/宽度，仅 MD 嵌入」；`file-management` C-6 的「独立视频页签的控制条 SHALL NOT 显示『全屏』与『满页面宽度』图标；这两项能力 SHALL 仅在 MD 内嵌视频上下文提供」被本 change 的 MODIFIED 取代（改为「宽度档仍 embedded-only；全屏独立页签可用」）。batch20 C-6 delta 对应行标 superseded，相关单测/e2e 同步修订。

### D15 悬浮窗与 MD 内嵌统一 embedded（F9/F13）

- `FloatingPreview.PreviewVideo` 与 `MediaPlayerHost` 内嵌分支统一挂 `VideoPlayer` 且 `embedded=true`，共享菜单/全屏/播放列表/字幕/续播；生产不再无 `embedded=true` 挂载。
- 悬浮窗显示当前视频并在当前播放位置续播（订阅 `mediaPlayerState` 当前源 + `currentTime`），SHALL NOT 用捕获 url prop 只 seek 0.1s 取首帧（F8 缺陷同根因，走 #1837）。
- 「airplayer」判读为 ArtPlayer（`VideoPlayer` 引擎），仓库无 AirPlay 能力，不引入。

### D16 自绘置顶迷你窗（F11）

- 画中画改为自绘置顶迷你窗（可拖进度/播放暂停），替换浏览器原生 PiP API；原生 PiP 调用不再触发。
- **范围探针**：实现前先做可行性探针（窗口层级、置顶、进度条拖动、单文档单例）。若工作量超出本 change，拆为独立 change，本 change 先交付原生 PiP 的说明与降级提示（`file-management` 增「平台原生 PiP 不支持窗内拖动进度」说明条款）。

### D17 数据面（配置/图标/菜单/设置）

见下节六栏表。

## 数据面

> 本批命中信号：配置字段（`body_font`、`search_hover_preview`）、图标（`moveTo` / 画面 / 复制）、菜单（`tab-copy-file`）、设置（正文字体入口）。按 `docs/agents/data-surface.md` 六栏表登记。

| 落点 | 位置 | 载体 / 符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2 | — | 图标尺寸/笔画/成对规则引用 §2.1–§2.4；`moveTo`/画面/复制图标两套源同步 |
| 存储 | src-tauri/src/config.rs | `body_font`, `search_hover_preview` | 原始族名/布尔；未配置回落 `--type-font-sans` / `false` |
| 校验 | src-tauri/src/config.rs | `validate_config` | 复用 `check_font_family`；非法字符/空值拒绝并回落 |
| 桥接 | src/hooks/useConfig.ts | `applyRustConfig` | 未知键忽略并聚合告警；正文字体映射到 CSS 变量；`search_hover_preview` 归一化默认 `false` |
| 消费 | src/components/SettingsView.tsx | `HeadingFontField` | 设置写入 `body_font` 后正文计算 `font-family` 等于该族名；候选名以自身字形渲染 |
| 消费 | src/components/Content/SearchReplacePanel.tsx | `hoverPreviewEnabled` / `onHitMouseMove` | 开启后仅结果行左半（x < 行宽 50%）唤出全文预览卡；右半与默认关均不唤出 |
| 回滚 | snapshots/ | `restore_config_snapshot` | 写前快照 10 份，一步恢复 |

补充落点（菜单/图标面，同一张表不复制）：

| 落点 | 位置 | 载体 / 符号 | 判据 |
|---|---|---|---|
| 存储 | src-tauri/src/resources/menus.default.json | `tab-copy-file` | 菜单项 id/label/icon/action 齐全；12→13 项硬断言同步 |
| 存储 | src-tauri/src/resources/commands.default.json | `copyFile` | 命令目录登记新 action；`validate_menu_item` 的 `menu_action_allowed` 才放行 |
| 存储 | src-tauri/src/resources/icons.default.json | `moveTo`, `copyPath`, `copyFile` | 概念键唯一；与 `ui/icons.ts` 逐字一致 |
| 桥接 | src/lib/dataSurfaces/loader.ts | `MenuItem`, `IconSpec` | 未知 id 过滤并聚合告警；顺序即显示顺序 |
| 消费 | src/components/TabBar.tsx | `useMenuItems` | 菜单渲染读面数据，不留兜底常量数组 |
| 消费 | src/components/TabInfoPopover.tsx | `copyFileToClipboard` | 复制图标读弱化色档 + hover `--app-text` |

## Risks / Trade-offs

- [F11 自绘 PiP 工作量最大] → 先做可行性探针；超范围则拆独立 change，本 change 交付降级提示（D16）。
- [A1 无级缩放与全局字号 ⌘± 争用] → 独立图片查看态下滚轮/捏合优先缩放图片，⌘± 仍归全局字号；真机确认。
- [F3 supersede 影响既有 e2e/单测] → 同步修订 batch20 C-6 delta 与 `video-*.spec.ts` 的全屏断言。
- [E1 菜单 12→13 硬断言] → 同步修订 `tab-context-menu.spec.ts` 与 `navigation` 规格条目。
- [D7 悬停预览开关默认关] → 既有 `search-float` hover e2e 断言改为「默认不弹，开启后左半弹」。
- [A1/E2/F10/F14 需真机复现] → 交付说明标注「需真机确认」，本地绿灯不作验收证据。

## Open Questions

- F11 自绘置顶迷你窗可行性（探针后定：本 change 内或拆独立 change）。
- D5 右栏停靠阈值 24px 是否与既有右栏面板热区冲突（实现时复核）。
