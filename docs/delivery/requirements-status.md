---
title: 需求实现状态总览
type: delivery
status: accepted
last_updated: 2026-12-28
source_of_truth: supporting
---

# 需求台账（需求 × 实现状态总览）

> 本表是全项目**需求统一入口**：凡项目里出现过的需求（含未立项、历史遗留），都应收敛到本表登记，避免散落各处无法追踪。它不是独立真相源——
> - 逐功能可验收行为（怎么算对）以 `openspec/specs/<domain>/spec.md` 为准；
> - 进行中变更（正在改什么）以 `openspec/changes/` 活跃 change 为准；
> - 本表的状态列**必须**能从 openspec 归档记录推断，禁止脱离 openspec 自行标状态。

## 维护规则（硬约束）

1. **新增/变更需求**：先 `/opsx-propose` 建立 change 工作包（proposal + design + tasks），需求才算"进行中"。
2. **实现**：`/opsx-apply` 勾选任务、同步 delta specs。
3. **完成**：`/opsx-archive` 归档（delta 合入主规格、变更移入 `openspec/changes/archive/`）后，本表状态列更新为 ✅。
4. **新需求一律先登记到本表"未立项需求"节**，再走 propose 立项；禁止只在对话/其他文件里提需求不登记。
5. **状态口径**：
   - ✅ = 有归档 change 覆盖（实现 + 验收 + 规格折叠闭环完成）
   - 🟡 = 已实现/已完成设计，但**未走 openspec 变更登记**（多为 V3 沿用或早期实现，建议逐步补 change 记录）
   - ⬜ = 待开发（设计已定或未定，无实现）
   - 🗒 = 未立项（已登记、尚未建 change）
6. 每次归档后跑一次 `openspec list` 确认 active changes 归零；本表随最新归档同步。

## 快捷命令

```bash
openspec list              # 进行中变更（0 = 当前无在做的功能）
openspec list --specs      # 各域 + requirement 数
openspec view              # 交互式 dashboard（specs + changes 一屏总览）
openspec status --change <name>   # 单个变更工件完成度
```

## 总览统计（截至 2026-11-09）

- 规格：17 域 / 216 requirement（2026-11-13 归档 table-editing-polish 后；本次仅修订 E-6/E-7/E-14，无新增）
- ✅ 经 openspec 归档实现：56
- 🟡 已实现/设计完成（未走 openspec 变更）：24
- ⬜ 待开发：16
- 🗒 未立项（遗留散件登记）：约 16（展卷仪式 8 模块 + TODOS 安全/功能项）
- 布局域（`layout-portal`）：12 条构建验收（L-1…L-12，第 12 条 Out of Scope）已实现，16/16 票合并，已归档 `openspec/changes/archive/2026-11-05-layout-portal`
- 阅读/编辑表面域（`reading-surface-refine`）：+10 需求（G-6/G-7、A-13/A-14、E-17/E-18、N-1…N-3、CF-6）已实现，8/8 票合并（含 #224/#226/#231 三次缺陷修复），已归档 `openspec/changes/archive/2026-11-06-reading-surface-refine`
- 编辑域（`html-edit-toolbar`）：+1 需求（E-19 HTML 可视化编辑工具条），已归档 `openspec/changes/archive/2026-11-07-html-edit-toolbar`（PR #264）
- 编辑域（`html-visual-move-capture`）：+2 需求（E-20 拖拽移动节点、E-21 区域截图），已归档 `openspec/changes/archive/2026-11-07-html-visual-move-capture`（PR #266）
- 编辑域（`html-toolbar-by-node-type`）：+1 需求（E-22 工具条按节点类型分化），已归档 `openspec/changes/archive/2026-11-07-html-toolbar-by-node-type`（PR #269）
- 外壳/阅读域（`workspace-ux-batch4`）：+8 需求（G-8…G-12、A-15…A-17），5/5 票合并（PR #278–#282），已归档 `openspec/changes/archive/2026-11-07-workspace-ux-batch4`
- 外壳/编辑/阅读/文件域（`shell-editor-batch5`）：+9 需求（C-4、E-10/E-11/E-13/E-16、G-3/G-7/G-8/G-10），18/18 票合并（PR #331–#351，含 #343/#347 两个缺陷），已归档 `openspec/changes/archive/2026-11-08-shell-editor-batch5`
  - 附加入口批：PDF 卡片真首页缩略图（#317，pdfium 渲首页→dataURL，失败回退占位）、pin/pinOff 改标准图钉造型（#352，PR #353）
- 外壳/媒体/阅读域（`shell-media-batch7`）：11/11 票合并（PR #423–#436），净 +3 requirement（+5 新增、-2 被取代），已归档 `openspec/changes/archive/2026-11-08-shell-media-batch7`
- 外壳/页面/编辑/阅读/文件域（`ui-polish-batch15`）：11/11 票合并（PR #683–#693），净 +8 requirement（application-shell 1 / configuration 2 / editing 3 / reading 2）、2 条 requirement 修订（G-3 无品牌顶栏改为含窗口按钮落点；块对齐补编辑态隐藏围栏），已归档 `openspec/changes/archive/2026-11-12-ui-polish-batch15`
  - 视频默认档连播下一个视频（音频不静默起播）+ 竖拍适配回归、轮盘改显式快捷键召唤（默认圆心/双击切盘/中键拖动持久化）、轮盘搜索 9 行上限与固定快捷键列、历史组补剪切与透明项棋盘格、提示时长可配（含回滚）、对齐围栏编辑态隐藏、页签喇叭按文件隔离、音频静音即时暂停、PDF 按钮栏固定显隐、顶栏去品牌与窗口按钮按钉住落点、栏目菜单边界翻转
- 编辑域（`image-block-editing`）：9/9 票合并（PR #659–#664、#677–#679、#680、#681），+2 requirement（+3 新增、-1 编号让位：E-24 改授图片块编辑）、3 条 requirement 修订（E-11 块菜单、转换菜单图标与二级面板、高亮块图标间距），已归档 `openspec/changes/archive/2026-11-12-image-block-editing`
  - 图片块选中态/工具条/双击最大化、属性语法（width/height/align/crop）与括号路径保护、四边四角缩放、无损裁剪（裁剪浮层 + 裁剪矩形写回）、描述行（占位/提交/收起）、剪贴板粘贴图片、块菜单图标补齐与二级面板互斥、高亮块图标间距归零
- 编辑/阅读/导出域（`editor-surface-batch16`）：19/19 票合并（PR #716–#734），+12 requirement（editing 9：E-23 块宽度、E-24 编辑态公式与代码高亮、E-25 手柄菜单稳定与拖块、E-26 插入菜单表格与分栏、E-27 图片描述、E-28 图片裁剪、E-29 图片对齐与缩放锚点、E-30 图片预览浮层、E-31 块菜单与任务图标；reading 2：A-18 预览宽度与字体、A-19 预览图片圆角；export 1：EX-7 Markdown 打印），已归档 `openspec/changes/archive/2026-11-13-editor-surface-batch16`
  - 视频测试基线（逆时针断言、播放列表事件驱动）、手柄菜单回移不拆且图片/表格菜单贴手柄、拖块插入指示线与 Esc 取消、全屏按钮栏自动浮现、两态块宽度对齐、编辑态等宽统一、编辑态 KaTeX 公式与围栏代码高亮、Pele 两态字体同源、表格网格增量高亮保留选中、分栏 5 横向栏目、A4 打印、图片描述/裁剪/对齐/缩放锚点/预览浮层/圆角/块菜单/任务图标
- 编辑域（`table-editing-polish`）：6/6 票合并（PR #746–#751），3 条 requirement 修订（editing：E-6 斜杠菜单内容输入上下文与单元格手柄、E-7 行列插入圆点与上下文命令安全集、E-14 上下文菜单以控件矩形定位），无新增 requirement，已归档 `openspec/changes/archive/2026-11-13-table-editing-polish`
- 编辑/阅读/导航/配置域（`editor-surface-batch17`）：21/21 票合并（PR #772–#797），+15 requirement / ~12 修订（editing 新增 E-32..E-39 并修订 E-11/E-19/E-20/E-22/E-24/E-26/E-27/E-28/E-29/E-30；reading 新增预览分栏与嵌入视频、修订 PDF 按钮栏；navigation 新增页签菜单关闭/左边栏快捷键/页签文件动作；application-shell 新增页签空白全屏与更多菜单；configuration 修订提示信息显示时长），已归档 `openspec/changes/archive/2026-11-14-editor-surface-batch17`
- 编辑/阅读/导出域（`editor-surface-batch18`）：3/3 票合并（PR #810–#812），文件动作迁到页签右键菜单（导出就地 6 项子菜单、打印独立项）、打印按 Markdown 预览态输出（mermaid 成图、打印后恢复现场）、裁剪图显示盒受容器约束并按比例（修复图片文档滚动异常），已归档 `openspec/changes/archive/2026-11-14-editor-surface-batch18`
  - 单元格手柄统一图标/垂直居中/表头无手柄/圆角 3px、行列插入圆点（上/左外缘、悬停变 +、点击插入删除）、斜杠菜单内容输入上下文（单元格/分栏/高亮块就地打开、焦点保持、Esc 回滚、死代码清理）、分栏与高亮块「+」手柄、上下文命令安全集（单元格=行内+单行片段，容器=全量）

- 外壳/导航/搜索域（`editor-surface-batch22`）：2/2 票合并（PR #1086/#1087），3 条 requirement 修订，无新增 requirement（application-shell G-6 页签标题单行全显 + 页签间距 16px→32px；navigation 页签条与格头同步单行全显/间距口径；search-replace-float S-3 选中行徽标改键帽式回车图标 + 悬停更新 `activeIndex`），已归档 `openspec/changes/archive/2026-11-18-editor-surface-batch22`
- 外壳/导航域（`tab-title-info-surface`）：3/3 票合并（PR #1108–#1110），4 条 requirement 修订、1 条删除（application-shell G-6 页签标题固定 120px + 省略号、信息窗外壳与间距口径；navigation 页签条与格头同步、信息窗改 8px 圆角固定 320px + 换行 + 复制路径/复制文件；editing E-22 为信息窗开矩形豁免；删除互斥的「页签栏空白双击新建文档」并把全屏断言改为 `isFullscreen()`），已归档 `openspec/changes/archive/2026-11-18-tab-title-info-surface`

- 编辑/阅读/搜索/属性域（`editor-surface-batch23`）：4/4 票合并（PR #1094/#1095/#1096/#1097），5 条 requirement 修订，无新增 requirement（search-replace-float S-1 顶栏标题 / 关闭钮位次 / 输入框一键清空、S-3 结果区与快捷键字号 +1 档、S-6 状态栏文案去「（局部 · 浮窗内）」；editing E-10 层级标识仅悬停显示且更浅 + 拖动插入位置指示条 + 正文顺序同步；reading 预览态选区工具条拖选完成后再显示；doc-property-panel P-3 日期时间改单一面板选择器），已归档 `openspec/changes/archive/2026-11-18-editor-surface-batch23`

- 搜索/替换域（`search-replace-refine`）：5/5 票合并（PR #1120–#1125），+1 requirement / 2 条修订（search-replace-float 新增「结果摘要文本化」——表格命中摘要转可读文本与序位下标映射；S-3 行尾快捷键随滚动重绑可视前 9 行、选中行显示 `↵` 字符；S-4 重开浮窗重置悬停残留、替换输入框一键清空），密度 token `--sf-ctrl-height: 27px`（design-system §7.1），已归档 `openspec/changes/archive/2026-11-18-search-replace-refine`
- 编辑/属性域（`document-properties-inline`）：2/2 票合并（PR #1131/#1132），+2 requirement / 2 条修订（doc-property-panel 新增「托管日期只读展示」——`created`/`updated` 排除字段行、A 模式底部 footer 左 / B 模式备注行右；新增「AB 形态切换入口与窄窗自适应」——标题栏 AB 图标 + 全局偏好 `docPropertyVariant` 持久化 + 窄窗 <720px 自动胶囊且手动优先；P-2/P-4 修订：选择模式字段名+标签行可选、值不参与、全选/反选二态与反选反转），已归档 `openspec/changes/archive/2026-11-18-document-properties-inline`
- 外壳/阅读/配置域（`shell-preview-refine`）：4/4 票合并（PR #1140–#1143），5 条 requirement 修订（application-shell 状态栏默认隐藏 + 底边 8px 热区滑入滑出 + 钉住保留、禅模式文案保留 ⌘⇧F；navigation 页签内标题↔关闭间距 ≤6px（相邻页签 32px 不变）、信息窗 `--tab-info-width` 320→256px + 复制图标移至文件名后弱化档；reading 整文件预览语法着色预算上调至 200k 字符；configuration 标题字体枚举本机字体族 + 失败降级手输），已归档 `openspec/changes/archive/2026-11-19-shell-preview-refine`
- 编辑/属性域（`doc-property-restore`）：5/5 票合并（PR #1167/#1169/#1171/#1189 + 收口），2 条 requirement 修订 + 7 个新增场景（doc-property-panel P-4 新增「选中整块高亮含值」「选中集复制不含值」「粘贴重建空值字段」「单击字段名进入改名」「已选中后点击其他字段切换选中」「行手柄点击选中」；P-2 新增「L/T 图标语义与存储兼容」；P-2/P-4 正文改为 L/T 展示语义 + 三元组交互 + 复制不含值语义），设计系统 §2.3 `docPropertyVariant` 改 L/T + 图形规范、decisions.md 台账行；存储值仍 `A`/`B`、`displayStyle` 仍 list/dual 不迁移，已归档 `openspec/changes/archive/2026-11-19-doc-property-restore`
- 搜索/替换域（`search-replace-interaction`）：4/4 票合并（PR #1198/#1200/#1201/#1202），2 条 requirement 修订、无新增 requirement（search-replace-float S-3：悬停全文预览放开 `replaceMode` gate——普通搜索态与替换模式均可唤出、结果行斑马纹（奇偶行取 surface/sunken 交替，悬停与当前命中覆盖交替底色）；S-4：预览态 ⇄ 按钮可见但灰置禁用（title「预览态不可替换」）、移除结果行 inline diff），已归档 `openspec/changes/archive/2026-11-19-search-replace-interaction`
- 配置域（`settings-font-picker`）：3/3 票合并（PR #1204/#1205/#1206），1 条 requirement 修订 + 5 个新增场景（configuration「标题字体逐级配置」新增「默认占位显示」「清空回落默认」「值来源区分」「自绘候选列表主题与键盘导航」「候选名本地化与中文优先排序」；headingFonts 改部分映射、Rust 枚举返回 `FontFamily { family, localized }` 且中文优先排序、datalist 换自绘 `HeadingFontField`），已归档 `openspec/changes/archive/2026-11-19-settings-font-picker`
- 外壳/导航域（`shell-tabs-surface`）：2/2 票合并（PR #1208/#1209），2 条 requirement 修订（navigation 页签弹性等比伸缩 + `--tab-min-width: 96px`（design-system §7.5）、信息窗复制图标区分（copyPath/copyFile）与锚定 toast；application-shell 同步页签等比收缩与 `--tab-strip-tail: 24px` 尾部空白），已归档 `openspec/changes/archive/2026-11-19-shell-tabs-surface`
- 文件管理/视频域（`video-playback-refine`）：3/3 票（#1183 首帧 + #1185 PiP 语义 + #1149 已交付的手势迁移），2 条 requirement 修订（file-management C-6：打开显示首帧、不显示加载指示；画中画单文档单例、**切换即替换**（验证发现原实现只退出不替换，已修）；B9 嵌入视频条款补手势与单例语义），已归档 `openspec/changes/archive/2026-11-19-video-playback-refine`
- 文档属性域（`doc-property-embed`，#1157）：3/3 票（#1215 编辑态嵌入 + #1216 预览态顶部 + #1217 宽度收口，#1223 菜单钳制回归修复），1 条 requirement 修订（doc-property-panel P-1：含 frontmatter 文档属性块以 replace 型块 widget 嵌入正文流首块、随内容滚动；无 frontmatter 维持固定宿主；预览态渲染于预览流顶部；源码态不渲染），已归档 `openspec/changes/archive/2026-11-20-doc-property-embed`。过程记录：插入型块 widget 方案因 CM6 posAtCoords 不计块高致坐标偏移被回退（#1221），改用 replace 型块 widget 后通过悬停门槛
- 阅读/属性/导航域（`surface-refine-1120`，#1225）：5/5 票合并（PR #1237 拖拽中位插入 / #1238 视频控制条按上下文 / #1239 页签最大宽度 / #1240 标题字段同步 + 本收口），3 条 requirement 修订（doc-property-panel P-1：折叠态经同一嵌入宿主呈现折叠条、正文 SHALL NOT 出现摘要标签、编辑态固定宿主仅无 frontmatter、块下间距由布局 margin 提供且预览列同轴；navigation 页签条：不伸展 + `--tab-max-width`=256px 弹性上限 + 保底 `min(96px, 内容宽)`；application-shell G-6 同步该语义），design-system §7.5 增 `--tab-max-width` 条款与保底语义修订 + decisions 台账 3 行（间距对齐 / L/T 图形 / 页签不伸展），归档 `openspec/changes/archive/2026-11-20-surface-refine-1120`。协同：file-management C-6 在 batch20 delta 增补一句（独立页签控制条不显示「全屏 / 满页面宽度」图标，能力仅 MD 内嵌视频上下文），batch20 不归档。验收期发现并修复：2.1 移除独立页签全屏按钮后两条旧 e2e 仍点击该按钮（改 F 键显式入口，等强替换）
- 编辑/属性域（`doc-property-refine-1121`，#1254）：8/8 票合并（PR #1265 时间面板 Tab / #1266 tags 字符串崩溃 / #1267 frontmatter 兜底解析 / #1268 日期选择器 / #1269 头部 footer 与图标 / #1270 字段行 / #1271 改名锁扩展名），新增 1 条 requirement（frontmatter 解析容错与外部文档适配），修订 6 条（doc-property-panel P-3/P-4/P-6/P-10/托管日期只读展示 + navigation 页签条改名锁扩展名），设计系统 §2.3/§7.2/§7.6 与 decisions.md 台账同步；归档 `openspec/changes/archive/2026-11-20-doc-property-refine-1121`
- 编辑/属性域（`doc-property-refine-1121b`，#1311）：9/9 票（PR #1322/#1323/#1324/#1325/#1326/#1327/#1328/#1330/#1331），+1 requirement（P-11 页签信息窗字段显隐入口：隐藏/显示字段 + N 个字段 + ⌘⇧Y + eye/eyeOff 成对图标，仅活动页签）；修订 7 条（P-1 隐藏不露源码 + 折叠标题行；P-3 下拉/复选选项编辑器、日期占位格式/默认当前/时分滚轮/清除/说明触发面；P-4 拖动不选中 + 工具条标题行居中胶囊；P-5 标签按需输入与拖动排序；P-10 胶囊高度/计数默认隐藏/8 字标签列/按钮顺序；托管日期计数显隐；控件悬停显隐折叠三角），设计系统 §7.2/§7.6 密度 token（`--dpb-chip-height`/`--dpb-label-width`/`--dpb-footer-height`/`--dpb-bool-height`/`--dpb-cal-wheels`）与 decisions 台账同步；归档 `openspec/changes/archive/2026-11-21-doc-property-refine-1121b`
- 编辑域（`editor-foundation-batch1`，#1334）：4/4 票（PR #1340 回灌收口 / #1341 输入节流 / #1342 键位纠偏 / #1343 结构命令历史分组），+2 requirement（editing E-40 内容同步与输入吞吐——写入者归属 + 修订号 + 最小 diff、300ms 防抖 + 2s 截止、九个出口 flush；E-41 撤销历史边界与键位语义——三原则 + `structureTransaction`（`userEvent: "app.structure"` + `isolateHistory.of("full")`）+ `Mod-[`/`Mod-]` 恢复缩进），ADR 0012 与 decisions 台账同步；已归档 `openspec/changes/archive/2026-11-22-editor-foundation-batch1`
- 配置/AI/数据面域（`data-surface-contract-v1`，#1458）：3/3 票合并（PR #1466 patch 写边界加固 + state 保护 / #1470 html-toolbar 数据面默认源文件化 + 面级加载/事件 / #1473 AI 数据面两工具 + SKILL 地图增补），+4 requirement（configuration CF-7 补丁写边界校验；新 capability data-surfaces DS-1 默认源与有效集合、DS-2 面级加载与变更事件；ai-agent AI-5 数据面读写工具，AI-1 三工具→五工具、AI-2 收紧），随修 bug #1472（T1 allowlist 漏 skip_serializing_if 字段，8 合法键回归修复）；已归档 `openspec/changes/archive/2026-11-25-data-surface-contract-v1`
- 配置/AI/数据面域（`data-surface-expansion-v1`，#1496）：6/6 票合并（PR #1505 面注册表抽象 / #1506 菜单面六处接线 / #1527 图标面 / #1532 胶囊面 / #1533 `surface:new` 脚手架 / #1534 AI 工具四面白名单 + 面级回滚），+6 requirement（data-surfaces DS-3 注册表驱动加载、DS-4 面项形状校验、DS-5 菜单面、DS-6 图标面、DS-7 胶囊面、DS-8 面级热应用到新面；DS-1/DS-2 修订），ai-agent AI-5 修订（面白名单 1→4、补丁按面形状分派、新增 `restore_surface_snapshot` 面级回滚）；评审期修复 3 处（菜单 Escape 监听随 mousedown 延迟而丢失 / 图标新增概念键被误过滤 / 脚手架 default_file 按形状误映射）；已归档 `openspec/changes/archive/2026-11-25-data-surface-expansion-v1`
- 编辑/阅读/外壳域（`editor-batch3-lowcost`，#1360）：6/6 票合并（PR #1375 主题阴影 5 档 token / #1377 公式编辑四件套 / #1378 高亮块三色 + 名称统一 / #1379 首页宫格响应式 / #1380 附件卡 + 音频 / #1383 菜单与浮窗统一；#1384 e2e 基线修复），+5 requirement（editing E-48 高亮块三色、E-49 公式编辑体验、E-50 附件卡与音频；application-shell 菜单/浮窗两级圆角阴影语法、首页宫格响应式），设计系统 §5 阴影 5 档 + 圆角 6/12 supersede + decisions 台账 1 行，新增 `scripts/theme-mirror.mjs`（OKLab 暗色镜像）与 `open_file_external`（系统打开）；已归档 `openspec/changes/archive/2026-11-23-editor-batch3-lowcost`
- 编辑域（`editor-highlight-crop-ime`，#1437）：4/4 任务单 PR #1438 合并，修订 2 条 requirement（editing E-44 裁剪显示同构 + 确认写回可见宽高、E-48 纯高亮独立 7 色系 + 随机/恢复默认 + 字体色字母 A 恢复 + 转换/新增菜单图标与命名），新增 1 条（E-51 IME 组合期装饰映射 + 大文档键入映射快路径）；新增 e2e 4 个与单测 4 个，`.artifacts/1437` 5 态证据；已归档 `openspec/changes/archive/2026-11-24-editor-highlight-crop-ime`
- 编辑/外壳域（`surface-refine-1120`，#1225）：4/4 实施票 + 收口（#1229 拖拽插入位置 / #1230 视频控制条上下文 / #1231 页签最大宽度 / #1232 标题字段同步，PR #1237–#1240），3 条 requirement 修订（doc-property-panel P-1：折叠态经同一 replace 块 widget 嵌入正文流、移除 fmh-summary 正文虚线摘要、多窗格按窗格自查宿主、编辑态间距落 `.dpb-panel` margin、预览块与正文列同轴；navigation「页签条与格头」+ application-shell G-6：页签不伸展 + `--tab-max-width`=`--tab-info-width`（256px）上限 + 保底 `min(96px, 内容宽)`），另 video 控制条按上下文显隐（batch20 C-6 delta 协同增补一句：独立页签 SHALL NOT 显示全屏/宽度图标，能力仅 MD 内嵌上下文）；设计系统 §7.5 与 decisions.md 台账同步，已归档 `openspec/changes/archive/2026-11-20-surface-refine-1120`。验收期修复：2 个视频全屏 e2e（fullscreen-note / window-fullscreen-unlink）按 #1230 新契约改 F 键显式入口

- 编辑域（`table-editing-polish`）：6/6 票合并（PR #746–#751），3 条 requirement 修订（E-6 编辑内核与插入入口补上下文触发、手柄统一与表头无手柄；E-7 编排层补行列插入圆点与上下文命令集；E-14 浮层定位补触发控件矩形锚定），已归档 `openspec/changes/archive/2026-11-13-table-editing-polish`
  - 单元格手柄统一图标/垂直居中左边框线外/表头无手柄/圆角 3px、行列插入圆点上/左外缘悬停变 + 点击插入删除、斜杠菜单内容输入上下文（单元格/分栏/高亮块就地打开、焦点保持、Esc 回滚、定位与裁剪修正、死代码清理）、分栏与高亮块接入统一菜单 + 「+」手柄、上下文命令安全集（cell=行内+单行片段，container=全量）
- 规格对齐（`rail-thumb-spec-sync`）：阅读空间卡片缩略图 72×54 → 64×48（`navigation` 1 条 requirement 修订，总数不变），已归档 `openspec/changes/archive/2026-11-08-rail-thumb-spec-sync`
  - 主题弹层生命周期 + 单击循环切主题、图片右键应用内菜单、chrome 前景色统一、关闭其他图标、视频容器自适应与画面变换、沉浸态隐藏状态栏/未钉住左栏与每栏独立页签条、悬浮窗图片按宽可滚 + HTML 本地直载、一键自动布局
- 外壳/页面/编辑/阅读/文件域（`ui-polish-batch6`）：25/25 票合并（PR #394–#408），净 +5 requirement（+8 新增、-3 被取代），已归档 `openspec/changes/archive/2026-11-08-ui-polish-batch6`
- 外壳/页面/编辑/阅读/文件域（`ui-polish-batch8`）：11/11 票合并（PR #461–#471），+1 requirement（E-23 选中块尺寸拖拽），14 条 requirement 修订（状态栏/分栏/页签/悬浮预览/AI/PDF/编辑/视频），已归档 `openspec/changes/archive/2026-11-08-ui-polish-batch8`
- 配置/AI/数据面域（`reader-presets-v1`，#1576）：2/2 票合并（PR #1580 阅读预设面 + 设置页点选应用 / #1581 AI 通路与文档），+1 requirement（data-surfaces **DS-9 阅读预设面**：三套默认 紧凑/标准/宽屏、宽度按 20px 步长归整、对象项按 id 并入、允许自定义 id），ai-agent AI-5 沿用注册表驱动并补按 id 并入语义；顺修脚手架 `surface-new.sh` 两个存量缺陷（多字节变量名 unbound、zh_CN 排序下非法 id 退 0）；已归档 `openspec/changes/archive/2026-11-26-reader-presets-v1`
- 配置/外壳域（`pane-tuning-values-v1`，#1623）：3/3 票合并（PR #1631 care-scale 面 / #1633 pane-modes 面 / #1635 AI 通路锁定），+2 requirement（data-surfaces **DS-10 care-scale 面**：乘数 [0.8,1.5] 步长 0.05；**DS-11 pane-modes 面**：热区 [12,24]、时长 [1000,10000]、提示线 [0,2]、hardcore 无超时拒绝）+2 修订（CF-8 两键存 id、G-13 参数源来自面）；设计系统 §4.1/§7.7 supersede（固定三档 → 默认三档 + 可调边界，默认值逐字保留）；消费端 CSS 变量化（--pane-scale-factor / --pane-hotzone-px / --pane-hint-px），#1606 白名单清单不变；已归档 `openspec/changes/archive/2026-11-27-pane-tuning-values-v1`
- 配置/外壳域（`pane-presets-coverage-v1`，#1604）：3/3 票合并（PR #1610 熟练模式覆盖扩展 / #1617 页签右键菜单缺陷 / #1619 关爱 zoom 白名单扩展），+2 requirement 修订（application-shell **G-13 MODIFIED**：常驻 chrome 扩到阅读轨与栏目头按钮、悬停预览不门控；configuration **CF-8 MODIFIED**：zoom 白名单 21 面、AI 经 patch_config 可调两键）；缺陷 #1607 根因修复（右键菜单复用共享定位链）；AI 锁定票 #1611 抓真缺陷（skip_serializing_if+None 把两键藏出 patch 白名单，default 改 Some）；已归档 `openspec/changes/archive/2026-11-27-pane-presets-coverage-v1`
- 编辑/阅读域（`highlight-mark-refine-v1`，#1651）：5/5 票合并（PR #1661 预览同形 / #1662 emoji 悬挂 / #1666 色板 / #1667 emoji 库 / #1669 图标与工具条），+3 requirement（editing E-52 预览态纯高亮同形与空标题不印默认名 / E-53 纯高亮 emoji 悬挂缩进 / E-54 emoji 取色器），E-48 两处 supersede（纯高亮工具条荧光笔图标与标注工具条位置不变 → 两条工具条居中 + 共用 PaletteOutlined；色块 22×20 / 间距 4px / 选中态原地刷新）；已归档 `openspec/changes/archive/2026-11-27-highlight-mark-refine-v1`
- 编辑/阅读域（`callout-mark-fix2`，#1676/#1677）：缺陷修正（PR #1679）——纯高亮四边 1px（E-52 修订）、预览块内源行换行保留（E-55 新增）、标注颜色面板定宽 246px/换行/随机（E-56 新增）；已归档 `openspec/changes/archive/2026-11-28-callout-mark-fix2`
- 编辑/阅读域（`random-contrast-colors`，#1699）：随机三元组对比度选色（PR #1700）——E-48 字体板「灰」换「高对比」（浅色 #111111 / 深色 #ffffff，`--hl-font-contrast`）、随机同时换边框/填充/文字并按 WCAG ≥4.5 选字；E-56 标注随机同规则；新增 E-57 连续改色不叠加属性块；已归档 `openspec/changes/archive/2026-11-28-random-contrast-colors`
- 编辑/阅读域（`random-text-variety`，#1719）：随机文字色改为每次换彩色（PR #1720）——E-48/E-56 随机文字从「默认优先」改为「排除当前、只取彩色字体板，按 ≥4.5 异色相 → ≥4.5 → ≥3 分级」，≥3 为可读下限，均不可行保持原字色；已归档 `openspec/changes/archive/2026-11-28-random-text-variety`
- 编辑/阅读域（`random-target-and-weight`，#1725）：随机目标块定位 + 字色加权池（PR #1726/#1728）——E-48 随机文字改为异色相 ≥3 合并池按对比度加权（≥4.5 权重 3:1）并排除当前；新增 E-58 颜色面板只作用于被点击块（按卡片源码起点定位）；已归档 `openspec/changes/archive/2026-11-28-random-target-and-weight`
- 编辑/阅读域（`e58-refresh`，#1725）：E-58 补「源码起点随位置漂移刷新」（PR #1730）——卡片 `sourceFrom` 参与 widget 相等性判断，前文编辑导致位置漂移时重建 DOM，连续改色后点击其他块仍只改自身；已归档 `openspec/changes/archive/2026-11-28-e58-refresh`
- 编辑/阅读域（`callout-round4`，#1738）：callout 四连修复（PR #1739）——E-48 随机填充覆盖深/中档、随机文字含默认；E-56 标注随机含默认；新增 E-59 相邻 callout 预览逐块渲染；新增 E-60 emoji 写入首行属性并持久化（多属性组解析并在写回时收敛）；已归档 `openspec/changes/archive/2026-11-28-callout-round4`
- 配置/外壳域（`pane-presets-v1`，#1583）：2/2 票合并（PR #1590 熟练模式三档 / #1592 关爱界面三档），+2 requirement（application-shell **G-13 Chrome 显隐三档**：simple/standard/hardcore、热区口径、`Cmd+Shift+U` 临时显现与 1px 提示线、沉浸优先；configuration **CF-8 paneMode / paneScale**：枚举白名单、缺省回落、缩放不触及正文），设计系统新增 §4.1 / §7.7；Codex 评审后由「两个新数据面」缩为「两个配置枚举」；评审期记录既有缺陷 #1588（readerSkin 白名单与设置页四色不一致）；已归档 `openspec/changes/archive/2026-11-26-pane-presets-v1`
- 设计/交付域（`ui-quality-gate-v1`，#1646）：3/3 票合并（PR #1670 token 门禁 / #1672 交互条款与守护 / #1673 交付验收模板），新建 capability **ui-quality**（UQ-1 token 双向对账与语义色对比度；UQ-2 四条交互条款零横线/反馈三档/禁用而非隐藏/Esc 只退场；UQ-3 UI 交付三件证据；UQ-4 门禁接 pre-commit、交付前验证 3c/3d 与 CI verify job）；设计系统新增 §7.8 对比度阈值、§8 supersede、新增 `docs/design/system/interaction.md` 与 `docs/delivery/ui-verification-template.md`；实测修复暗色实底白字 2.98:1 → 5.96:1（新增 `--app-accent-fill` / `--app-on-accent`，品牌主色不变）；已归档 `openspec/changes/archive/2026-11-27-ui-quality-gate-v1`
- 设计/交付域（`px-literals-governance-v1`，#1822）：4/4 票合并（PR #1828 量化扫描器 / #1829 值等价 token 化 / #1830 px 栅栏 / #1831 本复盘），ui-quality 新增 **UQ-5 样式层 px 字面量纪律**（token 化 + 基线只减不增 + 三处门禁接线 + 值等价）；样式层 px 1184 → 1019，4px/8px 在间距与圆角两类归零（160 条声明 / 165 个值替换）；新增 `scripts/check-px.mjs`、`scripts/px-baseline.json`、`e2e/px-token-resolution.spec.ts`，接 verify.sh 3g / CI `Px gate` / pre-commit 快速档；复盘 `docs/delivery/px-governance-retro.md`；已归档 `openspec/changes/archive/2026-11-29-px-literals-governance-v1`
- 外壳/页面/编辑/阅读/文件域（`ui-polish-batch9`）：9/9 票合并（PR #489），7 条 requirement 修订（状态栏/栏目头/悬浮预览/大纲/视频/标题折叠），已归档 `openspec/changes/archive/2026-11-09-ui-polish-batch9`
- 外壳/页面/编辑/阅读/文件域（`ui-polish-batch10`）：9/9 票合并（PR #500），9 条 requirement 修订（工具条归属/全角标点/块手柄/折叠/打开文件/视频多栏/页签/栏目），已归档 `openspec/changes/archive/2026-11-09-ui-polish-batch10`
- 外壳/页面/编辑/阅读/文件域（`ui-polish-batch13`）：11/11 票合并（PR #576–#586），+13 requirement（editing 6 / reading 4 / application-shell 2 / file-management 1），已归档 `openspec/changes/archive/2026-11-10-ui-polish-batch13`
- 编辑域（`selection-roulette`）：4/4 票合并（PR #473–#474），2 条 requirement 修订（选区浮动工具条改径向轮盘、E-19 HTML 源码编辑态接入轮盘；可视化块工具条保持），已归档 `openspec/changes/archive/2026-11-08-selection-roulette`
  - 顶栏取消（G-3 改为无品牌顶栏）、状态栏五入口 + 紧凑高度 + 宽度/主题面板、页签与状态栏视觉、视频倍速、选区工具条归属与 AI 三键、placeMenu 统一落位、空行手柄悬停即开、块菜单对齐与缩进合并、色板二级保持、PDF 悬浮预览隐藏缩放条、卡片缩略图高度收窄
- 文档治理域（`design-system-governance`）：+4 requirement（DG-2…DG-5），纯文档与流程改动，无运行时变更，已归档 `openspec/changes/archive/2026-11-08-design-system-governance`（PR #442）
  - 视觉数值唯一来源 `docs/design/system/spec.md`、append-only 决案台账 `decisions.md`、GOVERNANCE 台账例外与矩阵解释条款、ui-surface 票面视觉锚点、非功能视觉缺陷通道与四要素反馈模板；C9 机检 / tokens 扩容 / e2e 锚定留后续 change

- 配置/文件域（`media-player-theme-switch`，#1973）：2/2 票合并（PR #1977 配置与默认暗色 / #1978 设置开关），+2 requirement（configuration 媒体主题配置 `mediaTheme`；file-management C-7 播放器表面主题），以真实计算样式与 4 态截图验收；已归档 `openspec/changes/archive/2026-12-02-media-player-theme-switch`
- 编辑表面域（`editor-surface-batch26`，#1981）：6/6 change 子票合并（PR #2000/#2003/#2006/#2007/#2008）+ 同批缺陷线 7 张（#1982–#1987、#1841、#1998）；主 spec +4（search-replace-float S-1 撤销右栏停靠/S-3 高度内容驱动+空态收缩/S-4 悬停右 1/3+重开清空；capture D-1 可拖拽宽高+随窗格自适应+列表跟随），先红后绿 e2e + state-coverage 验收；已归档 `openspec/changes/archive/2026-12-03-editor-surface-batch26`
- 编辑表面域（`editor-surface-batch27`，#2015）：3/3 change 子票合并（PR #2026 大纲拖拽高度+w/sw 把手 / #2028 命中高亮实底 / #2027 表格内高亮 / #2029 预览态高亮）+ 同批缺陷线 2 张（#2021 拖动禁选 / #2020 双击收起回归）；主 spec +3（capture D-1 拖拽态高度上限+左缘把手+拖高不越界；search-replace-float S-7 正文命中持久高亮新增 + S-3 命中高亮实底/表格内命中修订；reading 预览态正文命中高亮新增），四件套 + 26 条 e2e 全绿；已归档 `openspec/changes/archive/2026-12-03-editor-surface-batch27`
- 编辑表面域（`editor-surface-batch28`，#2046）：4/4 change 子票合并（PR #2064 大纲层级折叠 / #2056 大纲宽高上限持久化 / #2062 搜索浮窗宽度持久化 / #2053 结果行去序位）；主 spec +2（capture D-1 尺寸持久化+层级折叠；search-replace-float S-1 宽度持久化 + S-3 去序位），四件套 + e2e 全绿；已归档 `openspec/changes/archive/2026-12-03-editor-surface-batch28`
- 编辑域（`editor-block-tree`，#2055）：4/4 票合并（PR #2063 纯函数块树核心 / #2066 列表嵌套走块树 / #2067 分栏走块树 + 单一渲染源 / #2060 集成验证）；主 spec +1（editing E-51 块树单一真相源）~2（E-45 树推导深度与编号、E-46 块级单元+单一渲染）；块树核心无 DOM、200 篇随机文本 property/fuzz；tsc/eslint/单测 2647 / e2e（列表 3 + 分栏 2）全绿，CI（verify/e2e-smoke/rust-tests）全绿；已归档 `openspec/changes/archive/2026-12-03-editor-block-tree`
- 编辑域（`table-interaction-refine`）：6/6 子票合并（PR #2113），+1 requirement（editing 表格列宽与零滚动条）/ 1 条修订（E-7 表格行列插入改边界 pin 直插、删除走整列/整行选区；E-8 零滚动条）；四件套 + 40 条表格 e2e 全绿（CI verify/e2e-smoke/rust-tests 全绿）；已归档 `openspec/changes/archive/2026-12-04-table-interaction-refine`
- 编辑域（`table-toolbar-complete`，#2132）：4/4 子票合并（PR #2140），+1 requirement（editing 表格单元格工具条：B/I/S/U/`</>`/ƒx/T + ≡ 列对齐；删除仅整行/整列）；修复公式关闭分支 XSS 回退与格式化单元格搜索命中偏移；四件套 + 37 条表格 e2e（36 passed / 1 skipped）全绿，CI（verify/e2e-smoke/rust-tests）全绿；已归档 `openspec/changes/archive/2026-12-05-table-toolbar-complete`

## 逐域状态

### reading（15）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| A-1 | 冷启动秒开 | 🟡 | V3 沿用 |
| A-2 | GFM 完整渲染 | 🟡 | V3 沿用（marked） |
| A-3 | HTML 预览 | ✅ | change `html-css-view-support` / `html-preview-rework` |
| A-5 | 沉浸阅读模式 | 🟡 | 设计已批 `docs/design/approved/immersive-reading/` |
| A-6 | 全局字号缩放 | 🟡 | 设计已批 `docs/design/approved/font-size-scaling/` |
| A-7 | Dark/Light 主题 | 🟡 | V3 沿用 |
| A-8 | 滚动顺滑 | 🟡 | V3 沿用 |
| A-9 | 阅读进度与位置恢复 | ✅ | change `reading-view-implementation` |
| A-10 | 阅读宽度与标题配色 | ✅ | change `html-preview-rework` |
| A-11 | 预览表格宽度与自动换行 | ✅ | change `preview-table-width` |
| A-12 | 图表渲染（Pele，同步出图 / 主题变量 / 导出带图） | ✅ | change `diagram-engine-pele` |
| A-13 | 悬浮预览的离开关闭与媒体渲染（图片按宽可滚 / HTML 本地直载） | ✅ | `reading-surface-refine`（2026-11-06）；`shell-media-batch7`（归档 2026-11-08） |
| A-14 | HTML 摘要文本化 | ✅ | change `reading-surface-refine`（归档 2026-11-06） |
| A-15 | 阅读空间宽度可调（钉住/悬浮两态） | ✅ | change `workspace-ux-batch4`（归档 2026-11-07，PR #279） |
| A-16 | 正文行宽连续可调（480–2400px 滑块） | ✅ | change `workspace-ux-batch4`（归档 2026-11-07，PR #279） |
| A-17 | HTML 预览首屏不阻塞（不预热编辑器 + 骨架） | ✅ | change `workspace-ux-batch4`（归档 2026-11-07，PR #280） |
| 预览态正文命中高亮 | 预览态（阅读模式）搜索浮窗打开且查询非空时，预览正文持久高亮全部命中词，与编辑态同一视觉语义（`design-system:§6`）；查询变化 / 清空 / 关闭浮窗 / 切换模式时清除，不残留、不泄漏到编辑态 | ✅ | change `editor-surface-batch27`（归档 2026-12-03，PR #2029） |
| 独立图片页签窗格内查看 | 独立图片页签在窗格内直接查看：默认宽 `min(960px, 窗格内容宽)`，缩放 25%–400%（Ctrl/⌘+滚轮 + 捏合，普通滚轮滚动），旋转 ±90°，双击/百分比/⌘0 复位（100% + 0°），超出双向滚动；方向键平移逐次夹取、到边即停，溢出时左键拖动平移（4px 阈值、夹取、`overscroll-behavior: contain`）；顶部居中浮层控制条（默认淡出，hover 0.9 / 条上 1.0）；全屏呈现（工具条按钮、Esc 退出、背景不退出，退出后仍是当前图）；同目录切换（上一张/下一张 + ←/→ 循环切换，切图重置 100%/0°/滚动归零，单图隐藏，独立页签同步路径/标题）；缩略图抽屉（文件名/高亮/单击切图/外点关闭并把焦点交回查看器/尺寸滑块 96–240 持久化、尺寸条固定底部且默认置灰 hover 高亮/抽屉向上增高/缩略图顶部对齐/↑↓ 按行切换）；键盘无需聚焦（←/→ 切图、↑/↓ 平移、T、Esc，窗口级捕获且输入态不拦截）；双击不再弹层 | ✅ | change `image-pane-viewer`（#2112，归档 `2026-12-04-image-pane-viewer`）+ `image-pane-pan`（#2121，归档 `2026-12-05-image-pane-pan`）+ `image-viewer-browse`（#2139，PR #2141，归档 `2026-12-05-image-viewer-browse` + `image-viewer-ux-refine`（#2155，PR #2156，归档 `2026-12-05-image-viewer-ux-refine` + `image-viewer-thumbs-refine`（#2158，归档 `2026-12-05-image-viewer-thumbs-refine` + `image-viewer-controls-trim`（#2163，归档 `2026-12-05-image-viewer-controls-trim`；控制条无独立复位按钮）） |

### capture（15）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| D-1 | 大纲侧栏 | ✅ | change `editor-outline`（归档 2026-11-03）；`editor-surface-batch23`（归档 2026-11-18）；`editor-surface-batch26`（归档 2026-12-03）；`editor-surface-batch27`（归档 2026-12-03，PR #2026：拖拽态高度上限改窗格可用高、把手扩 w/sw、拖高不越窗格左界）；`editor-surface-batch28`（归档 2026-12-03，PR #2064 层级折叠 + PR #2056 宽/高度上限持久化） |
| D-2 | Headings Palette | ⬜ | 设计已批同上 |
| D-3 | Quick Capture 全局浮窗 | 🟡 | 已实现（`src/components/CaptureOverlay.tsx`） |
| D-4 | prefix 粘滞输入 | 🟡 | 已实现 |
| D-5 | inbox daily file 保存 | 🟡 | 已实现 |
| D-6 | 文件面板 QC 条目接入 | ⬜ | 依赖 B-3 |
| D-7 | QC 转正 | ⬜ | — |
| D-8 | Cmd+Shift+, Inspector | ⬜ | — |
| D-9 | QC filter 与 batch | ⬜ | — |
| D-10 | 窗口宽高可调 | 🟡 | v5.4 已实现 |
| D-11 | 面板拖拽分隔条 | 🟡 | v5.4 已实现 |
| D-12 | X 按钮保存关闭 | 🟡 | v5.4 已实现 |
| D-13 | Escape 关闭语义 | 🟡 | v5.4 已实现 |
| D-14 | Capsule tooltip 移除 | 🟡 | v5.4 已实现 |
| D-15 | 一次批量混合 prefix 录入 | ✅ | change `capture-mixed-prefix-input` |
| D-1 修订（层级折叠） | hover 标题层级徽标变 ▼、点击折叠 / 展开子级；仅列表层、不改文档、不持久（重开全展开）；折叠隐藏子级不参与跟随定位（定位到最近可见祖先） | ✅ | change `editor-surface-batch28`（归档 2026-12-03，PR #2064） |
| D-1 修订（尺寸持久化） | 大纲宽 `outlineW`（默认 240，[160,600]）/ 高度上限 `outlineMaxH`（默认 420，[120,1200]）落配置并持久化；高度取「内容高 / 保存上限 / 窗格可用高」三者较小者，内容不足自动收缩 | ✅ | change `editor-surface-batch28`（归档 2026-12-03，PR #2056） |

### application-shell（13）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| G-1 | 移除左侧栏逻辑 | ⬜ | 设计已批 `docs/design/approved/shell-ui/` |
| G-2 | 无右侧边栏 | ⬜ | 设计已批同上 |
| G-3 | 无品牌顶栏（内容贴顶；原「单一顶栏」已由本变更取代）；窗口按钮按左栏钉住落点、首标签避让 | ✅ | `ui-polish-batch6`（归档 2026-11-08）；`ui-polish-batch15`（归档 2026-11-12，PR #692） |
| N-9 | 栏目更多操作菜单按视口边界翻转 | ✅ | change `ui-polish-batch15`（归档 2026-11-12，PR #693） |
| 状态栏 | 六入口（含自动布局）/ ≤26px / 双击显隐 / 宽度面板 / 主题悬停面板 + 单击循环 | ✅ | `ui-polish-batch6`（归档 2026-11-08）；`shell-media-batch7`（归档 2026-11-08） |
| G-5 | 正文分栏（可选） | ⬜ | 设计已批同上 |
| B-2 | 空状态继续区分块 | 🟡 | 设计已批 `docs/design/approved/empty-state/` |
| B-4 | 内置示例文件释放 | 🟡 | `src-tauri/samples/` 已就位 |
| B-5 | 空状态设计规则 | 🟡 | 设计已批 `docs/design/approved/empty-state/` |
| G-6 | 顶栏职责与页签身份（页签标题固定 120px + 省略号、页签间距 32px；完整名在信息窗） | ✅ | change `reading-surface-refine`（归档 2026-11-06）；`editor-surface-batch22`（归档 2026-11-18，PR #1086）；`tab-title-info-surface`（归档 2026-11-18，PR #1108/#1109/#1110）；`surface-refine-1120`（归档 2026-11-20：页签不伸展 + `--tab-max-width` 上限 + 保底 `min(96px, 内容宽)`，短标题按实际宽度） |
| G-7 | 图标语义与全屏可用性 | ✅ | change `reading-surface-refine`（归档 2026-11-06）；`shell-editor-batch5`（2026-11-08） |
| G-8 | 页签拖拽轨迹与落点反馈 | ✅ | change `workspace-ux-batch4`（归档 2026-11-07，PR #278）；`shell-editor-batch5`（2026-11-08） |
| G-9 | 页签与栏目视觉贴合主题 | ✅ | change `workspace-ux-batch4`（归档 2026-11-07，PR #281） |
| G-10 | 沉浸模式 chrome 收纳（状态栏 / 未钉住左栏）与每栏独立页签条 | ✅ | `workspace-ux-batch4`（2026-11-07）；`shell-editor-batch5`（2026-11-08）；`shell-media-batch7`（归档 2026-11-08） |
| G-11 | 文件卡片工具条按类型收敛 | ✅ | change `workspace-ux-batch4`（归档 2026-11-07，PR #282） |
| G-12 | 分栏语义与分隔线独立性 | ✅ | change `workspace-ux-batch4`（归档 2026-11-07，PR #278） |

### navigation（5）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| B-1 | 启动面板（欢迎页） | 🟡 | 设计已批 `docs/design/approved/empty-state/` + `0-welcome.md` 就位 |
| B-3 | 统一文件面板（Cmd+P） | ⬜ | 无实现 |
| B-6 | 三视图切换 | ⬜ | 无实现 |
| B-7 | Ctrl+1~9 直开条目 | ⬜ | 无实现 |
| B-8 | 后退/前进历史导航 | ⬜ | 无实现 |
| N-1 | 本机最近文件自动发现 | ✅ | change `reading-surface-refine`（归档 2026-11-06） |
| N-2 | 阅读空间预览触发区与列表回顶 | ✅ | change `reading-surface-refine`（归档 2026-11-06） |
| N-3 | 本机标题与正文检索 | ✅ | change `reading-surface-refine`（归档 2026-11-06） |
| N-4 | 悬浮预览窗缩略图宽度模型 | ✅ | `ui-polish-batch6`（归档 2026-11-08） |
| N-5 | PDF 悬浮预览隐藏缩放工具条 | ✅ | `ui-polish-batch6`（归档 2026-11-08） |
| N-6 | 卡片缩略图高度 48（与文字不重叠） | ✅ | `ui-polish-batch6`（归档 2026-11-08） |
| N-7 | 视频默认档连播下一个视频 + 竖拍适配 | ✅ | change `ui-polish-batch15`（归档 2026-11-12，PR #683） |
| N-8 | PDF 按钮栏固定显示 / 隐藏与快捷键（视图级） | ✅ | change `ui-polish-batch15`（归档 2026-11-12，PR #691） |

### configuration（4）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| CF-1…CF-5 | 配置三层/原子写/快照回滚/校验/热应用 | ✅ | 既有实现（V3 沿用） |
| CF-6 | 阅读设置归属与设置窗自适应 | ✅ | change `reading-surface-refine`（归档 2026-11-06） |
| CF-7 | 提示信息显示时长可配置（0.1–10 秒 / 1 位小数 / 校验回落 / 快照回滚） | ✅ | change `ui-polish-batch15`（归档 2026-11-12，PR #687） |
| CF-8 | 轮盘开关快捷键与默认形态配置 | ✅ | change `ui-polish-batch15`（归档 2026-11-12，PR #684） |
| mediaTheme | 媒体主题配置：固定暗色（缺省）/ 跟随应用主题，枚举校验与补丁边界 | ✅ | change `media-player-theme-switch`（归档 2026-12-02） |

### layout（12）

> change `layout-portal`（spec issue #170 / 收尾票 #186）：16/16 票已实现并合并（含收尾阶段的 #204–#209），已归档 `openspec/changes/archive/2026-11-05-layout-portal`。逐条证据见 [layout-portal-acceptance.md](./layout-portal-acceptance.md)。

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| L-1 | 门户四块齐全，无「来源」 | ✅ | [e2e/portal.spec.ts](../../e2e/portal.spec.ts) |
| L-2 | 工作区 pane 递归树（N 栏/多页签/全屏/拖拽换位/四向落区/240px/持久化） | ✅ | [e2e/pane-tree.spec.ts](../../e2e/pane-tree.spec.ts)、[e2e/pane-drag.spec.ts](../../e2e/pane-drag.spec.ts) |
| L-3 | 阅读空间三态/双布局/三密度/卡片规格/滑杆下拉「设为默认」 | ✅ | [e2e/reading-rail.spec.ts](../../e2e/reading-rail.spec.ts)、[e2e/rail-cards.spec.ts](../../e2e/rail-cards.spec.ts) |
| L-4 | 网格下拉/bento 三型/缩略图优先/首卡选中/键盘行切换/动态编号 | ✅ | [e2e/grid-overview.spec.ts](../../e2e/grid-overview.spec.ts)、[e2e/grid-keyboard.spec.ts](../../e2e/grid-keyboard.spec.ts) |
| L-5 | 悬浮预览窗真内容/四边四角缩放/贴栏锚定/拖动保持/hover 动作区/双开关独立 | ✅ | [e2e/floating-preview.spec.ts](../../e2e/floating-preview.spec.ts) |
| L-6 | AI 唯一入口/小窗 285×260/停靠脱离/人话确认卡/撤销+快照/视图改写 | ✅ | [e2e/ai-forms.spec.ts](../../e2e/ai-forms.spec.ts) |
| L-7 | 设置左导航 10 区/跟随系统外观 | ✅ | [e2e/settings-scene.spec.ts](../../e2e/settings-scene.spec.ts)、[e2e/settings-content.spec.ts](../../e2e/settings-content.spec.ts) |
| L-8 | 扩展拖入即用/导出/AI 生成 | ✅ | [e2e/extensions-manage.spec.ts](../../e2e/extensions-manage.spec.ts) |
| L-9 | 图标 universe-icon/标签三级/类型色/无 emoji | ✅ | [e2e/icon-system.spec.ts](../../e2e/icon-system.spec.ts) |
| L-10 | 快捷键完整表可执行/tooltip 显示/`?` 总览 | ✅ | [e2e/shortcuts.spec.ts](../../e2e/shortcuts.spec.ts) |
| L-11 | 哲学 12 红线全过 | ✅ | [layout-portal-acceptance.md](./layout-portal-acceptance.md) §二 |
| L-12 | 生成物离线单文件（contentweave 部分） | ⬜ Out of Scope | 批准设计 §14 第 12 条 + §15；contentweave 单文件生成不属于本 change，显式记录不阻塞 |

### file-management（7）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| C-1 | 打开文件 | ✅ | change `file-format-support` / `pdf-viewer-text-selection` |
| C-2 | 拖拽打开 | 🟡 | V3 沿用 |
| C-3 | 自动保存 | 🟡 | V3 沿用（2s debounce） |
| C-4 | 新建文档 | ✅ | change `shell-editor-batch5`（归档 2026-11-08） |
| C-5 | 全部文件视图 | ⬜ | 依赖 B-3 |
| C-6 | 视频预览播放器（六档倍速 / 上下集 / 截图 / 旋转缩放亮度 / 容器自适应） | ✅ | `video-preview-player`；`ui-polish-batch6`；`shell-media-batch7`（归档 2026-11-08） |
| C-7 | 媒体播放器表面主题：默认固定暗色；可跟随应用主题；body 浮层同源取色 | ✅ | change `media-player-theme-switch`（归档 2026-12-02） |

### editing（12）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| E-1 | 源码模式 | 🟡 | V3 沿用 |
| E-2 | GFM L2 编辑 | 🟡 | `src/editors/decorations/` 已实现 |
| E-3 | 保存文件与写入保护 | 🟡 | V3 沿用（原子写入） |
| E-4 | HTML 源码编辑 | ✅ | `@codemirror/lang-html` + `case "html"`；change `html-edit-loop`（归档 2026-11-04） |
| E-6 | 编辑内核与插入入口（块级装饰 / 斜杠菜单 / 智能输入） | ✅ | change `md-kernel-port` |
| E-7 | 编排层交互契约（块手柄 / 菜单栈 / 浮层裁剪 / 共享色板） | ✅ | change `md-orchestration`（归档 2026-11-03） |
| E-8 | 编辑态与预览态同貌（同一张纸 / 同一套排版 / 块级组合规则） | ✅ | change `editor-preview-parity`（归档 2026-11-02） |
| E-9 | 单元格工具条（已整体移除：无合并 / 无背景色） | ✅（移除） | change `editor-block-parity`（归档 2026-11-06；#140 实施移除） |
| E-10 | 编辑器大纲浮层（右上角入口 / 跳转 / 跳过代码块；层级标识仅悬停显示且更浅；拖动插入位置指示条 + 正文顺序同步；高度随窗格自适应；指示条按关爱缩放换算；浮层档阴影分层；边框加深与内容色阶降级） | ✅ | change `editor-outline`（归档 2026-11-03）；`shell-editor-batch5`（2026-11-08）；`editor-surface-batch23`（归档 2026-11-18，PR #1097）；`editor-surface-batch26`（归档 2026-12-03）；`editor-surface-batch21`（归档 2026-12-07，PR #2229/#2232/#2233）；`outline-separation`（归档 2026-12-08，PR #2279：未钉住与钉住态均 1px `--app-border-strong`、条目文字降 `--app-text-3`） |
| E-7 修订 | 块菜单贴手柄居中、二级面板、hover 稳定性 | ✅ | change `editor-interaction-fixes`（归档 2026-11-03） |
| E-7 修订 | 表格行列插入改边界 pin 直插；删除走整列/整行选区 | ✅ | change `table-interaction-refine`（归档 2026-12-04，PR #2113） |
| 表格列宽与零滚动条 | 相邻两列此消彼长、最小 50px、注释行持久化、零滚动条 | ✅ | change `table-interaction-refine`（归档 2026-12-04，PR #2113） |
| 表格单元格工具条 | 行内 B/I/S/U/`</>`/ƒx/T + ≡ 列对齐；删除仅整行/整列；最后一列保护 | ✅ | change `table-toolbar-complete`（归档 2026-12-05，PR #2140） |
| E-11 | 块菜单结构与图标体系 | ✅ | change `editor-block-parity`（归档 2026-11-06）；`shell-editor-batch5`（2026-11-08） |
| E-12 | 单元格富文本编辑 | ✅ | change `editor-block-parity`（归档 2026-11-06） |
| E-13 | 全角标点修正 | ✅ | `transactionFilter`（PR #121）；`shell-editor-batch5`（2026-11-08） |
| E-14 | 浮层定位优先级（不遮挡不越界 > 对齐 > 最近） | ✅ | PR #134 + `e2e/shortest-path.spec.ts` |
| E-15 | HTML 编辑闭环（iframe 预览 / 相对资源 / 编辑后可见） | ✅ | change `html-edit-loop`（归档 2026-11-04，PR #159） |
| E-16 | HTML 可视化编辑（点选 / 改字 / 拆块 / 保存零残留） | ✅ | change `html-visual-editing`（PR #168/#169/#188/#189）；ADR 0010；`shell-editor-batch5`（2026-11-08） |
| E-17 | 块手柄召唤区域与滑入菜单 | ✅ | change `reading-surface-refine`（归档 2026-11-06） |
| E-18 | 正文选区胶囊 | ✅ | change `reading-surface-refine`（归档 2026-11-06） |
| E-19 | HTML 可视化编辑工具条（换标签 / 改样式 / 改属性） | ✅ | change `html-edit-toolbar`（归档 2026-11-07，PR #264） |
| E-20 | HTML 可视化编辑：拖拽移动节点 | ✅ | change `html-visual-move-capture`（归档 2026-11-07，PR #266） |
| E-21 | HTML 可视化编辑：区域截图 | ✅ | change `html-visual-move-capture`（归档 2026-11-07，PR #266） |
| E-22 | HTML 可视化编辑：工具条按节点类型分化 | ✅ | change `html-toolbar-by-node-type`（归档 2026-11-07，PR #269） |
| E-23 | 颜色面板二级保持 | ✅ | `ui-polish-batch6`（归档 2026-11-08） |
| — | 编辑态工具条归属（md 12 键 / html 只在 html 态；编号让位） | ✅ | `ui-polish-batch6`（归档 2026-11-08） |
| E-24 | 图片块编辑（选中态/属性语法/四边四角缩放/无损裁剪/描述行/粘贴） | ✅ | change `image-block-editing`（归档 2026-11-12，PR #680/#681） |
| E-25 | 撤销与重做同时响应 Ctrl 与 Cmd | ✅ | `ui-polish-batch6`（归档 2026-11-08） |
| E-26 | 轮盘召唤与动作搜索（显式入口 / 9 行上限 / 固定快捷键列） | ✅ | change `ui-polish-batch15`（归档 2026-11-12，PR #684/#685） |
| E-27 | 音视频静音与音频收尾（按文件隔离 / 音频即时暂停） | ✅ | change `ui-polish-batch15`（归档 2026-11-12，PR #689/#690） |
| E-28 | 轮盘历史剪切与颜色二级透明项可辨识 | ✅ | change `ui-polish-batch15`（归档 2026-11-12，PR #686） |
| 缺陷修复 | 大纲缩放拖拽期间禁用文本选择（pointerup 恢复），不再误选中文档文字（#2016） | ✅ | change `editor-surface-batch27` 缺陷线（PR #2021） |
| 缺陷修复 | 搜索浮窗 resize 后双击标题栏仍能收起内容区（收起态高度回自适应，展开恢复拖拽尺寸，#2017） | ✅ | change `editor-surface-batch27` 缺陷线（PR #2020） |

| E-45 修订（块树） | 列表层级缩进与编号一致性：Tab/Shift-Tab 按 marker 宽度递进/回退，深度由块树推导（封顶 6），三态空项回车，编号随结构重算；第 3 层（含）以上无序列表续写文字跟在标记之后 | ✅ | change `editor-block-tree`（归档 2026-12-03，PR #2066）；`editor-surface-batch21`（归档 2026-12-07，PR #2228） |
| E-45 修订（层级不限制） | 深度口径统一为块树（标注/容器/内嵌编辑器同源），层级不限制；缩进按 `--list-depth` 计算式，约 8 层视觉饱和；深层编号不丢段 | ✅ | change `list-depth-nolimit`（归档 2026-12-07，PR #2261，fixes #2248 #2249） |
| E-46 修订（块树） | 分栏编辑防双活与 stale：单元格块级切分、栏内多格式复用预览渲染、编辑/预览列归属一致 | ✅ | change `editor-block-tree`（归档 2026-12-03，PR #2067） |
| E-51 块树单一真相源 | 分栏与列表嵌套由同一派生块树驱动（无 DOM、可单测+fuzz），替代两套渲染真相源 | ✅ | change `editor-block-tree`（归档 2026-12-03，PR #2063） |

### doc-property-panel（54）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| P-1…P-10 | 文档属性面板（三模式只读渲染 / A·B 两态与显隐配置 / 八类类型与智能编辑 / 行操作与选择模式 / 标签彩色胶囊与建议输入 / 字段改名与别称识别 / 新建默认与属性模板 / 外部字段收编 / 写回与数据无损 / A·B 视觉锚点） | ✅ | change `doc-property-and-search-panel`（12/12 票合并，归档 2026-11-17，主规格已同步） |
| P-3/P-4/P-6/P-10 修订 + 解析容错 | 文档属性精修：字段行去类型文字/垂直居中/字号跟随正文/删除悬停、footer 与按钮顺序统一、L/T 字形与全选图标、日期选择器改版（日期字段自绘、年月可切）、外部 frontmatter 兜底解析与别称扩展、列表值容错、改名锁扩展名 | ✅ | change `doc-property-refine-1121`（8/8 票，PR #1265–#1271，归档 `openspec/changes/archive/2026-11-20-doc-property-refine-1121`） |
| P-3 修订 | 日期时间字段改单一面板选择器（月历网格 + 时分步进，组合提交 `YYYY-MM-DDTHH:mm`）；YAML 校验补日期时间 | ✅ | change `editor-surface-batch23`（归档 2026-11-18，PR #1095） |
| P-R1…P-R5 | 属性面板验收修订（布尔值图形与提示分离 / 操作条图标注册表化 / 编辑态隐藏 frontmatter 源码块 / 模板字段类型 UI 与内置可编辑 / 别名映射表 propAliasMap 应用配置） | ✅ | change `doc-property-refine`（6/6 票，PR #1031/#1032/#1033/#1035/#1036；来源票 #1019/#1021/#1022/#1023/#1024） |
| P-D1…P-D5 | 属性面板同批缺陷修复（B 态托管日期只读 / 行尾删除按钮 / 溢出文档页边界 / 新增字段入口 / 拖拽光标） | ✅ | 缺陷批次 PR #1025/#1026/#1027/#1028/#1029（来源票 #1015/#1016/#1017/#1018/#1020） |
| P-3 / 托管日期修订 | 日期与日期时间值区可编辑：直接键入/粘贴归一化（`/` 容错、可选秒）、空输入写回空值、非法回退提示、日期日格单击即提交并关闭、双击值区聚焦时分/日格、一次提交；托管日期仍无输入/粘贴/双击入口 | ✅ | change `doc-property-datetime-entry`（3/3 票，PR #1305/#1307/#1309，归档 `openspec/changes/archive/2026-11-21-doc-property-datetime-entry`） |
| P-11 | 页签信息窗字段显隐入口（隐藏/显示字段 + N 个字段 + `⌘⇧Y`，`eye`/`eyeOff` 成对状态图标，仅活动页签渲染） | ✅ | change `doc-property-refine-1121b`（9/9 票，PR #1322–#1331，归档 `openspec/changes/archive/2026-11-21-doc-property-refine-1121b`） |
| P-1/P-2/P-3/P-4/P-5/P-6/P-10 修订 + 3 新增 | 13 类字段与内联选择区；日期时间面板 v2（7 行胶囊滚轮、23/59 循环、头部对齐、Esc、提示短语、输入宽度）；预览折叠常显与无 frontmatter 嵌入；B 值区整列可点；footer 收口；created/updated 回退与首存写回 | ✅ | change `doc-property-field-types`（12/12 票，PR #2198–#2201/#2214/#2216–#2222，归档 `openspec/changes/archive/2026-12-07-doc-property-field-types`） |
| P-2/P-3/P-4/P-5/P-6/P-10/P-11 修订 + 13 新增 | 文档属性反馈 2026-12-08：A 模式停用并固定 B；13 类字段与数字/附件图标；日期面板 v3；面板内双击稳定；单选双通道；文件单击与四类输入满格；胶囊滑出关闭钮；预览态多选只读胶囊；移除末尾提示行但保留落点；footer 日期垂直居中；托管日期仅用文件元信息；标题四路同步且新建不写 title；标签自动键 tags | ✅ | change `doc-property-feedback-1208`（13/13 票，归档 `openspec/changes/archive/2026-12-08-doc-property-feedback-1208`） |
| P-2/P-3/P-4/P-5/P-6/P-8/P-10 修订 | 文档属性反馈 2026-12-09：胶囊视觉统一（圆角/字号/关闭钮）；日期时间面板 v4（缩放高度一致、循环无空白、间距加倍）；日期输入字号一致；数字图标 123；列表链接显示文档名而 YAML 保留 `[[ ]]`；多选点击稳定；字段类型覆盖改路径迁移保持（标签/多选/电话不丢）；新增字段选择区隐藏单选（存量保留可用） | ✅ | change `doc-property-feedback-1209`（7/7 票 #2333–#2339，PR #2350–#2355，归档 `openspec/changes/archive/2026-12-09-doc-property-feedback-1209`） |
| 文档属性默认折叠策略修订 + 2 新增 | 2026-12-15 MD 批阅反馈：仅托管日期/无字段文档属性默认折叠并自动隐藏（滑入显现折叠标题行+倒三角、按文档记忆、docKey 隔离、新建光标落属性面板下一行行首）；双击标题行切换折叠/展开（控件不误触、单击空白不触发）；footer 修改日期在前/创建日期在后、M/C 标记随日期移动 | ✅ | change `doc-property-feedback-1215`（3/3 实施票 + 收口，归档 `openspec/changes/archive/2026-12-16-doc-property-feedback-1215`；规格 issue #2718） |

### search-replace-float（6）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| S-1…S-5 | 字面搜索/替换浮窗（⌘F 浮窗与默认位置 / 不分大小写子串扫描 / 双行结果与行尾快捷键 / 单事务替换与 diff 预览 / 局部快捷键 scope） | ✅ | change `doc-property-and-search-panel`（12/12 票合并，归档 2026-11-17，主规格已同步） |
| S-1/S-3 修订 | 浮窗壳复用悬浮预览窗视觉范式与 8 向缩放；选中行即显键帽式回车图标（↑↓ 换选/直达，悬停更新 `activeIndex`）；点击定位归属所属窗格；顶栏标题 / 关闭钮位次 / 输入框一键清空；结果区与快捷键字号 +1 档 | ✅ | change `search-float-refine`（PR #1010/#1011 合并，归档 2026-11-17，主规格已同步）；`editor-surface-batch22`（归档 2026-11-18，PR #1087）；`editor-surface-batch23`（归档 2026-11-18，PR #1096）；`editor-surface-batch26`（归档 2026-12-03） |
| S-6 | 浮窗状态栏快捷键说明与自动显隐；结果行上下文片段预览态行内渲染（命中高亮保留）；状态栏文案去「（局部 · 浮窗内）」 | ✅ | change `search-float-refine`（PR #1013 合并，归档 2026-11-17，主规格已同步）；`editor-surface-batch23`（归档 2026-11-18，PR #1096） |
| S-3 修订（命中高亮实底） | 结果行上下文片段与悬浮全文预览的命中高亮改实底高对比（`--app-accent-fill` + `--app-on-accent`，`design-system:§6`），亮暗双主题可辨，深底色块内不失效 | ✅ | change `editor-surface-batch27`（归档 2026-12-03，PR #2028） |
| S-7 正文命中持久高亮 | 编辑态正文持久高亮全部命中词（实底高对比，非仅结果行 `<mark>`）；表格单元格内命中同样渲染（复用 `setSearchHighlight` 同一份区间，不另立状态源）；查询变化 / 清空 / 关闭 / 切换模式时清除 | ✅ | change `editor-surface-batch27`（归档 2026-12-03，PR #2028 实底 + PR #2027 表格内） |
| S-1 修订（宽度持久化） | 浮窗宽度 `searchFloatW`（默认 300，[280,900]）落配置并持久化，每次打开用保存宽度；高度仍内容驱动（#1992 语义不变）；重开清关键词（#1994）不动 | ✅ | change `editor-surface-batch28`（归档 2026-12-03，PR #2062） |
| S-3 修订（去序位） | 结果行移除「序位 `1/7`」徽标（`L行号 · 块标题` 后不再渲染序位）；行尾 `⌘N`/`↵` 键位徽标与其余结果行语义不变 | ✅ | change `editor-surface-batch28`（归档 2026-12-03，PR #2053） |

### docs-governance（7）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| G-1 | 文档体系结构 | ✅ | change `docs-migration-governance` |
| G-2 | 引用与索引有效性门禁 | ✅ | 同上 |
| G-3 | 开发者上下文路由 | ✅ | 同上 |
| DG-2 | 设计系统为视觉数值唯一来源 | ✅ | change `design-system-governance`（归档 2026-11-08）；`docs/design/system/spec.md` |
| DG-3 | append-only 决案台账 | ✅ | 同上；`docs/design/system/decisions.md` |
| DG-4 | 票面视觉锚点 | ✅ | 同上；`AGENTS.md`、`docs/agents/defect-workflow.md`（C9 机检待后续） |
| DG-5 | 视觉偏差缺陷承接 | ✅ | 同上；`docs/agents/defect-workflow.md`、`docs/agents/ui-feedback.md` |

### extensions（3，2026-11-03 新增）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| X-1 | 数据文件扩展点（snippets / templates） | ✅ | change `extension-points`（归档 2026-11-03）；`src-tauri/src/extensions.rs`、`src/lib/extensions/` |
| X-2 | 主题 token 覆盖（`theme.toml` 白名单） | ✅ | 同上；`src/lib/extensions/theme-tokens.ts` |
| X-3 | 核心能力开关（幂等 enable/disable） | ✅ | 同上；`src/lib/capabilities.ts`、`src/components/SettingsDialog.tsx` |

### browser-tab（6，2026-12-11 新增）

| 编号 | 需求 | 状态 | 证据 |
|---|---|---|---|
| BR-1 | 新建浏览器页签（QuickOpen 命令 + ⌘⌥T 快捷键） | ✅ | change `browser-in-tab`（归档 2026-12-11）；`e2e/tauri/browser-tab.spec.ts` |
| BR-2 | 地址栏导航（URL 直达 / 非 URL 走默认搜索引擎） | ✅ | 同上；`src/components/Content/BrowserView.tsx`、`src/lib/browserHost.ts` |
| BR-3 | 前进 / 后退 / 刷新 | ✅ | 同上；`src-tauri/src/commands/browser_cmd.rs` |
| BR-4 | bounds 同步与可见性（切页签隐藏 / resize / 分屏 / 全屏） | ✅ | 同上；WKWebView 真机交互需手动确认 |
| BR-5 | 关闭页签销毁子 webview | ✅ | 同上；App 层 browser 页签对账 |
| BR-6 | URL 白名单（仅 http/https） | ✅ | 同上；Rust `validate_url` 单测 |
| BR-7 | 全局浏览器历史（⌘Y：搜索 / 点击打开 / 删单条 / 清空） | ✅ | change `browser-history-session`（归档 2026-12-12）；原生历史小窗（独立窗口避开子 webview 遮挡，全屏辅助随行）；`e2e/tauri/browser-history.spec.ts` |
| BR-8 | 历史窗口原生小窗（⌘Y 系统层接管、主题跟随、系统圆角、全屏随行） | ✅ | 同上；⌘Y 走 global_shortcut（浏览器页签可见时主 webview 收不到带 ⌘ 的 keydown）；`src-tauri/src/lib.rs` |
| BR-9 | 清站点数据连带历史清除 | ✅ | 同上；`browser_clear_site_data` |
| BR-10 | 会话恢复（浏览器页签 URL + 标题跨重启，非激活页签显示原网页标题） | ✅ | 同上；`stores/index.ts` paneLayout 序列化 `{ path, title }`（旧格式双向兼容） |
| BR-11 | 外部 scheme 确认路由（mailto:/tel: 走系统应用） | ✅ | 同上；`browser://external` 确认条；about:/blob: 静默处理 |
| BR-12 | 页签休眠两级降级（隐藏超阈值暂停媒体/动画；更长阈值销毁重建） | ✅ | change `browser-batch3-resources`（归档 2026-12-12）；阈值 `browserSleep` 可配（校验正整数 + A<B）；Rust 404 单测；休眠真机复核记 follow-up |
| BR-13 | 下载落盘系统下载目录 + 开始/完成提示（302 重定向支持） | ✅ | 同上；wry 下载 delegate 无重定向处理，改 reqwest 自实现（#2493）；保存位置对话框列后续增强 |
| BR-14 | 页内查找（⌘F 分流 + mark 高亮 + 上一个/下一个 + 大文档虚拟化） | ✅ | change `browser-batch4-page-interaction`（归档 2026-12-13，#2498）；Custom Highlight API 真机不可见，改 mark 包裹引擎（内联样式）；注入桥 'find' 回传；⌘F 三路：主界面 / guest 注入拦截（子 webview 焦点）经桥 'hotkey' |
| BR-15 | 右键菜单（系统原生承载：拷贝链接/图片地址、新窗口打开→策略路由进新页签） | ✅ | 同上（#2501）；晨测裁定弃自绘——自绘菜单被原生子 webview 恒遮挡，原生菜单全场景覆盖；CONTEXT_JS 已移除 |
| BR-16 | 链接路由策略（target=_blank/window.open 默认新页签，current-tab 可配） | ✅ | change `browser-batch5-navigation`（归档 2026-12-13，#2502）；`browserLinkRouting.policy` 可配；单通道=on_new_window（页面级劫持与 popup 双发是双开根源）；Rust 1.5s 去重兜底 |
| BR-17 | 地址栏输入建议与地址显示（行内补全含裸词/www 剥离 + 切页签提示 + 非聚焦隐 https 前缀 + 公网 http 警示） | ✅ | 同上（#2504/#2505）；补全含「候选行」兜底路径 |
| BR-18 | 站点图标（favicon 拉取落盘缓存 + 页签/历史/地址栏三处消费，失败回落 globe） | ✅ | change `browser-batch6-polish`（归档 2026-12-13，#2506）；Rust browser_favicon（缓存命中不联网/魔数 MIME/1MB 上限） |
| BR-19 | 清站点数据入口（QuickOpen 两步确认 + 页签销毁重建 + 结果提示；dev 魔法词保留） | ✅ | 同上（#2509） |
| BR-20 | 子 webview 网页元素全屏（requestFullscreen 支持） | ✅ | change `browser-batch4-page-interaction` 交付后晨测补（#2502 六轮）；WKWebView 默认禁 HTML5 全屏 API——with_webview objc 补设 elementFullscreenEnabled（仅 macOS） |
| BR-21 | 初始页（搜索框 + 常用站点 + 设置入口；不载默认地址） | ✅ | change `browser-batch7-startpage`（归档 2026-12-13，#2563）；空 path 语义（首次导航才建子 webview）；browserHome 可配直达 |
| BR-22 | 浏览器设置（双入口模态面板 + 默认主页写回即时生效） | ✅ | 同上（#2565）；suppressBrowserWebviews 显性模态 |
| BR-26 | 浏览器弹层层级下沉（网页透出 + DOM 弹层在网页之上可交互；方案 A） | ✅ | change `browser-native-overlays`（归档 2026-12-14，重启自 backup/pre-sink-rollback）；hitTest 挖除（superview→视口坐标转换）+ 全局/区域两级豁免（useSinkExemptRect）；restore 单次 addSubview 重挂载（removeFromSuperview 无窗中间态崩溃）；关页签先 `_close` 拆页面停媒体（wry Drop 故意 retain WKWebView）；真机晨验四轮修复沉淀见 tasks.md 归档 |

---

## 下一步建议（待开发 16 项）

按依赖顺序：**B-3（统一文件面板）是当前最大缺口**——它同时阻塞 D-6、C-5，且是"无侧栏"导航体系的枢纽。建议从 `/opsx-propose` 建立 `unified-file-panel` change 开始，实现后 D-6/C-5 一并归入。

## 未立项需求（🗒 已登记，尚未建 change）

> 这些需求散落在历史/零散文件中，尚未进入 `openspec/` 闭环。**新建需求先登记到这里，再 `/opsx-propose` 立项。**

### 展卷仪式系统（来源：`docs/阅读写作软件「展卷仪式」功能需求清单.md`，P1 差异化）

| 编号 | 需求 | 状态 | 对应阶段 |
|---|---|---|---|
| I-1 | 展卷动画（三档速度、光影配套、避坑约束） | 🗒 | P1 |
| I-2 | 收卷仪式（写作/阅读专属配套） | 🗒 | P1 |
| I-3 | 自动专注联动 | 🗒 | P1 |
| I-4 | 启动开屏前置仪式（底色/动画/封面/音效） | 🗒 | P1 |
| I-5 | 沉浸式听觉氛围模块 | 🗒 | P1 |
| I-6 | 个性化设置开关（全部可独立开关） | 🗒 | P1 |

> 注：`docs/MVP-需求跟踪表.md` 原模块 I（I-1~I-3）与此同源，现已随该表 superseded。

### 安全与缺陷修复（来源：`TODOS.md`，评审遗留，本质是 bug 修复而非新功能）

| 编号 | 需求 | 状态 | 优先级 |
|---|---|---|---|
| S-1 | HTML 预览 iframe 隔离加固（asset 协议 scope 收紧） | 🗒 | P0 |
| S-2 | inbox 日期参数路径穿越校验 | 🗒 | P0 |
| S-3 | 翻译端点 SSRF 防护接线 | 🗒 | P0 |
| S-4 | capability 缺窗口权限（关闭/拖拽/缩放被 ACL 拒绝） | 🗒 | P0 |
| S-5 | archive/delete IPC 参数缺失致静默失效 | 🗒 | P0 |
| S-6 | 批量提交后第 2+ 条无法编辑/归档/删除 | 🗒 | P1 |
| S-7 | media:// 编码双斜杠致视频预览 404 | 🗒 | P1 |
| S-8 | media 协议无 Range 请求整文件读入内存 | 🗒 | P1 |
| S-9 | read_file_base64 / register_media_path 无来源校验 | 🗒 | P1 |
| S-10 | OpenAI 翻译路径不可用 + key 未走 keyring | 🗒 | P1 |
| S-11 | highlight.ts 源码含字面 NUL 字节 | 🗒 | P1 |
| S-12 | 其余 P2/P3 项（死代码/DRY/防抖/性能/文件大小来源） | 🗒 | P2/P3 |

> 建议：S-1~S-5 这类 P0 安全项修复是"修复既有实现"，不需要建独立需求 change，但修复完成后应**登记实现状态**；如需走 OpenSpec 记录，按 `docs-governance` 域的变更流程补 change。

## 遗留散件去向（历史文件，勿当活文档）

| 文件 | 性质 | 状态 | 去向 |
|---|---|---|---|
| `docs/CORE-REQUIREMENTS-clairis.md` | 全量需求旧稿 | ✅ 已 superseded + redirect | → `docs/product/` + `openspec/specs/`，仅历史存根 |
| `docs/MVP-需求跟踪表.md` | 人工跟踪表 | ✅ 已 superseded + redirect | → 本表，仅历史对照 |
| `docs/capture-overlay-SPEC.md` | Capture Overlay v5.5 实施规格 | ⏳ 待处理 | → 应 superseded + redirect 到 `openspec/specs/capture/spec.md`（2026-09-02 起） |
| `docs/阅读写作软件「展卷仪式」功能需求清单.md` | P1 展卷仪式需求稿 | 🗒 待立项 | 需求已登记本节，建 change 后该文件可 superseded |
| `TODOS.md` | 评审遗留缺陷清单 | 🗒 活（缺陷清单） | 缺陷已登记本节；修复后逐项勾销 |

> 历史：本表取代 `docs/MVP-需求跟踪表.md`（已 superseded，仅作历史对照）。
- 键位面与反棘轮及新建默认域（`surface-migration-batch2-v1`）：8/8 票合并（PR #1790–#1797），DS-12..14 键位面/反棘轮 + C-4 新建默认 + navigation 快捷键家族；已归档 `openspec/changes/archive/2026-11-29-surface-migration-batch2-v1`
- 编辑/数据面域（`selection-toolbar-v2`）：11/11 票（spec #2213 / 子票 #2202–#2212 + 追加 #2215 单元格换行 / #2236 既有失败跟踪），+1 requirement（editing 选区胶囊工具条 v2：默认胶囊、两层排布、图标状态化、下划线/颜色/对齐三二级面板），DS-7 胶囊面修订（默认集 15→16 两层、默认工具条改 capsule）；修 4 处（默认轮盘→胶囊、DS-7 项集、格式刷错接清格式、下划线样式化 `<u style>` 渲染）；`table-interaction-v2/1.9` 单元格 Shift+Enter 行内 `<br>` 换行；已归档 `openspec/changes/archive/2026-12-07-selection-toolbar-v2`
- 编辑表面第二十一批（`editor-surface-batch21`）：10/10 票合并（PR #2238–#2247，含制品 #2235），E-10 大纲高度自适应/指示条缩放/浮层分层 + E-45 第 3 层续写 + DS-10 关爱「超大」档 1.4 同步入主规格；已归档 `openspec/changes/archive/2026-12-07-editor-surface-batch21`
- 编辑/阅读/文件域（`video-embed-artplayer`，#2253）：4/4 票合并（PR #2263 编辑态视频块 / #2264 非 Tauri poster / #2262 悬浮窗 hydrate / #2265 容器内嵌 / #2266 全量验证），+1 requirement（editing 编辑态媒体播放）+ 4 条修订（E-8 媒体引擎同貌、reading 嵌入视频显示与播放 + A-13 内嵌 MD 视频 hydrate、file-management C-6 embedded 统一含编辑态 + 在线 URL 约束）；真机手点待用户；已归档 `openspec/changes/archive/2026-12-08-video-embed-artplayer`
- 编辑域（`quote-nested-blocks`，#2270）：4/4 票合并（PR #2275 引用容器 widget / #2276 嵌套标注 / #2277 分栏围栏 / #2278 全量验证，2.1 收口 #2311），E-8 引用块内容编辑条款（引用内代码块 / 表格 / 嵌套标注 / 分栏渲染为与正文同貌的块级结构，复用 `renderBlockDom`）+ 媒体引擎同貌补引用块容器；真机手点待用户（WKWebView 下引用块内代码块/表格/嵌套标注/分栏编辑与滚动）；已归档 `openspec/changes/archive/2026-12-08-quote-nested-blocks`
- 编辑表面第二十批（`editor-surface-batch20`，#897）：28/29 票已合并（PR #928–#971 及后续覆盖 #1083/#1210/#1238/#1050/#1145/#962），主规格 7 域同步（application-shell 页签空白拖动 + 全屏场景并集、configuration 标题字体显示契约待裁决、editing E-22 提示胶囊/工具条归属/E-26 读数/行号、export EX-7 打印完整性、file-management 导出单页守卫 + C-6 场景并集、navigation 导出并集/⌘⇧X、reading 卡片首帧/A-19 圆角/嵌入视频宽度档）；**6.1 标题字体显示契约**因 #959 与 #1177 相反实现转裁决票 #2345（未勾选、未实现）；已归档 `openspec/changes/archive/2026-12-09-editor-surface-batch20`
- 夜间批次（`plugin-management-and-migration-plan-handover` 优先级 1–9，2026-12-14）：9 个独立 change 全票归档，主规格 reading/editing/data-surfaces/extensions/configuration 同步，`openspec validate --all` 27 passed——
  - `plugin-management-honesty`（8/8 票，#2569–#2576）：插件能力诚实化/导入/启停/配置
  - `plugin-migration`（5/5 票，#2585–#2589）：插件迁移向导
  - `surface-profiles-batch`（4/4 票，#2597–#2600）：surface profiles
  - `theme-pack-batch`（6/6 票，#2610–#2615）：主题包
  - `theme-import`（4/4 票，#2623/#2624/#2626/#2627）：主题导入
  - `format-readonly-docx`（4/4 票，#2636–#2640）：docx 只读
  - `format-readonly-xlsx-pptx`（4/4 票，#2650–#2653）：xlsx/pptx 只读
  - `format-readonly-diagrams`（5/5 票，#2663–#2668）：diagrams 只读
  - `markdown-presentation`（4/4 票，#2677/#2678/#2680/#2682）：Markdown 演示（分页/全屏/键盘/入口）
- 内容包 + 节日主题（`content-pack-festival-themes`，优先级 10，←p4 主题包）：5/5 票合并（PR #2686 manifest kind 七类+effects/assets/content contributes / #2687 effect 层原语+机检禁任意CSS / #2689 asset 层类型门+体积三上限 / #2691 content 层净化展示+灯谜计分宿主化 / #2692 festival-calendar 数据面六处同步+农历版本化表+主题策略+设置页）；灯畔四层（token/effect/asset/content），节日主题=独立主题策略（非第五层），农历宿主代码/版本化表，灯谜=content、计分=宿主；data-surfaces +1 / extensions +6 主规格；已归档 `openspec/changes/archive/2026-12-14-content-pack-festival-themes`
- 灯宠 / 灵灯（`lamp-pet`，优先级 11，独立立项）：5/5 票合并（PR #2698 七状态机+config 四字段+成长值 / #2699 asset·content 灯宠投影+状态素材台词映射+回落 / #2700 `LampPet.tsx` 浮层+点击台词/长按AI「点灯问智」/灯谜复用 festival / #2702 设置页灯宠分区+成长值积累 / #2703 节日联动读 today_festival_hits 切节日态且不改 activeThemeId）；新建 `openspec/specs/lamp-pet/`（+7）+ extensions +1；已归档 `openspec/changes/archive/2026-12-14-lamp-pet`
- 沙箱原型（`plugin-sandbox-prototype`，优先级 13，ADR 0013 之后）：3/3 票合并（PR #2711 独立 webview 默认关+严格 CSP / #2712 七权限面 deny-by-default+永不开放硬拒 / #2713 验证测试+报告）；新建 `openspec/specs/plugin-sandbox/`（+7）；已归档 `openspec/changes/archive/2026-12-14-plugin-sandbox-prototype`；原型非生产（动作配方优先级 12 仍阻塞：需真实用户样本）
- 格式查看基座（`viewer-document-foundations`，#2760）：11/11 票合并（PR #2774/#2777/#2778/#2779/#2780/#2781/#2782/#2783/#2784/#2785/#2786），新建 `document-service` 规格（临时 DocumentHandle 只读边界 / 路径安全 / 存储分层与清数据三作用域 / SourceRef / 用户状态布局），主规格 navigation / application-shell / reading / file-management / ai-agent 同步（左栏两态与左右栏图标、Office 类型可见、六格式只读 view 样式隔离 + docx 宏检测），依赖审计与勘误登记；已归档 `openspec/changes/archive/2026-12-17-viewer-document-foundations`
- 格式保真 A（`format-fidelity-a`，#2787）：10/10 票合并（PR #2799–#2805、#2818、#2844、#2845），主规格 reading 同步（DOCX docx-preview + `blockKey` 锚点、citation DOM 对齐 spike 14/14、XLSX 样式矩阵 + 虚拟网格、DRAWIO 官方 viewer 沙箱多页），三格式 e2e 四态汇验通过；已归档 `openspec/changes/archive/2026-12-18-format-fidelity-a`
- 编辑器反馈（`editor-feedback-1218`，#2827）：10/10 票合并（PR #2843/#2846/#2847/#2850/#2851/#2854/#2868/#2871/#2872/#2873），主规格 editing/navigation/browser-tab 同步（页签重新加载、滚动出界底色、手柄菜单锚定/顶对齐/图标、任务列表缩进与编辑预览一致、下划线恢复默认、格式刷状态机、撤销/重做不弹选区工具条）；已归档 `openspec/changes/archive/2026-12-18-editor-feedback-1218`
- 编辑器反馈（`editor-feedback-1219`，#2875）：7 张 change 票合并（PR #2891/#2893/#2894/#2895/#2897/#2900/#2901）+ 7 条缺陷修复（PR #2904/#2905/#2903/#2907/#2911/#2914/#2916），主规格 doc-property-panel/editing/navigation 同步（12+列表共 13 类含单选恢复并排在开关前、B 精排标题栏高度 18px、编辑态表格顶部无预留留白、引用默认宽度对齐正文、格头更多菜单收进模式切换与关闭、页签间距 0px、跨格式粘贴规范化、预览态属性值列铺满、拖拽标识线定位、嵌入视频合成层/手柄 translate3d 稳定性）；已归档 `openspec/changes/archive/2026-12-19-editor-feedback-1219`
- Agent 引用与建议（`agent-citations-suggestions`，#2855）：11/11 票合并（PR #2869/#2870/#2874/#2892/#2896/#2902/#2906/#2908/#2910/#2912/#2913），主规格 ai-agent / ai-entry / navigation / document-service 同步（右侧栏全局宿主与多会话、回合取消/单工具超时/进度、上下文快照与证据卡、文档句柄问答、Markdown 建议接受与过期防护、引用白名单/芯片定位与降级、默认键位与命令目录），S1–S14 澄清全量落地、2 条意见退回；已归档 `openspec/changes/archive/2026-12-19-agent-citations-suggestions`
- 数据源与本地索引（`data-sources-local-index`，#2923）：14/14 票合并（PR #2942/#2940/#2941/#2951/#2952/#2956/#2957/#2958/#2959/#2960/#2965/#2968/#2969/#2972），主规格 document-service/navigation/ai-agent/ai-entry 同步（数据源模型与安全命令族、本地索引单写者与五态状态、资料段目录树与源内搜索、左栏默认钉住/窄窗折叠/隐藏记忆、14 工具与会话源作用域、引用定位源文档与快照语义修正、全链汇验与真机清单）；CJK FTS5 10 万页基准达标后实现；已归档 `openspec/changes/archive/2026-12-21-data-sources-local-index`
- 只读查看器反馈（`viewer-feedback-1221`，#2925）：7 张 change 票合并（PR #2962/#2963/#2966/#2967/#2970/#2971/#2978）+ 3 条缺陷修复（PR #2961）+ 2 条测试缺陷（#2964 pasteNormalize 计时 flaky、#2974 循环旧断言），主规格 reading 同步（pptx 演示隐藏底部工具条/首尾循环/`<p:timing>` 入场动画步进、HTML 骨架静态无脉冲、PPTX/DOCX 无整页文字加载态 + 会话级缓存、图片加载保留上一帧/占位、excalidraw 缩放撑开布局不裁切）；已归档 `openspec/changes/archive/2026-12-21-viewer-feedback-1221`
- 打开文件性能（`viewer-open-performance`，#3035）：7 张 change 票合并（PR #3059/#3054/#3060/#3062/#3077/#3080 + 基准 #3037），主规格 reading 同步（A-20 二进制查看器首屏可读 / A-21 超大文档首屏优先 / A-22 HTML 预览外链降级）；docx/pdf 改 asset 直取（去 base64 逐字节解码）、xlsx/pptx 模型 JSON 瘦身（11.7MB→1.39MB / 7MB→168KB）、docx 上限 16MB→64MB（33MB 不再被拒）、表格信息移出前端二次解析；已归档 `openspec/changes/archive/2026-12-22-viewer-open-performance`
- AI/浏览器域（`browser-agent-actions-6b`，#3063）：8/8 票合并（PR #3073/#3074/#3075/#3076/#3078/#3079/#3081/#3083），+8 requirement（browser-tab 新增「浏览器动作桥与分级执行」「浏览器动作下载目的地与 inbox staging」；ai-agent AI-1 MODIFIED 17 工具 + ADDED「浏览器动作分级与确认」+ BrowserTask MODIFIED 补 pause/resume；ai-entry ADDED「浏览器动作确认卡与下载通知」+ MODIFIED 面板补暂停继续；document-service MODIFIED 用户状态文件布局 + ADDED「浏览器动作审计与 inbox staging」），已归档 `openspec/changes/archive/2026-12-22-browser-agent-actions-6b`
- 索引格式扩展（`index-format-expansion`，#3132）：1/1 票合并（PR #3136），主规格 document-service 同步（索引提取覆盖 文本/Markdown/HTML(dom_query 规范解析 + .html.bak/.htm.bak)/DOCX/XLSX/DRAWIO/PPTX/Excalidraw/XMIND/PDF/MDPKG(穿透)/ZIP 穿透提取全部受支持内部文档含嵌套 zip 有界防 bomb；媒体不提取，图片 OCR 另立 image-ocr-index #3134）；已归档 `openspec/changes/archive/2026-12-23-index-format-expansion`
- 图片 OCR 索引（`image-ocr-index`，#3134）：1/1 票合并（PR #3140），主规格 document-service 同步（图片 png/jpg/jpeg/webp/bmp/tif/tiff/heic/heif/gif 经 OCR 提取文本入库（kind=image）可被 workspace_search 命中；macOS Vision（objc2-vision）/ Linux 系统 tesseract（chi_sim+eng 或 eng，Omarchy 中文需 tesseract-data-chi_sim）/ 其它 Unsupported；>20MiB too_large、无文字空提取、损坏 corrupt；视频/音频不提取）；已归档 `openspec/changes/archive/2026-12-23-image-ocr-index`
- 插件统一调用契约（`plugin-invocation`，#3093）：10 张 change 票合并（PR #3106/#3107/#3114/#3124/#3128/#3129/#3130/#3131/#3139/#3143），+15 requirement（commands：CMD-1/CMD-2 MODIFIED + ADDED「⌘P 全局命令面板」；extensions：EXT-V2-1/2/3 与 CP-4 MODIFIED（schema v4 开放 commands/skills、slash/selection 贡献与 scope）+ ADDED「插件命令与技能调用契约」；navigation：B-3 统一文件面板升级为命令面板 / 扩展管理补贡献清单与试用与入口摘要 / 快捷键家族补插件键位规则；ai-entry：边栏会话模型 MODIFIED（`/` 技能目录）+ ADDED「插件技能调用」；application-shell：G-13 与圆角语法 MODIFIED），统一 InvocationRegistry（内置 102 命令 + 插件命令聚合、冲突裁决、卸载即撤销）与共享确认卡；已归档 `openspec/changes/archive/2026-12-22-plugin-invocation`
- Excalidraw 真机复测修正（`excalidraw-editor-4`，#3289）：8/8 票交付（1.1–1.7 修正 + 2.1 全量汇验；合并票 #3317/#3319/#3321/#3327/#3328，2.1 文档票 #3330 待合并），主规格 reading 同步 4 条 requirement（excalidraw 导出：预览态菜单隐藏「保存到...」；excalidraw 编辑菜单与素材库：addLibrary 深链拦截导入 + 「...」菜单本地文件选择导入 + 编辑会话跨页签保持；excalidraw 字体与本地字体：中文名优先排序 + 本地中文字体真实渲染回显 + 手绘字体离线打包生效 + 独立「小赖字体」项移除 + 字体分类按钮中文提示；excalidraw 编辑会话与保存：保存按钮保持原宽不抖动 + 椭圆/菱形双击文字垂直居中）；真机待确认项见 `docs/delivery/excalidraw-editor-4-real-device-checklist.md`；已归档 `openspec/changes/archive/2026-12-27-excalidraw-editor-4`
- PPTX 只读查看器页面浏览体验增强（`pptx-pages-view`，#3302）：5/5 票交付（1.1–1.4 修正 + 2.1 汇验；合并票 #3304/#3305/#3306/#3307/#3308，2.1 文档票 #3338），主规格 reading 同步 3 条新增 requirement（pptx 查看器页面宽度自适应：去 1200px 列宽上限 + 960px 基准 + 窄窗格自动等比缩放；pptx 幻灯片浏览视图与多选：页网格 + p14:sectionLst 分区标题 + 单击/Ctrl/Shift/圈选 + 选中边框 + 双击返回 + 缩略图栏共享选中集；pptx 多选复制页内容：⌘C/复制按钮按页序复制所选页全部可读文本 + 未选不劫持 + 空文本提示）；#5 发送到 AI 窗口按用户「后续考虑」暂缓；真机待确认项见 `docs/delivery/pptx-pages-view-real-device-checklist.md`；已归档 `openspec/changes/archive/2026-12-28-pptx-pages-view`
- 内嵌白板真机修正（`excalidraw-editor-5`，#3303）：5/5 票（1.1–1.4 + 2.1），主规格 reading 同步（Markdown 内嵌白板 requirement 更新：编辑态 fit-to-width 居中 + resize 重适配 + 手动缩放不强制 / 预览态正常显示图形 / 编辑白板打开适配居中 / 主题跟随亮暗暖实时刷新）；1.1 #3312（PR #3332）/ 1.2 #3313（PR #3334）/ 1.3 #3314（PR #3335）/ 1.4 #3315（PR #3347）已合并，2.1 全量汇验 + 真机清单 + QG-6 checkpoint（PR #3348 已合并）；真机 WKWebView 下内嵌白板 fit / 高度链路 / 主题实时刷新需真机确认；已归档 `openspec/changes/archive/2026-12-28-excalidraw-editor-5`
- PPTX 幻灯片浏览复测（`pptx-sorter-refine`，#3340）：5/5 票交付（1.1 浏览态缩放独立记忆 + 1.2 Esc/文案互换（阅读视图）+ 1.4 单边框/单击替换缺陷修复 + 1.3 分组标题 11px/整组选择 + 2.1 全量汇验；合并 PR #3349/#3350/#3353/#3354/#3356），主规格 reading 同步 1 条 requirement MODIFIED（pptx 幻灯片浏览视图与多选：浏览态缩放独立记忆、Esc 退出与开关文案互换、分组标题字号与整组选择、单边框选中语义与单击替换、多选四态与圈选、缩略图共享选中集、双击返回定位）；真机待确认项见 `docs/delivery/pptx-sorter-refine-real-device-checklist.md`；已归档 `openspec/changes/archive/2026-12-28-pptx-sorter-refine`
- 白板顶栏收敛（`excalidraw-editor-6`，#3318）：5/5 票（1.1–1.4 + 2.1），主规格 reading 同步 5 条 requirement（excalidraw 只读查看 / 只读 view 模式 / 编辑会话与保存 / Markdown 内嵌白板 / 白板缩放：预览态编辑入口与编辑态取消·保存·退出编辑并入画布左上角官方主菜单、顶部独立编辑按钮与编辑态工具条移除、内嵌白板（含 MD 编辑态）编辑入口入内嵌菜单且去块内按钮、所有白板视图隐藏右下角帮助按钮）；1.1 #3322（PR #3352）/ 1.2 #3323（PR #3355）/ 1.3 #3324（PR #3358）/ 1.4 #3325（PR #3359）已合并，2.1 #3326 全量汇验 + 真机清单 + QG-6 集成 checkpoint 15 场景（PR #3360 已合并）；真机 WKWebView 下菜单开合 / 内嵌白板链路需真机确认；已归档 `openspec/changes/archive/2026-12-28-excalidraw-editor-6`
- 长页分段读取（`browser-read-paging`，#3409）：1/1 票合并（PR #3413），主规格 browser-tab / ai-agent 同步（`browser_read(page)` 新增 `offset`/`limit` 窗口分段读取 + `totalBlocks`/`returned`/`nextOffset` 游标 + `truncated` 续读缺口；guest 侧按窗切块，64KB 桥负载与 8KB 工具结果预算不变）；已归档 `openspec/changes/archive/2026-12-30-browser-read-paging`
- 用户图形库（`user-shape-library`，#3511）：1/1 票合并（PR #3513），主规格 reading 同步（+1「用户图形库（AI 可增删）」：用户级 shape-library.json、AI 四工具增删/隐藏/恢复、drawio 网页徽标/网页图标合并与热刷新、设置页「图形库」入口、SVG 白名单/48KB/200 项/2MB/写前快照）；同批内置品牌 206→226（新增 20 个中国热门品牌/AI 工具）、修复 Orca 空图标、限定 CC0/MIT 来源、排序调整按用户要求暂停；已归档 `openspec/changes/archive/2027-01-02-user-shape-library`
- drawio 左侧图形栏导航（`drawio-sidebar-navigation`，#3518）：1/1 票合并（PR #3521），主规格 reading 同步（+1「drawio 左侧图形栏分类导航与搜索」：分类磁贴/单分类瀑布展开与返回、吸顶搜索与三按钮、底栏更多图形移除、按钮文字深浅色自适应、标识分类补译、旧版/停用清理、网页徽标/网页图标互补 237 品牌 + WorkBuddy 等热门工具）；真机待确认项：磁贴切换/吸顶搜索/品牌显示与 WorkBuddy 图标；已归档 `openspec/changes/archive/2027-01-02-drawio-sidebar-navigation`
- drawio 左侧图形栏二轮反馈（`drawio-sidebar-refine`，#3524）：1/1 票合并（PR #3526），主规格 reading MODIFIED「drawio 左侧图形栏分类导航与搜索」：三图标 22px/14px 默认灰与对称折叠/展开箭头、便笺本默认首位、搜索/清除图标右侧原位并可点击、磁贴拖拽排序同步瀑布与 libraryOrder、磁贴常驻多分类瀑布展开与磁贴页折叠/展开对称；真机待确认：图标观感/拖拽/多分类展开/搜索清除；已归档 `openspec/changes/archive/2027-01-02-drawio-sidebar-refine`
- drawio 侧栏/浮层修复（`drawio-sidebar-picker-fixes`，#3530）：1/1 票合并（PR #3532），主规格 reading 修改「drawio 左侧图形栏分类导航与搜索」（折叠/展开合并为单个上下三角状态切换图标）并新增「drawio 格式面板与形状选择浮层」（右侧格式面板恢复紧凑布局；形状选择浮层鼠标离开即关闭、最多 1 个；悬停预览按 east→右 / west→左方向显示）；磁贴/分类交互按用户要求保持现状；真机待确认：三角切换/右格式面板/vsdx 形状选择浮层；已归档 `openspec/changes/archive/2027-01-02-drawio-sidebar-picker-fixes`
