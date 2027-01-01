---
title: "标月设计决案台账"
type: design
status: accepted
last_updated: 2026-11-20
source_of_truth: canonical
ledger: append-only
---

# 标月设计决案台账

> **只追加，不修改既有行。** 规则见 `../../GOVERNANCE.md` §2.3「append-only 台账例外」。
> 同部件出现多行 = 演化记录，**以最新一行为准**；推翻旧行不用删除，追加新行并注明取代即可。
> 本台账与 [spec.md](./spec.md) 分工：spec 管跨界面的通用刻度与规则，台账管**具体部件的具体裁决**。
> 两者冲突时，通用规则看 spec，具体部件看本表最新行。

## 台账

| 部件                        | 决定                                                                                                                   | 出处                             | 日期       |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------- |
| 图钉 pin / pinOff           | 形状 = 矩形钉头 + 三角钉身 + 针；pinOff 斜杠只穿钉身，不贯穿整格                                                       | v3 QA 第三轮                     | 2026-11-07 |
| pinOff 斜杠                 | 只覆盖图钉本体、不贯穿整格。原型值 `M8.5 16.5l7-7` 未落地；实现为 `M7.4 16.6L16.6 7.4`（同样满足不贯穿），以实现值为准 | #366 / PR #387                   | 2026-11-08 |
| pin 钉住态边框              | 未钉住无边框；钉住显示 1px 细边框                                                                                      | #368 / PR #388                   | 2026-11-08 |
| settings 图标               | 7 齿圆头齿轮 + 内孔（圆环）；半径 9.2、齿顶 26°、齿根 33°、齿角 r0.6                                                   | v3 QA 第七轮                     | 2026-11-07 |
| 沉浸模式 immersive          | 圆相（Ensō）：未闭合圆、缺口在下                                                                                       | v3 QA 第七轮                     | 2026-11-07 |
| 预览 eye                    | 还原为眼睛（两段三次贝塞尔 + 瞳孔）；眼镜图形不用于预览                                                                | v3 QA 第七轮                     | 2026-11-07 |
| 倍速 speed                  | 240° 速度表：弧 + 指针 + 轴心                                                                                          | v3 QA 第五轮定案 A               | 2026-11-07 |
| 循环三态                    | 弧形版 r5.5，角标 1 / N 置于环内中心                                                                                   | v3 QA 第六轮（回退，第七轮确认） | 2026-11-07 |
| 分屏 splitRight / splitDown | 实线格 + 虚线格，两格间距 3 单位（18px 下净空约 1px）                                                                  | v3 QA 第 8–10 格                 | 2026-11-07 |
| 状态栏主题按钮              | 不加下拉指示，三角整体移除；亮色 / 暖色靠光线数区分                                                                    | #389 / PR #397                   | 2026-11-08 |
| 缩略图 rail                 | 64 × 48，不再放大；修与上下文字重叠                                                                                    | #392 / PR #396                   | 2026-11-08 |
| 悬浮预览动作按钮            | 14px，悬停浮现                                                                                                         | #365 / PR #386                   | 2026-11-08 |
| 状态栏宽度面板              | 斜面柱 + 长滑块，上限 1400，中位跟随指针                                                                               | #390 / PR #398                   | 2026-11-08 |
| 大纲按钮位置                | 右移到距右缘三分之二                                                                                                   | #393 / PR #395                   | 2026-11-08 |
| markdown 图标               | 圆角纸片 + 粗 M（M 宽 7 单位，18px 下可读）                                                                            | v3 QA 定案 B                     | 2026-11-07 |

| 主题亮色图标 | 6 条光线按 60° 等距（半径 6.5→9.5）；暖色仍 4 条 | #449 | 2026-11-09 |
| 自动布局图标 | 魔法棒（斜棒 + 3 星芒），弃四宫格 | #449 | 2026-11-09 |

| 大纲按钮位置 | 距右缘一个按钮宽 28px（不含边框）；未钉住无边框、钉住 1px | #455 | 2026-11-09 |
| 大纲浮层 elevation | 面板阴影由存量 `--app-shadow` 改 §5 浮层档 `--shadow-panel`，与正文纸面分层；钉住态保留 1px `--app-border`、未钉住态无边框 | #2233 / editor-surface-batch21 D6 | 2026-12-07 |
| 大纲浮层边框与内容色阶 | 边框加深一档：未钉住与钉住态均 1px `--app-border-strong`（取代「未钉住无边框」行）；条目默认文字降 `--app-text-3`，悬停 / 当前项仍 `--app-text`；阴影 / 尺寸 / 层级不变 | outline-separation（用户反馈「加强边框线深度，降低窗口内容的颜色深度」） | 2026-12-08 |

| 状态栏宽度面板（第八批） | 档位 720/960/1200；三柱 22px 居中相接（14/18/22 高），滑块 78%、上限 1400 | #446 | 2026-11-09 |

## 维护规则

1. **新增行**：任何一次"用户在真机上裁决了一个具体视觉参数"都必须落一行，否则同一争论会重开。
2. **行格式固定四列**：部件 / 决定 / 出处 / 日期。出处写票号或 PR 号；**已落地的行必须带 PR 号**，仅原型阶段的裁决写评审轮次并标注是否落地。
3. **不写推断**：台账只登记已发生的裁决，不写"建议""可以考虑"。
4. **不复制到别处**：任何设计稿或规格文档需要引用某行时写"见台账 <部件>"，不复制内容。
5. **一行只讲一件事**：一个部件同时改了尺寸和边框，拆两行。

| 宽度三挡块 hover 虚线 | 外层按钮 1px dashed，hover/focus 显示；内层斜面填充用 clip-path，不被边框裁剪 | #480 | 2026-11-09 |
| 栏目右上角图标整组 | 默认 opacity 0；滑入 `.pane-actions`、`:has(:focus-visible)` 或菜单打开时 opacity 1 | #481 | 2026-11-09 |
| 大纲按钮位置（第九批） | `right: 4px`，右缘与栏目右侧按钮区右缘对齐（取代「距右缘 28px」行） | #482 | 2026-11-09 |
| 状态栏 peek（第九批） | 隐藏/沉浸态浮现时 `position: fixed` 覆盖内容，不占流式高度 | #484 | 2026-11-09 |
| 视频右侧按钮尺寸 | 命中盒 38×38、图标盒 24×24、绘制 22×22，水平垂直居中 | #486 | 2026-11-09 |
| 快捷键图标 | 圆角键盘外框 + 两排键帽 + 空格键 | #486 | 2026-11-09 |
| 画面图标 | 图片框构图（山与太阳），弃滑杆 | #486 | 2026-11-09 |
| 倍速菜单表盘 | 16px 指针表盘；1.0× 指 12 点位，角度 `clamp(log2(rate)×60, ±60)` | #487 | 2026-11-09 |
| 折叠三角（第九批） | 20×20；默认透明，左侧 25% 召唤区 / hover / focus / 已折叠时显示 | #488 | 2026-11-09 |
| 工具条归属（第十批） | MD 编辑态移除块工具条；HTML 文字节点/选区用横向文字条，非文字区块用 AI/背景/边框/删除 | #491 | 2026-11-09 |
| 全角斜杠与顿号 | 原样插入，不再归一为 `/`、不触发斜杠命令（仅 `，` 归一） | #492 | 2026-11-09 |
| 媒体播放器按格隔离 | 状态按 `paneId` 持有源与可见性，每格独立 `VideoPlayer` | #493 | 2026-11-09 |
| 视频全屏图标 | 自绘 22px，与画中画同线宽；隐藏 ArtPlayer 原生全屏控件 | #494 | 2026-11-09 |
| 打开文件过滤 | 文档含 `sh/bash/zsh/fish/ps1`，图片含 `heif/heic`，新增音频过滤 | #495 | 2026-11-09 |
| 栏目刷新 | 「更多操作」增加刷新，`open_file_direct` 后复用 `openFile` 更新已有页签 | #496 | 2026-11-09 |
| 手柄菜单宽度 | 新建/转换菜单统一 176px（原 264 的 2/3）；颜色面板 168px | #497 | 2026-11-09 |
| 折叠三角显隐（第十批） | 召唤区内只显示指针所在行；预览态标题 hover/已折叠时显示 | #498 | 2026-11-09 |
| 表格竖分割线 | 编辑态/预览态 `border-right: 1px`，颜色为外框 45% 透明；末列不画 | #499 | 2026-11-09 |
| 选区轮盘 | 根环 30–86、二层 92–122、三层 126–152、颜色内 90–106 / 外 111–127；缝隙 0.35°、格宽 15°、标签半径 60；展开后一二层 0.7 | #507/#510 | 2026-11-10 |
| 轮盘圆心底色 | 实色 color-mix(accent 24%, surface)；激活态 accent 实色；三级时二层 0.8 | #535 | 2026-11-10 |
| macOS 红黄绿灯簇宽度 → 页签条避让保留区 | 本机实测三枚 14px 按钮、间距 9px、左起 9px（簇右缘 69px）；保留区 78px（含 9px 右余量），仅最左上格页签条避让 | #672 | 2026-11-12 |
| 单元格手柄圆角 3px | 表格单元格手柄 border-radius 固定 3px（16×16 小控件，脱离 6px 全局档；§3 微调档存量条款的单点豁免） | #739 | 2026-11-13 |
| 图片工具条「添加描述」图标 | 新图标 `ImageCaptionOutlined`（图片框 + 说明行）取代 `TextEditOutlined`；采纳 | batch19 A-7.4 / #840 | 2026-11-15 |
| 搜索徽标「回车」图标 | 新图标「键帽回车」：圆角键帽（2px 圆角）+ 返回箭头（水平线 + 向下折角箭头），24×24 viewBox、笔画 1.7、14px 密集档、`currentColor`；取代裸文本「回车」，可访问名「回车」 | editor-surface-batch22 / #1055 | 2026-11-18 |
| 媒体解析失败占位 | `.cm-media-placeholder`：虚线框（`--app-border` / `--radius-4`）+ 斜体次要文字（`--app-text-2`）+ 原路径 `[图片: path]`/`[视频: path]`；无图标、不模仿裂图，明确「读不到」 | #903 | 2026-11-18 |
| 搜索浮窗顶栏 | 顶栏含标题「搜索和替换」；关闭按钮位于顶栏最右侧，不排在视图切换图标之后 | editor-surface-batch23 / #1054 | 2026-11-18 |
| 大纲插入位置指示条 | 拖动大纲时渲染插入位置指示条（落点指示条，随指针移动，松手消失），取代仅 ghost | editor-surface-batch23 / #1050 | 2026-11-18 |
| 日期时间选择面板 | 单一 popover 面板内同时完成日期与时间选择（月历网格 + 时分步进），提交 `YYYY-MM-DDTHH:mm` | editor-surface-batch23 / #1044 | 2026-11-18 |
| 日期时间面板尺寸 | 面板 min-width 248px、日格 24×24、头部 / 格子圆角取 `--radius-4`，浮层圆角 `--radius-8`；月历周一为首列，时分按钮不作 Tab 停靠点 | editor-surface-batch23 / #1044 | 2026-11-18 |
| 页签标题最大显示宽度 | 120px（容差 ±2px）：短名按实际长度、超出用省略号；页签条相邻间距保持 32px 不动 | tab-title-info-surface / #1104 | 2026-11-18 |
| 页签名信息窗 | 外壳改为 8px 圆角矩形（`--radius-8`），宽度固定 320px（`--tab-info-width`，窄窗按 `100vw - 16px` 钳制）；文件名换行显示完整名 | tab-title-info-surface / #1104 | 2026-11-18 |
| 搜索浮窗控件密度 | 输入框 / 替换按钮 / 顶栏统一 `--sf-ctrl-height: 27px`（spec §7.1），顶栏与文件卡片悬浮窗同高；关闭图标改用 `close` 键，与悬浮窗同一套 | search-replace-refine / #1116 | 2026-11-19 |

- 2026-11-16 · doc-property-panel · 标签色板 10 色（靛蓝/青碧/琥珀/玫红/竹绿/天青/紫罗兰/赭石/石板/藤黄，亮暗各三值）誊写入 spec §6；分配规则 FNV-1a(name) % 10、同名同色、不可手工改色（来源：定稿原型 v13 PALETTE）
  | 文档属性 AB 切换图标 | 新增概念 `docPropertyVariant`（spec §2.3）：外框 + 中缝，左右各两条横线表示一行条 / 双列；标题栏密集工具条档 14px、笔画 1.7 | document-properties-inline / #1129 | 2026-11-19 |
  | 文档属性 footer | A 底部 footer 左托管日期 + 右「N 个字段」同行；B 同一 footer 行右侧托管日期；字号 11px（spec §7.2），锁图标 14px，缺失日期键不渲染空壳 | document-properties-inline / #1129 | 2026-11-19 |
  | 页签收紧 | 页签条相邻间距保持 32px 不动（用户第一轮已裁定）；单个页签内标题右缘到关闭按钮左缘 10px → 6px（去掉 `ml-1`）；信息窗宽度 320px → 256px（spec §7.4）；复制路径 / 复制文件两图标移到文件名节点之后、颜色降为 `--app-text-3` 弱化档 | shell-preview-refine / #1138 | 2026-11-19 |
  | 文档属性 L/T 切换图标 | 取代台账「文档属性 AB 切换图标」行：`docPropertyVariant` 改为双形态对比——左半三条等宽横条（L 一行条）+ 右半外框 + 中缝 + 横缝构成的两列网格（T 精排双列）；仅展示语义改 L/T，存储值仍 `A`/`B`、`displayStyle` 仍 `list`/`dual` 不变 | doc-property-restore / #1163 | 2026-11-19 |
  | 状态栏底边热区 | 高度 8px → 16px（设计系统 §3 `--space-16`，与顶部沉浸热区同档）；主窗口隐藏态指针进入立即显现、移出立即隐藏（去掉 500ms 计时，对齐卡片动作行），沉浸态保留 500ms 停留 | #1150 | 2026-11-20 |
  | 页签最小宽度保底 | `--tab-min-width: 96px`（spec §7.5）：页签弹性等比伸缩的下限，取代「页签标题最大显示宽度 120px」行；低于保底后页签条横向滚动，标题仍以省略号收尾 | shell-tabs-surface / #1180 | 2026-11-20 |
  | 信息窗复制图标 | `copyPath` 改为「文件夹 + 斜杠」路径语义（弃原双矩形构图，与 `copy` 复制选区区分）；新增 `copyFile`「文档 + 向右上箭头」文件语义；两图形不复用同一构图，颜色沿用 `--app-text-3` 弱化档 | shell-tabs-surface / #1181 | 2026-11-20 |
  | 信息窗复制成功提示 | 由路径后行内文本改为悬浮 toast：锚定触发按钮、圆角胶囊（`--radius-full`）、约 2000ms 自动消失、`pointer-events: none`；底色取 `--app-text-strong`、文字 `--app-surface`（反色胶囊，三主题皆可读） | shell-tabs-surface / #1181 | 2026-11-20 |
  | 页签条尾部空白 | `--tab-strip-tail: 24px`（spec §7.5）：页签弹性铺满后仍在尾部保留空白，承载空白处拖窗与双击切全屏；取代「flex 页签吃满整条」的实现 | shell-tabs-surface / #1180 | 2026-11-20 |
  | 文档属性块间距与预览列对齐 | 属性块下方间距 = 一个正文行高（`--type-line` × 正文字号），由布局 margin 提供、不依赖可被删除的文档空行；编辑态间距落在卡片 `.dpb-panel` 的 margin 上（宿主自身 margin 不被 CM6 高度图计入，会使 `posAtCoords` 偏移）；预览块容器与 `.preview-content` 同 max-width / 同横向内距，卡片边缘与正文段落同轴 | surface-refine-1120 / #1227 | 2026-11-20 |
  | 文档属性 L/T 切换图标换形 | 取代台账「文档属性 L/T 切换图标」行的图形：L 改为三条左对齐不等长横线（6 / 4.5 / 3，行条），T 改为两个并排竖栏矩形（各 3×13、间距 2.5，双列卡）；去掉原 L 的等宽三线与 T 的外框 + 中缝 + 横缝网格。`parts` 两段结构、`label`、title / aria-label、存储值 `A`/`B` 均不变 | surface-refine-1120 / #1228 | 2026-11-20 |
  | 页签不伸展 + 最大宽度上限 | 页签改 `flex: 0 1 auto` 不伸展、宽度按内容自适应；新增 `--tab-max-width: var(--tab-info-width)`（256px）上限；保底改 `min(96px, max-content)`，短名按实际宽度、不被撑到 96px；取代 #1180 的 flex-grow 铺满口径（尾部 `--tab-strip-tail` 保留） | #1231 | 2026-11-20 |
  | 文档属性 L/T 切换图标按当前态显形 | 取代台账「文档属性 L/T 切换图标换形」行的静态双面板对比口径：切换按钮改为按当前形态只画对应单形态图形——A 态仅 L 三横线、B 态仅 T 双竖栏；`parts` 两段结构保留，由 `Icon` 的 `part` 选择器取用（缺省仍渲染全部段）；`label`、title / aria-label、存储值 `A`/`B` 不变 | #1242 | 2026-11-20 |
  | 文档属性日期选择器 | 日期与日期时间共用自绘面板（日期模式无时分）；面板宽 300px、格子 32px、翻页/步进按钮 28px、间距 8px（spec §7.6）；标题「年」「月」可点切换年列表/月网格，底部「今天」；日期时间展示 `YYYY-MM-DD HH:mm`（秒为 00 省略，不显示毫秒/时区） | doc-property-refine-1121 / #1259 | 2026-11-21 |
  | 文档属性 L/T 切换图标（L/T 字形） | 取代台账「按当前态显形」的双栏口径：A 态 = L 形（左侧竖笔 + 底横向右伸出），B 态 = T 形（顶横左右伸出 + 居中竖笔）；仍按当前形态只画单形态，`parts` 两段 + `part` 选择器、label、title/aria-label、存储值 `A`/`B` 均不变 | doc-property-refine-1121 / #1260 | 2026-11-21 |
  | 文档属性全选按钮 | 「全选/反选」按钮前置 `selectAll` 图标（方框 + 勾，与纯勾 check 区分，14px、描边 1.7）；文案二态不变 | doc-property-refine-1121 / #1260 | 2026-11-21 |
  | 文档属性 footer 与折叠条 | 两态 footer 统一为「计数在左、日期在右」且计数恒显示；计数左缘对齐字段类型图标（B 越过 16px 手柄列）；锁图标 12px、日期与计数默认 0.72 不透明度、悬停恢复；折叠态整条 0.35 不透明度、滑入/聚焦恢复（只改透明度） | doc-property-refine-1121 / #1260 | 2026-11-21 |
  | 文档属性字段行 | 行内不再渲染类型文字（类型仅图标 + title）；类型图标/字段名/值垂直居中；文本类值输入填满本行（数字等特殊格式保留内在宽度）；字段名/值字号 `1em` 跟随正文（面板标题固定 17px）；行高 `2em`；删除叉号默认 opacity 0，行悬停/聚焦/选中显现 | doc-property-refine-1121 / #1261 | 2026-11-21 |
  | 文档属性时分步进器 | 时分步进按钮从输入框两侧横排 28px 改为输入框右侧竖排 14×13，输入框 40px；时/分两组之间仅隔冒号（实测输入框间距 76px→32px），修正「时分隔得太远」；翻页按钮仍 28px | doc-property-acceptance / O2 | 2026-11-21 |
  | 文档属性标签列上限 | 新增 `--dpb-label-max-width: 16em`（spec §7.2）：B 标签列改 `minmax(0, max-content)` 并加该上限，长名在 cap 内完整、超 cap 才省略号，值列 `minmax(0,1fr)` 让位；A 胶囊 `.dpb-k` 同上限、`.dpb-v` 改 `min-width: 0`；列间不画竖线 | doc-property-acceptance-2 / O1 | 2026-11-21 |
  | 文档属性折叠条全透明 | 取代台账「文档属性 footer 与折叠条」行的折叠透明度：`--dpb-collapsed-opacity` 由 0.35 改为 0（spec §7.2），折叠态完全透明、悬停 / 聚焦恢复 1，只改透明度不改高度 | doc-property-acceptance-2 / O4 | 2026-11-21 |
  | 表格块图标=网格语义 | 表格块手柄与块菜单图标弃 `TableChartOutlined`（图表语义），改用本仓自有网格 SVG 条目；笔画与尺寸按 spec §2 收敛（≤6 笔画、14/18/24 档） | editor-interaction-batch2 / #1348 | 2026-11-22 |
  | 引用块图标统一 | 引用块在手柄、块菜单与命令映射中统一为 `FormatQuoteOutlined`，弃用 `ReferenceOutlined` 混用；旧条目保留注册但不再被引用语义消费 | editor-interaction-batch2 / #1348 | 2026-11-22 |
  | 编辑器图标渲染尺寸 | 全局 `ICON_SIZE_PX` 20px→18px，回归 spec §2.1 常规档；20px 为 #133「菜单放大一档」搭车值、无台账授权，本行作废该放大 | editor-interaction-batch2 / #1348 | 2026-11-22 |
  | 菜单/浮窗阴影 token 化 + 两级圆角 | 5 档 `--shadow-*`（menu/panel/dialog/card/button）入 spec §5，暗色同几何 alpha ×3 上限 0.6、`.warm` 沿用亮值；菜单行 `--radius-6` / 面板 `--radius-12` | editor-batch3-lowcost D3/D4 / #1361 | 2026-11-22 |
  | 有序列表图标统一 | `OrderListOutlined` 弃用手绘「三条横线 + 三个相同小方块」（与无序同形），改用 `ui/icons` 的 `ordered` 编号字形（描边 1.7）；手柄 / 块菜单 / 斜杠菜单 / 转换网格同源；旧条目保留注册但不再被引用语义消费 | #1433 | 2026-11-24 |
  | 裁剪指针独立于缩放指针 | 裁剪框 8 个控制点改用自定义 SVG 指针（24×24、热点居中、白描边 + 黑括号：角为单 L、边为两端 L），不再复用图片缩放的 `ew/ns/nesw/nwse-resize` 双箭头；两种拖拽（改比例 vs 改裁剪）手感可辨 | #1453 复测 | 2026-11-25 |
  | 裁剪指针字形定稿 | 2026-11-25 首行的「角单 L / 边两端 L」按用户示例修订：8 个控制点统一为单一「裁剪角」字形（直角括号，垂直臂向上、水平臂向左，顶点为热点 15,15；白描边黑主色 24×24），方向由控制点位置传达 | #1456 复测 | 2026-11-25 |
  | 裁剪指针分角/边两族 | 2026-11-25 第二行按用户两张示例修订：四角 = 直角括号各自朝向（nw=⌜ ne=⌝ se=﹂ sw=⌞，顶点为热点）；四边 = 「⊥」形（与边平行粗条 + 指向框内短杆，条中点为热点），逐边自旋转 | #1456 复测 | 2026-11-25 |
| 裁剪边柄短杆指向框外 | 「⊥」形短杆由指向框内修订为指向框外（e→右 w→左 n→上 s→下），热点仍在粗条中点；用户裁定 | #1456 复测 / PR #1467 | 2026-11-25 |
| 裁剪四角标识定稿 | 四角标识弃 `CropOutlined`，改用用户示例的粗直角括号字形（20×20、描边 2.5、方帽，逐角朝向开口朝框内：nw=⌜ ne=⌝ se=﹂ sw=⌞），data-icon=CropCorner | #1456 复测 / PR | 2026-11-25 |
| 关爱界面缩放档 | UI 缩放三档 0.9 / 1.0 / 1.2（spec §4.1），走容器级 `zoom`，只作用于显式列举的 chrome 容器（顶栏 / 状态栏 / 设置场景），不触及正文；浮动菜单与 popover 暂不在范围内 | pane-presets-v1 / #1583 | 2026-11-26 |
| 熟练模式 chrome 显隐 | hardcore 无热区，`Cmd+Shift+U` 临时显现、3 秒空闲或 Esc 收起，顶部保留 1px 提示线（`--app-border`）；`readingMode` 优先，切换不重建 EditorView（spec §7.7） | pane-presets-v1 / #1583 | 2026-11-26 |
| 熟练模式覆盖扩展 | `paneMode` 三档扩到全部常驻 chrome（顶栏 / 状态栏 / 阅读轨 / 栏目头按钮 / 悬停预览）；hardcore 下 `Cmd+Shift+U` 一并临时显现、无悬停热区，瞬态浮层（选区胶囊 / AI 气泡 / 撤销条 / 捕获浮层 / 命令面板 / 快捷键帮助 / 右键菜单）显式排除；阅读轨档内覆盖走会话内呈现态、不写穿（spec §7.7） | pane-modes-coverage-v1 / 用户 2026-11-27 反馈 | 2026-11-27 |
| 关爱缩放档数值可调 | `paneScale` 档内倍率作为数据面 `care-scale`（DS-10）暴露：默认 0.9/1.0/1.2 保留，`scale` ∈ [0.8,1.5] 步长 0.05 归整后校验；消费端改 `--pane-scale-factor`，#1606 白名单容器清单不变（spec §4.1） | pane-tuning-values-v1 / 用户 2026-11-27 确认 | 2026-11-27 |
| 窗格模式数值可调 | `paneMode` 档内参数作为数据面 `pane-modes`（DS-11）暴露：热区默认 16px ∈ [12,24]、临时显现默认 3000ms ∈ [1000,10000]（0 仅非 hardcore）、提示线默认 1px ∈ [0,2]；机制不变，仅参数可调（spec §7.7） | pane-tuning-values-v1 / 用户 2026-11-27 确认 | 2026-11-27 |
| 图标纪检高频 18px 裁决（批次） | 11 个高频 18px 图标逐个对照 spec §2.1（24 网格 / ≤6 笔画 / 尺寸档）、§2.2（`fill="currentColor"`，描边写 `fill="none"` + `stroke-width 1.7`，禁止内联一次性 SVG）、§2.4（可逆动作成对）后**全部维持现状**：无面/线混用、无第四档尺寸、无单向孤儿；明细见本行下方表 | ui-quality-primitives-v1 / 2.5 / #1711 | 2026-11-28 |
| 信息窗复制图标弱化档 | 新增 `--app-text-4`（spec §6 文本弱化档）：信息窗复制路径 / 复制文件两图标默认色由 `--app-text-3` 降为该档，hover 提亮到 `--app-text`；该档仅用于低干扰辅助图标静息态，不用于任何文本；标题与路径保持左对齐 | editor-surface-batch24 / #1856 | 2026-11-30 |
| 画面按钮图标定案 | 取代台账「画面图标（#486）：图片框构图（山与太阳）」行：控制条「画面」按钮改用「显示器 + 播放三角」（外框 + 底座 + 三角，单 `s` path，§2.1 安全区 / ≤6 笔画）；新增 `visual` 概念键，与 `video` 文件类型图标（外框 + 三角）不同构图、不复用 path；两套图标源 + e2e mock 三处同步 | editor-surface-batch24 / #1857 | 2026-11-30 |
| 页签同比例收缩 | #1843 在固定上限模型上补「变窄时同比例收缩」：页签 `flex: 0 1 auto` + `min-width: 0` + `flex-shrink: 1`，移除 `calc-size(max-content, min(...))` 保底（WebKit 不支持），`--tab-min-width` 不再作收缩下限；短名按内容实际宽度、长名以 `--tab-max-width` 为上限并省略号收尾，全部页签在窗格变窄时按同一比例连续收缩 | #1843 | 2026-12-02 |
| 媒体表面默认固定暗色 | 音视频播放器的媒体表面（画面底色、底栏、控制条、菜单与 body 浮层）默认放入暗色 token 作用域（`data-media-theme="dark"`，复用 `.dark` 同一份暗色词表，不新增色值），另给「跟随应用主题」档恢复原行为；`tokens.css` 暗色块选择器由 `.dark` 扩为 `.dark, [data-media-theme="dark"]` | media-player-theme-switch / #1973 | 2026-12-02 |
| 表格边界 pin 与列宽 | 边界插入改 Quiet 式 pin（列 15×16→22×24、行 19×15→24×22，悬停 2px 主色插入线，点击在边界直插，不再弹气泡）；列宽拖拽只在相邻两列间此消彼长、总宽固定、最小 50px、隐藏注释行 `<!-- table-widths: … -->` 持久化；删除走整列/整行选区 + 删除入口 | table-interaction-refine / #2099 | 2026-12-04 |
| 表格单元格工具条 | 选中单元格/整行/整列后浮动工具条：B/I/S/U/`</>`/ƒx/T/≡ + 删除；B/I/S/U 写 markdown 行内标记、ƒx 写 `$…$`、T 写 `mdb-color-*` span、≡ 写分隔行对齐；删除仅整行/整列 | table-toolbar-complete / #2099 后续 | 2026-12-05 |
| 表格边界 pin 与列宽 v2 | pin 改 20×20 主色圆形 +（hover 24×24），2px 主色插入线贯穿边界；resize 热区 hover 2px 主色高亮；行纵向居中；整表宽度对齐正文列 | table-interaction-v2 / #2151 | 2026-12-05 |

**图标纪检 18px 高频裁决明细（11 行，spec §2.1 / §2.2 / §2.4）**

| 图标 | 18px 用量 | 形态 | 判定 | 依据 |
|---|---|---|---|---|
| `close` | 12 | 面形（fill） | 保持 | §2.2 契约；`pin`↔`pinOff` 类成对规则不适用（单向关闭） |
| `check` | 5 | 面形 | 保持 | §2.2；与 `selectAll`（方框 + 勾）语义已区分，未混用 |
| `sparkle` | 3 | 面形 | 保持 | §2.2；AI 语义专用，无同义并行图标 |
| `search` | 3 | 面形 | 保持 | §2.2；放大/缩小另用 `zoomIn`/`zoomOut`，语义不重叠 |
| `settings` | 3 | 面形 | 保持 | §2.2；与 `tune`（存量孤儿）不并存于消费端，无二选一歧义 |
| `more` | 2 | 面形 | 保持 | §2.2；三点横向，与其他省略语义无冲突 |
| `text` | 2 | 面形 | 保持 | §2.2；`--type-text` 类型色另由语义色承载，图标本身不写死颜色 |
| `folder` | 2 | 面形 | 保持 | §2.2；`copyPath`（文件夹 + 斜杠）保持可区分 |
| `zoomIn` | 1 | 面形 | 保持 | §2.2；与 `zoomOut` 成对（§2.4 可逆动作成对） |
| `zoomOut` | 1 | 面形 | 保持 | §2.2；与 `zoomIn` 成对 |
| `eye` | 1 | 面形 | 保持 | §2.2；与 `eyeOff` 成对（§2.4） |
| 窗格图片控制条（#2112） | — | 新增部件 | 独立图片页签查看器顶部居中悬浮条：6 控件（− / 百分比 / + / 左旋 / 右旋 / 复位），容器 `position:absolute; top:0` 常驻视口顶（不随图片滚动），水平对齐图片中心；静止 `opacity:0.9`、hover/focus-within 为 1；按钮高 `--sf-ctrl-height`（§7.1）、图标 14px 密集档（§2.1/§2.2）、容器阴影 `--shadow-panel`（§5）、圆角 `--radius-12`（§5）；百分比读数可点 = 复位 |
| `RotateLeftOutlined` | 1 | 面形 | 新增 | §2.1/§2.2；与 `RotateOutlined`（右旋）成对（§2.4 可逆动作成对），24×24 viewBox、等效笔画 1.7、密集档 14px |
| 窗格图片控制条显隐（#2112 修订） | — | 新增部件 | 顶部居中浮层默认 `opacity:0`（淡出）；指针进入热区/条为 0.9、条上 hover 为 1.0、移出回 0；过渡 200ms；淡出态不关 `pointer-events`（#1603 教训）；`focus-within` 保持显示。细化同日「窗格图片控制条」行的透明度语义 |
| 缩略图抽屉（image-viewer-browse D5） | — | 新增部件 | 底部浮层 `position:absolute; left/right/bottom:0`（不占布局高度），`max-height:40vh` 内部滚动；网格 `repeat(auto-fill, <尺寸>px)`，单元格 = 滑块值 96–240（缺省 132，`localStorage["biaoyue:image-thumb-size"]` 持久化，读取夹取）；文件名下方单行省略；当前项 `--app-accent-soft` 底 + `--app-accent` 边；`loading="lazy"` + `scrollIntoView({block:"nearest"})`；阴影 `--shadow-panel`（§5）、圆角 `--radius-12`（§5）；`T` 开关、双击切图、`Esc` 先关抽屉再退全屏 |
| 缩略图尺寸条（#2167 修订） | — | 修订部件 | 「尺寸」文字换 14px 图标 `ThumbSizeOutlined`（方框 + 对角双箭头）；滑块默认 `opacity:0.2`、hover 尺寸条为 1（透明度挂滑块，过渡 150ms）；现行抽屉形态：`max-height:100%`、尺寸条固定底部 28px |
| 缩略图尺寸条图标与宽度（#2169 修订） | — | 修订部件 | 图标由 `ThumbSizeOutlined`（方框 + 对角双箭头）改为 14px 面形放大镜 `SearchOutlined`（圆环 + 向右下手柄，与 `ui/icons` 的 search 同源）；滑块固定宽 100px（不再 `flex:1` 撑满），整条内容水平居中 |
| 字段类型图标集（doc-property-field-types） | — | 新增部件 | 字段类型选择区 / 类型菜单 11 个图标 `calendar` / `fieldNumber` / `fieldSelect` / `fieldMultiselect` / `fieldCheckbox` / `fieldSwitch` / `fieldTags` / `fieldUrl` / `fieldPhone` / `fieldEmail` / `fieldList`；24×24 viewBox、描边 1.7、密集档 14px，经 `src/ui/icons.ts` 注册表渲染；文本 / 文件和媒体 / 日期时间复用既有 `text` / `file` / `clock`，不新增同义图标 |
| 字段行密度（#2280） | 类型图标 18px、字段名/值 0.92em；A/B 一致，行高/列宽不回流 | 修订部件 | 2026-12-07 |
| 数字字段图标换 123 字形（#2292） | — | 修订部件 | `fieldNumber` 由斜杠+四竖换为「1/2/3」字形；24×24 viewBox、等效笔画 1.7、≤6 笔画；来源 doc-property-feedback-1208 / #2292 |
| 文件和媒体字段附件图标（#2292） | — | 新增部件 | 新增 `attachment`（回形针）概念，`file` 类型图标由 `file` 改为 `attachment`；24×24 viewBox、等效笔画 1.7、密集档 14px，经 `src/ui/icons.ts` 注册表渲染；来源 doc-property-feedback-1208 / #2292 |
| 日期面板 v3（#2293） | — | 修订部件 | 面板宽改为内容宽（日历 7 列 + 4px 间距 + 76px 滚轮 + 20px 内距，不再固定 300px）；滚轮高 = 7×cell + 66px，底缘与 footer 按钮底缘齐；footer 内嵌日历列，「清除」左缘对齐首列、「今天」右缘对齐末列；删除底部提示；来源 doc-property-feedback-1208 / #2293 |
| 胶囊滑出与圆角（#2297） | — | 修订部件 | 标签/多选关闭按钮默认 width/margin 0、opacity 0，hover/focus 展开 14px 并撑开胶囊；标签/多选/单选胶囊与 picker 圆角改 `--radius-8`；picker 高度收至 1px 内距 + line-height 1.2；来源 doc-property-feedback-1208 / #2297 |
| 移除 fieldCheckbox 图标（#2292） | — | 删除部件 | 复选框类型已取消，`fieldCheckbox` 图标无消费方；从 ICONS / icons.default.json / tauri mock 同步删除；文件和媒体改用 `attachment`；来源 doc-property-feedback-1208 / #2292 |
| 预览态内嵌视频宽度拖拽手柄（#2456） | 媒体播放器 | 新增部件 | 预览态 `.preview-media-slot` 右侧出 10×10 主色圆形把手（`ew-resize`），几何/配色与编辑态 `.cm-image-handle[data-handle="e"]` 逐字一致（`right:-5px`、`--app-accent`、`--app-surface` 描边）；挂在 slot 层（z-index 41）以压住播放器覆盖层（z-index 40）；拖拽写回既有 `{width=…}`，不新增视觉档 | editor-surface-feedback-1211 / #2456 |
| 文档属性 B 精排标题栏高度减半（#2877） | — | 修订部件 | B 精排标题栏 `.dpb-b-head` 高度取 `--dpb-head-height: 18px`（改前实测约 36px 的一半）；折叠三角/更多按钮热区收至 16px 高保持可点，标题单行 `line-height: 1` 不裁剪；A 一行条形态不变；来源 editor-feedback-1219 / #2877 |
| pptx 全屏演示（#2925） | — | 修订部件 | 演示态不渲染底部工具条（上一页/页码/下一页/退出），只呈现幻灯片；键盘（←/→/PageUp/PageDown/Space/Enter）与点击舞台驱动翻页，Esc 退出；翻页首尾循环（末页下一页回首页、首页上一页跳末页），Home/End 直达首/末；解析并播放 `<p:timing>` 入场动画（出现/淡入/飞入/擦除/缩放），动画未播完时「下一页」先推进步骤；仅作用 pptx 演示，不改 Markdown 演示条款；来源 viewer-feedback-1221 / #2925 |
| 只读查看器加载态（#2925） | — | 修订部件 | PPTX/DOCX 打开不出现整页「正在读取…」文字态，查看器容器常驻、首屏直接呈现（解析/渲染并行或缓存）；HTML 预览保留静态骨架占位但去 `animate-pulse` 脉冲；图片加载期保留上一帧/占位、解码完成直接替换，无淡入淡出；来源 viewer-feedback-1221 / #2925 |
| excalidraw 只读画布（#2925） | — | 修订部件 | 取消 `.excalidraw-viewport` 的 `overflow: hidden` 与 `.excalidraw-svg` 的 `max-height: 70vh` 对缩放内容的截断；缩放/平移后画布按放大尺寸撑开布局，页面可滚动看到全部内容；保留 ViewerZoom 通道与拖拽平移、reset 重置；来源 viewer-feedback-1221 / #2925 |
| pptx 支持矩阵占位（format-fidelity-b） | — | 新增部件 | PPTX 不支持 / 未解析元素在原位置显示可见占位卡 + 聚合诊断（元素类型可辨识、不静默丢失或降级成纯文本），不改变既有布局几何；来源 format-fidelity-b / #2976 |
| excalidraw 支持矩阵占位（format-fidelity-b） | — | 新增部件 | EXCALIDRAW 未知 / 不支持元素原位显示可见占位卡 + 聚合告警；删除标记元素过滤；支持矩阵与降级路径见 format-fidelity-b design D6；来源 format-fidelity-b / #2976 |
| HTML 预览加载态（#2997） | html-preview-loading | 修订部件 | 加载骨架由纯色块改为可见加载态：居中 16px spinner（2px 边框、顶色 `--app-accent`、其余 `--app-border`）+ 文案「正在加载 HTML 预览…」（`--fs-12` / `--app-text-2`），间距 `--space-8`、底 `--app-sunken`；容器 `role="status"` + `aria-live="polite"`，去 `aria-hidden`；数值见 spec §7.11；来源 #2997 |
| 浏览器选区证据卡入口（browser-agent-evidence-6a） | — | 新增部件 | 浏览器页签选区浮层内提供存为证据卡入口 `[data-browser-evidence-save]`（复用既有 sink 弹层豁免保持可交互；选区空 / 切换页签 / 关闭后无残留）；按钮圆角 `--radius-8`、内距 `--space-8`、字号 `--fs-12`、文字 `--app-text-2`，hover 底 `--app-sunken`；页面证据卡列表项卡片底 `--app-surface`、边 `--app-border`、选中强调 `--app-accent` 边，区块间隔 `--space-8`；引用块 `> ` 行文字 `--app-text-2`；边栏宽度沿用 `--agent-sidebar-width`（§7.9）；来源 browser-agent-evidence-6a / 3015 |
| 浏览器任务面板（browser-agent-evidence-6a） | — | 新增部件 | 右侧 Agent 边栏内浏览器任务面板 `[data-browser-task-panel]`：任务列表 + 步骤日志展开 + 取消按钮 `[data-browser-task-cancel]`，无自动重放按钮；面板底 `--app-surface`、分隔线 `--app-border`、步骤日志区底 `--app-sunken`、取消按钮强调 `--app-accent`，圆角 `--radius-8`、区块间隔 `--space-8` / `--space-16`、正文 `--app-text`、次级文字 `--app-text-2`、步骤字号 `--fs-12`，宽度沿用 `--agent-sidebar-width`（§7.9）；空态显示 1 条文案，关闭后节点 0 残留；来源 browser-agent-evidence-6a / 3015 |
| 浏览器动作确认卡（browser-agent-actions-6b） | — | 新增部件 | 右侧 Agent 边栏待确认动作卡 `[data-browser-confirm-card]`：展示动作名 / 目标 selector / 目标文本 / 目标 URL / 数据外发摘要 + 确认 `[data-browser-confirm-ok]` / 拒绝 `[data-browser-confirm-cancel]`；`download` 另含目的地控件 `[data-browser-confirm-destination]`（默认 `downloads`，可选 `inbox`）；卡片底 `--app-surface`、边 `--app-border`、强调 `--app-accent`、次级文字 `--app-text-2` / `--app-text-3`、正文 `--app-text`、摘要区底 `--app-sunken`，圆角 `--radius-8`、间距 `--space-8` / `--space-16`、字号 `--fs-12`，宽度沿用 `--agent-sidebar-width`（§7.9）；Esc 先关闭确认卡；确认 / 拒绝后节点 0 残留；来源 browser-agent-actions-6b / 3063 |
| 浏览器下载完成通知（browser-agent-actions-6b） | — | 新增部件 | 下载完成通知 `[data-testid="app-notice"]` 在 docx / xlsx / pptx 成功时追加 `[data-app-notice-action]`「用标月打开」按钮：按钮底 `--app-accent`、文字 `--app-on-accent`、圆角 `--radius-8`、内距 `--space-8`、字号 `--fs-12`；通知本体沿用既有 `app-notice`（`--app-surface` / `--app-border-strong` / `--app-text-2`）；其它扩展名或失败不显示按钮；来源 browser-agent-actions-6b / 3063 |
| ⌘P 插件命令确认卡（plugin-invocation/1.3） | — | 新增部件 | ⌘P 面板内 host 型插件命令执行前的确认浮层 `[data-quick-confirm-card]`（命令名 + 插件名 + 确认文本 + 确认/取消）：底 `--app-bg`、边 `--app-border`、圆角 `--radius-12`、阴影 `--shadow-dialog`（对话框档，区别于面板 `--shadow-panel`）、强调按钮 `--app-accent-fill` + `--app-on-accent`；固定宽度 420px（沿用 `BrowserSettingsPanel` 既有同值，非新刻度）、层级 `z-[80]`（在 ⌘P 面板 `z-[70]` 之上，既有 Tailwind 任意值口径）；Esc 先关确认卡再关面板，取消/确认后节点 0 残留；来源 plugin-invocation / #3096 |
| ⌘P 全局命令面板（plugin-invocation/2.4） | — | 新增部件 | 设置→扩展详情的贡献条目「试用」对 host 型命令直接经统一注册表执行 1 次（`executeCommand(hostCommand, {})`），对 skill 型打开右侧 Agent 边栏进入技能回合；沿用 ⌘P 面板与键位派发同一执行入口，不新增第二执行路径；来源 plugin-invocation / #3102 |
| 插件贡献清单（plugin-invocation/2.4） | — | 新增部件 | 设置→扩展详情「已启用贡献」清单 `[data-testid="extension-contributions"]`：按包实际声明逐类列出 11 类（命令/技能/菜单/工具条/主题/片段/效果/素材/内容/斜杠/选区），未声明类型不出现、空贡献显示空态；每条附调用示例（⌘P 搜索词 / 菜单路径 / 斜杠输入 / 选区触发等，非空）与可选「试用」按钮 `[data-testid="extension-contribution-try"]`；导入/AI 生成成功后一次性「入口摘要」卡 `[data-testid="extension-entry-summary"]`（关闭后不再自动弹出、无残留横幅）；卸载确认卡类别汇总覆盖全类型，取消卸载不删除扩展文件；来源 plugin-invocation / #3102 |
| excalidraw 编辑入口（excalidraw-editor） | — | 新增部件 | 只读视图上的「编辑」入口 `[data-testid="excalidraw-edit-entry"]`：按钮高 `--sf-ctrl-height`（§7.1，27px）、圆角 `--radius-8`（§5）、内距 `--space-8`（§3）、字号 `--fs-12`（§4）、文字 `--app-text`、底 `--app-surface`、边 `--app-border`；点击后动态加载官方编辑引擎（独立 chunk），编辑态宿主底 `--app-surface`、与应用亮 / 暗主题同源；退出编辑回只读预览；来源 excalidraw-editor / #3161 |
| excalidraw 编辑工具栏（excalidraw-editor） | — | 新增部件 | 编辑态工具条「保存」`[data-testid="excalidraw-save"]` 与「导出 SVG」`[data-testid="excalidraw-export-svg"]` /「导出 PNG」`[data-testid="excalidraw-export-png"]`：按钮高 `--sf-ctrl-height`（§7.1）、圆角 `--radius-8`（§5）、内距 `--space-8`（§3）、字号 `--fs-12`（§4）、文字 `--app-text-2`、底 `--app-surface`、边 `--app-border`、阴影 `--shadow-card`（§5）；工具条容器圆角 `--radius-8`、阴影 `--shadow-card`、底 `--app-surface`；来源 excalidraw-editor / #3161 |
| Markdown 内嵌白板（excalidraw-editor） | — | 新增部件 | 正文内嵌只读白板 `[data-embed-kind="excalidraw"]`：容器圆角 `--radius-8`（§5）、边 `--app-border`、底 `--app-surface`、内距 `--space-8`（§3）、阴影 `--shadow-card`（§5）；块上「编辑白板」入口按钮高 `--sf-ctrl-height`（§7.1）、圆角 `--radius-8`、字号 `--fs-12`（§4）、文字 `--app-text-2`；缺失 / 损坏出可读回退卡（同 `--app-surface` / `--app-border` / `--fs-12` / `--app-text-2`）；不加载编辑引擎 chunk；来源 excalidraw-editor / #3161 |
| pptx 正文页选中态（pptx-real-device-fixes） | — | 新增部件 | 正文滚动流里当前页 `<section data-slide-active="true">`（`.pptx-slide-active`）与右侧缩略图 `.is-active` 同步跟随 activeIndex；正文页选中刻意弱于缩略图：`outline: 0.0625rem solid var(--app-accent-soft)` + `outline-offset: 0.25rem` + `box-shadow: var(--shadow-card)`（缩略图为 `--app-accent` 实边 + `--app-accent-soft` 底）；圆角 `--viewer-radius`；来源真机反馈第 3 轮 D14 |
| pptx 正文页选中态（修订）（pptx-real-device-fixes） | — | 修订部件 | 旧值 `outline: 0.0625rem solid var(--app-accent-soft)` 只有 10% alpha，真机几乎不可见；改为 `outline: 0.125rem solid color-mix(in srgb, var(--app-accent) 45%, transparent)` + `outline-offset: 0.25rem` + `box-shadow: 0 0.25rem 1rem color-mix(in srgb, var(--app-accent) 12%, transparent)`，圆角沿用 `--viewer-radius`；仍弱于缩略图（`--app-accent` 实边 + `--app-accent-soft` 底）；来源真机反馈第 3 轮 D14 |
| pptx 正文页选中态（修订 2）（pptx-real-device-fixes） | — | 修订部件 | 去掉 section 上的 outline 线框与 section 阴影；选中阴影仅落在页面画布 `.pptx-slide-active .pptx-slide-canvas`：`box-shadow: 0 0.375rem 1.25rem color-mix(in srgb, var(--app-text) 14%, transparent), 0 0.5rem 1.75rem color-mix(in srgb, var(--app-accent) 28%, transparent)`（中性柔影+主题色晕，`transition: box-shadow 160ms ease`，token-only）；页码 `.pptx-slide-number` 不参与选中视觉；缩略图 `.is-active` 样式不变；正文点击选中不滚正文（selectSlide），缩略图 rail 按 nearest 自动滚入；来源 pptx-real-device-fixes / 2026-12-26 用户需求对账 |
| pptx 缩略图页码位置（修订）（pptx-real-device-fixes） | — | 修订部件 | 缩略图页码 `.pptx-thumbnail-index` 由缩略图右侧移至左侧（DOM 顺序 index → canvas；flex row 顶左对齐，`text-align:center`、`padding-top:0.1rem`，宽度 `min-width:1.1em`、字号沿用）；`.pptx-thumbnail` 容器/选中边框底色与 `.pptx-thumbnail.is-active .pptx-thumbnail-index`（accent 加粗）不变；来源 pptx-real-device-fixes / 2026-12-27 用户反馈 |
| pptx 正文页选中态（修订 3 · 方案 A）（pptx-real-device-fixes） | — | 修订部件 | 用户选定方案 A「强浮起影」：`.pptx-slide-active .pptx-slide-canvas` 三层阴影——`0 0.25rem 0.5rem color-mix(in srgb, var(--app-text) 18%, transparent)` + `0 1rem 2rem color-mix(in srgb, var(--app-text) 14%, transparent)` + `0 0 2.25rem color-mix(in srgb, var(--app-accent) 40%, transparent)`，`transform: translateY(-0.125rem)`（2px 上浮），`transition: box-shadow 160ms ease, transform 160ms ease`；基础 `.pptx-slide-canvas` 过渡同补 transform；不淡化其他页、页码保持朴素、无标记/线框、缩略图不变；来源 pptx-real-device-fixes / 2026-12-27 |
| pptx 正文页选中态（修订 4 · 对称光晕）（pptx-real-device-fixes） | — | 修订部件 | 取代修订 3 的偏移/上浮三层影：选中画布 `border-radius: var(--viewer-radius-lg)`（12px）+ `box-shadow: 0 0 0.375rem color-mix(in srgb, var(--app-text) 9%, transparent), 0 0 1.125rem color-mix(in srgb, var(--app-accent) 26%, transparent)`（零偏移对称，无 translateY）；基础画布过渡回 `box-shadow 160ms ease`；`.pptx-slides` 四边 padding `1rem 1rem 1.25rem 1rem` 防裁切；未选中页基础影/6px 圆角、页码、缩略图不变；来源 pptx-real-device-fixes / 2026-12-27 用户反馈 |
| pptx 正文页选中态（修订 5 · 随主题光晕）（pptx-real-device-fixes） | — | 修订部件 | 选中画布光晕抽为 `--viewer-selected-shadow`：`:root`（亮/暖）`0 0 0.375rem var(--app-text) 9%` + `0 0 1.125rem var(--app-accent) 26%`；`.dark, [data-media-theme="dark"]` 覆盖 `0 0 0.375rem var(--app-text) 22%` + `0 0 1.375rem var(--app-accent) 58%`（暗底可见、不抢眼）；`.pptx-slide-active .pptx-slide-canvas { box-shadow: var(--viewer-selected-shadow) }`；来源 pptx-real-device-fixes / 2026-12-27 暗色主题反馈 |
| pptx 正文页选中态（修订 6 · 光晕加强）（pptx-real-device-fixes） | — | 修订部件 | `--viewer-selected-shadow`：`:root`（亮/暖）`0 0 0.375rem var(--app-text) 12%` + `0 0 1.25rem var(--app-accent) 40%`；`.dark` `0 0 0.375rem var(--app-text) 26%` + `0 0 1.5rem var(--app-accent) 68%`；仍对称零偏移/无 transform/12px 圆角；来源 pptx-real-device-fixes / 2026-12-27「稍明显一点」 |
| pptx 页面基准宽与全幅（pptx-pages-view） | — | 新增部件 | 仅 pptx 作用域去 `.viewer-scope` 1200px 居中上限全幅（对齐 drawio）；幻灯片 100% 基准显示宽 960px（高按页比例，16:9 即 960×540）；窗格 <960 等比缩到可用宽（无横向滚动），≥960 保持 960px 居中；缩放 100% = 960px；继承 `1.8605cqw` 字号比例；来源 pptx-pages-view / #3302 |
| pptx 幻灯片浏览与多选选中态（pptx-pages-view） | — | 新增部件 | 幻灯片浏览页网格（`SlideCanvas` 缩略图 + 上方页码；有 `p14:sectionLst` 时按分区标题分组）；每页项圆角 `--radius-6`、网格间距 `--space-16`、页码 `--fs-12` / `--app-text-2`；多选选中页以边框线 `outline: 2px solid var(--app-accent)`（offset 2px）标示，缩略图栏同款；当前页既有 `--viewer-selected-shadow` / `is-active` 标记保留可叠加；来源 pptx-pages-view / #3302 |
| pptx 幻灯片浏览网格列宽（pptx-pages-view 1.2） | — | 新增部件 | 页网格列模板 `grid-template-columns: repeat(auto-fill, minmax(11.25rem, 1fr))`（≈180px，响应式换行）；网格间距 `1rem`（修订 `pptx 幻灯片浏览与多选选中态` 行中的 `--space-16`，该 token 未定义）；分区标题 `0.75rem / 600 / --viewer-ink-2`；页码 `0.72em / --viewer-ink-3`；多选选中 `outline: 0.125rem solid var(--app-accent)` offset `0.125rem`；来源 pptx-pages-view / #3305 |
| pptx 幻灯片浏览分组标题字号与整组选择（pptx-sorter-refine 1.3） | — | 修订部件 | 分组标题字号 11px（0.6875rem，原 0.75rem）——分区标题次级化，网格主体突出；标题改可点击按钮（`font: inherit` 复位 + hover 底 `--viewer-sunken`），点击把该组全部页并入选中集（不清空其他已选、重复点击不取消、忽略修饰键），anchor 落组首索引；无分区平铺态无标题不涉及；来源 pptx-sorter-refine / #3344 |
| Visio 类型色复用 drawio（drawio-editing 2.1） | — | 单点裁决 | `.vsdx` / `.vsd` 与 drawio 同为「流程图」类型，复用 `--type-drawio` 的 `#6d28d9`，不另立识别色；数值已在 `spec.md` §6 类型色条款登记（vsdx/vsd 同名同值），图标经 `src/ui/icons.ts` 注册表渲染；来源 drawio-editing / #3433 |
