# 任务 — editor-surface-batch22

> 1 任务 = 1 票；票标题前缀 `[change=editor-surface-batch22/<任务号>]`。
> 视觉锚点：`design-system:§7.5;design-system:§4.1;ledger:文档属性面板;ledger:表格工具条`。
> 依赖：1–3（文档属性）同域可并行；4–5（工具条）共享白名单与二级面板定位，顺序；6（对齐）独立；7（下划线）独立；8（表格多选）独立；9–10（页签）共享 TabBar，顺序；11（标注引用线）独立。

## 1. 文档属性默认折叠

- [ ] 1.1 `[change=editor-surface-batch22/1.1]` 仅托管日期 / 无字段时默认折叠，手动展开不被覆盖
  - 用户可见结果：打开只有创建 / 修改日期或没有字段的文档时，属性面板默认只显示折叠标题行；用户点倒三角展开后，切换预览 / 编辑模式仍保持展开
  - 在 `DocPropertyBar` 挂载 / 文档切换时按「可编辑用户字段数 = 0 且仅托管日期」或「无用户字段」判定置 `collapsed = true`；手动折叠 / 展开写入标记，`applyModeDefault` 与重挂载不覆盖
  - e2e：仅托管日期文档默认折叠；无字段文档默认折叠；有用户字段默认展开；手动展开后切模式仍展开
  - **数据面**: 无
  - **视觉锚点**: `ledger:文档属性面板`

## 2. 文档属性关爱范围

- [ ] 2.1 `[change=editor-surface-batch22/2.1]` 添加字段 / 模板 / 全选纳入关爱缩放；托管日期不缩放
  - 用户可见结果：关爱小 / 中 / 大档切换时，「添加字段」「模板」「全选」控件与属性浮层菜单跟着放大缩小；footer 托管日期大小不变
  - 先复现 `.dpb-panel` / `.dpb-menu` 未生效根因（面板本体维持 #1754 不正文字号）；把操作控件纳入锚定浮层 `scale` 白名单；footer 托管日期不挂缩放类
  - e2e：小 / 中 / 大档下操作控件计算尺寸随倍率变化；字段文字不随档位放大；托管日期尺寸不变
  - **数据面**: 无
  - **视觉锚点**: `design-system:§4.1;ledger:文档属性面板`

## 3. 托管日期样式

- [ ] 3.1 `[change=editor-surface-batch22/3.1]` 托管日期字号同「添加字段」+ 靠底对齐
  - 用户可见结果：footer 创建 / 修改日期的字号与「添加字段」一致；日期块在 footer 内靠底对齐，不再贴上边线
  - footer 托管日期字号从 `--dpb-footer-font-size` 改为与「添加字段」一致；`.dpb-dates` 改 `align-items: flex-end`
  - e2e：托管日期字号 = 添加字段字号；日期块底缘与 footer 底缘对齐
  - **数据面**: 无
  - **视觉锚点**: `design-system:§7.2;ledger:文档属性面板`

## 4. 工具条图标随关爱

- [ ] 4.1 `[change=editor-surface-batch22/4.1]` 补白名单选择器，编辑工具条图标随关爱缩放
  - 用户可见结果：关爱小 / 中 / 大档切换时，选区胶囊工具条、块菜单（含二级面板）、表格选区胶囊的图标与整体尺寸跟着放大缩小
  - 在 `src/styles/editor.css` 锚定浮层 `scale` 白名单补 `.app-capsule-toolbar` 与 `.cm-block-menu`；`.cm-table-toolbar` 经核查为死类名（`src/styles/` 与 `e2e/` 零引用），不补，改补真实承载类 `.app-capsule-toolbar`
  - e2e：小 / 中 / 大档下胶囊工具条与块菜单计算尺寸随倍率变化
  - **数据面**: 无
  - **视觉锚点**: `design-system:§4.1;ledger:表格工具条`

## 5. 工具条二级菜单定位

- [ ] 5.1 `[change=editor-surface-batch22/5.1]` 小三角与父图标水平居中；二级菜单与父图标垂直居中
  - 用户可见结果：块菜单带二级面板的行，小三角不再靠行右缘，而与该行图标水平居中；展开的二级面板与触发行垂直居中
  - `.cm-block-menu-chevron` 从 `margin-inline-start: auto` 改为与图标列水平居中；`block-menu.ts` 的 `panelEl.style.top` 改为 `rowRect.top + rowRect.height / 2 - panel.height / 2`；`.capsule-btn.has-panel::after` 三角改为与图标水平居中；`capsule-toolbar.ts` 的 `placePanel` 同步垂直居中
  - e2e：chevron 水平中心与图标水平中心差 ≤ 2px；二级面板垂直中心与触发行垂直中心差 ≤ 2px
  - **数据面**: 无
  - **视觉锚点**: `design-system:§2.1;design-system:§7.1`

## 6. 转换手柄对齐项

- [ ] 6.1 `[change=editor-surface-batch22/6.1]` 「对齐与缩进」补分散对齐 / 两端对齐（5→7 项）
  - 用户可见结果：块菜单「对齐与缩进」二级面板出现 左 / 中 / 右 / 两端 / 分散 / 减少缩进 / 增加缩进 七项，与选区工具条对齐面板一致
  - `block-menu.ts` 的 `ALIGN_INDENT_ITEMS` 扩为 7 项，与 `capsule-toolbar.ts` 同值同序；`toggleBlockAlignmentText` / `alignBlock` 已支持 `justify` / `distribute`
  - e2e：二级面板含 7 项；五对齐项各带图标；应用两端 / 分散后源码出现对应对齐标记
  - **数据面**: 无
  - **视觉锚点**: `ledger:表格工具条`

## 7. 下划线线型

- [ ] 7.1 `[change=editor-surface-batch22/7.1]` 线型 4→8 + 线条下移 + 圆点在每字下方
  - 用户可见结果：下划线二级面板出现 8 种线型（实线 / 虚线 / 点线 / 波浪 / 空圆心 / 实圆心 / 手绘铅笔 / 手绘马克笔）；线条整体下移；选空圆心 / 实圆心时每个字下方显示圆点
  - `capsule-toolbar.ts` 的 `UNDERLINE_STYLES` 扩为 8 项；CSS `text-decoration-style` 原生项沿用，空圆心 / 实圆心 / 手绘用 `background-image` 自绘；`.cm-underline` 的 `text-underline-offset` 加大；圆点按字分布用 `background-size` + `background-repeat`
  - e2e：线型行含 8 项；选圆点型后每个字下方有圆点；线条位置比原位置更靠下；写回源码含对应 `text-decoration-style` / 内联样式
  - **数据面**: 无
  - **视觉锚点**: `design-system:§6;ledger:表格工具条`

## 8. 表格多行多列选区

- [ ] 8.1 `[change=editor-surface-batch22/8.1]` shift 区间多选 + 拖拽多选（两者都做）
  - 用户可见结果：点某单元格后 shift 点击另一单元格，中间矩形区域全部高亮；拖拽跨越多单元格，跨越区域全部高亮；选区覆盖整行 / 整列时可一并删除
  - 复用 `cell-selection.ts` 的矩形选区与 `table.ts` 的 `beginCellDrag` / `wireCell`；补多行多列矩形的高亮与整行 / 整列判定；删除沿用 `deleteSelectionFor`
  - e2e：shift 区间高亮单元格数 = 矩形面积；拖拽跨行跨列高亮；整行 / 整列选区删除可用；除目标外字节不变
  - **数据面**: 无
  - **视觉锚点**: `ledger:表格工具条`

## 9. 页签去省略号

- [ ] 9.1 `[change=editor-surface-batch22/9.1]` 页签名硬裁到可用宽度，不用省略号
  - 用户可见结果：长页签名显示到可用宽度处硬裁，不出现「…」；完整名仍由悬停信息窗显示
  - `TabBar.tsx` 的 `.tab-title` 从 `text-ellipsis` 改 `overflow-hidden`（硬裁）；同步 `design-system:§7.5` 条款（本 change 的 navigation delta 已覆盖）
  - e2e：长名页签标题容器 `text-overflow` 为 `clip` / `overflow: hidden`，无「…」；完整名在信息窗可见
  - **数据面**: 无
  - **视觉锚点**: `design-system:§7.5`

## 10. 页签迁移四向子菜单 + 复制文件

- [ ] 10.1 `[change=editor-surface-batch22/10.1]` 右键新增「页签迁移」四向子菜单；复制文件位于复制路径下方
  - 用户可见结果：右键页签出现「页签迁移」子菜单，含左 / 右 / 上 / 下分栏；点击后页签移到目标侧新格；「复制文件」紧随「复制路径」下方
  - `menus.default.json` 的 `tab-context` 组新增「页签迁移」子菜单项（含四向子项），把「向右分栏 / 向下分栏」收进子菜单；新增 store action `moveTabToSide(tabId, side)`，左 / 上走 `splitLeafSide(..., "left" | "top", ...)`，右 / 下走 `splitPaneWithTab`；`TabBar.tsx` 按 action 分派
  - 四向图标：`splitLeft` / `splitUp` 按 DS-6 同步登记 `src/ui/icons.ts`、`src-tauri/src/resources/icons.default.json` 与 `e2e/mocks/tauri-mock.js`；否则菜单项图标渲染为空
  - 复制文件缺失复现：先按数据面 / 加载链路复现（菜单面是否加载、`canCopyFile()` 真机返回）；若属缺陷转缺陷票
  - e2e：页签迁移子菜单含四项且四向图标 `data-icon` 非空；左分栏后页签在新格右侧；复制文件项紧随复制路径
  - **数据面**: 规格,存储,校验,桥接,消费,回滚
  - **视觉锚点**: `ledger:页签条`

## 11. 标注引用块左竖线

- [ ] 11.1 `[change=editor-surface-batch22/11.1]` 标注内引用块补 2px 左竖线
  - 用户可见结果：标注内容区里的 `> 引用` 行显示 2px 左竖线，与正文引用一致
  - `src/styles/editor.css` 的 `.cm-content .cm-quote` 补 `border-inline-start: var(--quote-border-w) solid var(--reader-accent)`；复用 `--quote-border-w` token
  - e2e：标注内引用行有 2px 左竖线；宽度与正文引用一致
  - **数据面**: 无
  - **视觉锚点**: `design-system:§6`
