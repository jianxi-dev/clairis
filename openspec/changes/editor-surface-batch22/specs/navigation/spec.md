## MODIFIED Requirements

### Requirement: 页签条与格头

每格 SHALL 支持多页签：⌘T 新页签（当前格）、⌘W 关页签（最后一签关格）、拖拽排序；页签 SHALL 为类型色图标 + 标题 + ×。**页签 SHALL 弹性布局**：页签 SHALL NOT 伸展（`flex: 0 1 auto`），最大宽度取 `--tab-max-width`（与页签信息窗 `--tab-info-width` 同宽）；短名按实际内容宽度、长名在最大宽度内**硬裁到可用宽度**（`overflow: hidden`，SHALL NOT 以省略号「…」收尾）；**窗格变窄时全部页签 SHALL 按可用宽度同比例收缩（`flex-shrink`），不设内容保底、不先截断到保底再滚动**（`min-width: 0`，跨引擎一致）；标题 SHALL 单行 `white-space: nowrap`，SHALL NOT 换行；页签条 `overflow-x: auto` 仅作极端兜底，本模型下 SHALL NOT 因保底被击穿而先行横向滚动，SHALL NOT 压缩到不可读或溢出容器。完整文件名由页签名信息窗承载（权威表述见 application-shell 域「G-6 顶栏职责与页签身份」，两处 SHALL 一致）。相邻页签之间的间距 SHALL 为 **32px**（容差 ±2px）；单个页签内标题右缘到关闭按钮左缘的水平间距 SHALL 不超过 **6px**。双击页签标题 SHALL 进入就地重命名（回车提交、Esc 取消、失焦提交），输入框只承载文件主名，扩展名 SHALL 以只读后缀呈现且 SHALL NOT 可编辑，提交时 SHALL 把原扩展名接回；仅改变显示标题与 frontmatter 标题，SHALL NOT 改变文件路径。格头 SHALL 为页签条，右侧 SHALL 为模式图标（点击=预览↔编辑）、全屏图标、⋯ 菜单；⋯ 菜单 SHALL 恰含 6 项（新建文件/分享/右分/下分/源码模式/定位，均带图标，不含全屏）；导出、刷新、打开文件位置 SHALL NOT 出现在格头 ⋯ 菜单。

拖拽页签期间 SHALL NOT 选中经过的正文文字：拖拽一旦超过阈值，应用 SHALL 进入全局禁选会话，拖拽结束或取消后恢复；拖拽前的既有选区 SHALL NOT 被清空，但拖拽期间 `window.getSelection().toString()` SHALL 保持为空。

页签选中态 SHALL NOT 使用描边、下划线或外框线；选中页签标题 SHALL 使用 `--app-text-strong`（亮色近黑 / 暗色近白），未选中页签文字 SHALL 使用次级色。页签图标 SHALL 分级着色：只有**聚焦栏目的活动页签**图标保留文件类型色；未选中页签与其他栏目的活动页签图标 SHALL 使用 chrome 静息灰。其他栏目的活动页签标题 SHALL 仍使用选中色，以表示该文件处于打开状态。页签容器 SHALL NOT 自绘底边框。栏目处于聚焦态时 SHALL NOT 绘制强调色内描边——聚焦语义由页签与内容表达，拖拽落区环除外。

页签右键菜单 SHALL 含：悬浮小窗、页签迁移（子菜单）、添加字段、导出、打印、复制路径、复制文件、打开文件位置、移动到…、刷新、关闭、关闭其他；每项 SHALL 带图标。**「页签迁移」SHALL 为子菜单**，含 左分栏 / 右分栏 / 上分栏 / 下分栏 四项，点击后 SHALL 把当前页签移到目标侧的新格（左 / 上 = 新格在左 / 上，右 / 下 = 新格在右 / 下）。**「复制文件」SHALL 位于「复制路径」下方**，把当前文件本身写入系统剪贴板（复用既有 `copy_file_to_clipboard` 能力），仅 macOS 渲染；SHALL NOT 落盘新文件。**「添加字段」SHALL 打开被右击页签文档的字段调色板并关闭菜单**（无 frontmatter 的文档同样可用；分屏下 SHALL 只打开被右击页签对应文档的面板，权威表述见 doc-property-panel 域「添加字段控件区」）。导出 SHALL 在菜单内就地展开二级项（Word/.mdpkg/图片/PDF/HTML/ZIP），点击 SHALL NOT 关闭菜单后再去格头菜单打开子菜单；打印 SHALL 为导出下方的独立项，SHALL NOT 出现在导出二级项中。点击「悬浮小窗」SHALL 以被右击页签为锚唤出与文件卡片同款的悬浮预览窗，SHALL NOT 新建第二套悬浮窗实现。

页签名鼠标滑入 SHALL 显示下拉信息窗（矩形圆角 8px、宽度取 token `--tab-info-width`，视口不足时按 `100vw - 16px` 钳制）：① 文件名（最大字号，SHALL 换行显示完整名，SHALL NOT 以省略号截断）；② 完整路径，路径每层文件夹可单击在文件管理器中定位该层；③ 最近保存时间；「复制路径」与「复制文件」两个图标动作 SHALL 位于「最近保存时间」行右侧（SHALL NOT 位于文件名节点之后），两图标 SHALL 可区分（复制路径用路径语义图形、复制文件用文件语义图形，SHALL NOT 复用同一图形），默认颜色 SHALL 使用比 `--app-text-3` 更淡的弱化色档（`design-system:§6`），悬停 SHALL 变亮到 `--app-text`。**文件名与完整路径 SHALL 保持左对齐**，SHALL NOT 改为右对齐。复制成功 SHALL 以**悬浮 toast** 呈现：toast SHALL 锚定触发按钮、为圆角胶囊、约 2000ms 后自动消失、SHALL NOT 阻挡指针交互；SHALL NOT 以行内文本嵌在路径后。鼠标点按页签条空白处并移动超过阈值 SHALL 拖动窗口；未超阈值 SHALL 视为点击，SHALL NOT 触发窗口拖动。

#### Scenario: 页签名硬裁无省略号

- **WHEN** 页签标题文本宽度超过其所在页签分配到的宽度
- **THEN** 该页签标题容器的 `overflow` SHALL 为 `hidden`，`text-overflow` SHALL 为 `clip`（或等价的无省略号硬裁），`white-space` SHALL 为 `nowrap`，`-webkit-line-clamp` SHALL 为 `none`，且标题 SHALL NOT 换行、SHALL NOT 出现「…」

#### Scenario: 页签迁移四向子菜单

- **WHEN** 用户右键某页签并展开「页签迁移」
- **THEN** SHALL 出现 左分栏 / 右分栏 / 上分栏 / 下分栏 四项；点击「左分栏」后当前页签 SHALL 位于新格的右侧（新格在左），点击「上分栏」后当前页签 SHALL 位于新格的下侧（新格在上）

#### Scenario: 复制文件位于复制路径下方

- **WHEN** 用户右键某文件页签
- **THEN** 「复制文件」项 SHALL 紧随「复制路径」之后出现

#### Scenario: 页签间距为指针尺寸

- **WHEN** 测量相邻两个页签的间距
- **THEN** 其间距 SHALL 为 32px（容差 ±2px）

#### Scenario: 长页签可滚动

> 场景标题沿用旧名；自本 change 起页签不设内容保底，变窄时同比例收缩，横向滚动仅作极端兜底。

- **WHEN** 页签条可用宽度不足以容纳全部页签（极端窄窗）
- **THEN** 页签条 SHALL 可横向滚动，SHALL NOT 压缩到不可读或溢出容器

#### Scenario: 拖拽页签不选中正文

- **WHEN** 用户按住页签拖到另一栏，指针经过正文段落
- **THEN** `window.getSelection().toString()` 的长度 SHALL 为 0
