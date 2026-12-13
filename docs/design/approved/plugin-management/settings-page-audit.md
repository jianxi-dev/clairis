---
title: "设置页条目盘点（plugin-baseline 1.7）"
type: design
status: accepted
last_updated: 2026-12-13
source_of_truth: supporting
---

# 设置页条目盘点（plugin-baseline 1.7）

> 归属 change：`plugin-baseline`（优先级 0 基线修正，任务 1.7）。
> 定位：**仅盘点、不改码**。本文件是设置页「陈旧条目」判定的证据记录；删除动作经维护者确认后另做（1.7b）。
> 范围：`src/components/SettingsView.tsx`（3253 行）全部分类与条目。
> 判定口径：**真实对应 config** = 字段被持久化且在 `src/`（含 `src-tauri/`）确有读取/消费；**已废弃** = 字段存在但已无任何消费（死字段）；**从未生效** = UI 有开关/输入但无任何实现/消费。拿不准标 `待人工确认`。

## 结论

- 设置页 **39 条全部真实对应 config**，**0 条陈旧可删**（已废弃 / 从未生效均为 0）。
- 真正清理点在 `AppConfig` 层死字段（`iconLabel` / `sidebar*` / `propertyBar.displayStyle`）与 `noticeDuration` 默认值文案——已另开票 **#2550**，不在本 change 范围。

## 分类总览

| # | 分类 | 条目数 | 说明 |
|---|---|---|---|
| 1 | 外观 | 5 | 主题 / 跟随系统 / 媒体暗色 / 字号 / 标题字体 / 正文字体 / 图标 |
| 2 | 编辑器 | 9 | 编辑器字号 / 选区工具条 / 提示时长 / 轮盘开关 / 轮盘扇区 / 文字工具条 / 高级能力 / 文档属性 / 搜索浮窗 |
| 3 | 文件 | 1 | 新建文档默认目录 |
| 4 | 阅读空间 | 8 | 固定隐藏 / 阅读预设 / 行宽 / 熟练模式 / 关爱界面 / 配色 / 默认布局 / 默认密度 / 卡片高度 |
| 5 | 网格概览 | 3 | 默认分组 / 默认排序 / 视图模式 |
| 6 | 悬浮预览 | 2 | 悬停行预览 / 网格预览模式 |
| 7 | AI 服务 | 3 | 服务提供方 / 接口与模型 / API 密钥 |
| 8 | 扩展 | 3 | 扩展导入 / 已安装 / AI 生成 |
| 9 | 快捷键 | 1 | 核心快捷键（只读列表） |
| 10 | 数据与备份 | 1 | 配置快照 |
| 11 | 关于 | 1 | 版本信息（只读） |

---

## 逐条盘点表

| 分类 | 条目(label) | config 字段 | 消费点(file:line) | 判定 | 建议 | 备注 |
|---|---|---|---|---|---|---|
| 外观 | 主题（浅色/深色/暖色） | `theme` | `src/App.tsx:117,466-475`；`src/hooks/useConfig.ts:337-356`（applyTheme） | 真实对应 config | 保留 | 三态 + 跟随系统；原生窗口底色同步 |
| 外观 | 跟随系统外观 | `theme`（=system） | 同上 | 真实对应 config | 保留 | 与「主题」同一字段的两态 |
| 外观 | 音视频固定暗色背景 | `mediaTheme` | `src/components/Content/MediaPlayerHost.tsx:133`；`VideoPlayer.tsx:257,1998-1999` | 真实对应 config | 保留 | dark/follow 两态 |
| 外观 | 字号（15–21） | `readerFontSize` | `PreviewView.tsx:146,189`；`ContentArea.tsx:656,678`；`App.tsx:580-587` | 真实对应 config | 保留 | 编辑态与阅读态共用 `--type-font-size` |
| 外观 | 标题字体 H1–H6 | `headingFonts` | `PreviewView.tsx:144,177-185`；`ContentArea.tsx:654,668-684` | 真实对应 config | 保留 | 逐级部分映射；`list_system_fonts` 枚举校验 |
| 外观 | 正文字体 | `bodyFont` | `PreviewView.tsx:145,183`；`ContentArea.tsx:655,677` | 真实对应 config | 保留 | 与标题字体互不覆盖 |
| 外观 | 图标（抽屉展示） | 无（面数据 `icons`） | `src/lib/dataSurfaces/store.ts:190`（getIconSpec）；`src/components/Icon.tsx:3,35` | 真实对应 config | 保留 | **只读展示**，非 config 字段；面数据驱动 |
| 编辑器 | 编辑器字号 | `fontSize` | `HtmlPreview.tsx:32`；`HtmlVisualEditor.tsx:79`；`editorStore.ts:23,108` | 真实对应 config | 保留 | 仅 HTML 预览/可视化编辑消费；Markdown 正文走 readerFontSize |
| 编辑器 | 选区工具条（轮盘/胶囊） | `selectionToolbar` | `floating-toolbar.ts:1209,1361` | 真实对应 config | 保留 | 默认 capsule |
| 编辑器 | 提示时长 | `noticeDuration` | `TooltipLayer.tsx:131`；`TabBar.tsx:332`；`ContentArea.tsx:635`；`useConfig.ts:713-717` | 真实对应 config | 保留 | 秒；缺省回退 400ms（注意 UI 占位写 3.0，实际缺省 400ms） |
| 编辑器 | 轮盘开关（快捷键 + 圆心/整盘） | `rouletteHotkey` / `rouletteForm` | `floating-toolbar.ts:1513`（hotkey）；`:1330,1338`（form） | 真实对应 config | 保留 | 两字段；hotkey 缺省 `ROULETTE_HOTKEY_DEFAULT` |
| 编辑器 | 轮盘扇区 | `rouletteSectors` | `floating-toolbar.ts:1299`（configuredSectors） | 真实对应 config | 保留 | 缺省 = 内置 8 项 |
| 编辑器 | 文字工具条 | `htmlToolbarItems` | `horizontal-toolbar.ts:269`（resolveToolbarOrder） | 真实对应 config | 保留 | 缺省 = 面数据 `html-toolbar` 全量 |
| 编辑器 | 高级（能力开关） | `capabilities` | `src/lib/capabilities.ts`（subscribe/serialize/applyCapabilityConfig）；`useConfig.ts:879` | 真实对应 config | 保留 | 只存被关闭项；默认全开 |
| 编辑器 | 文档属性（预览/编辑/新建默认 + 模板 + 别称） | `propertyBar` / `propTemplates` / `propAliasMap` | `DocPropertyBar.tsx:3521-3526,3622-3636`；`:2656-2688`（alias）；`:3522-3523`（templates） | 真实对应 config | 保留 | `propertyBar.displayStyle` 为 legacy 镜像，不再驱动形态（见下） |
| 编辑器 | 搜索浮窗（位置 + 悬停预览） | `searchPanel` / `searchHoverPreview` | `ContentArea.tsx:1072-1073,1418-1422`；`SearchReplacePanel.tsx:518` | 真实对应 config | 保留 | 拖拽后位置会话内优先 |
| 文件 | 新建文档默认目录 | `defaultSavePath` | `App.tsx:359`（save_as_file defaultDir） | 真实对应 config | 保留 | 仅作用于未落盘新建文档的另存为 |
| 阅读空间 | 固定隐藏左边栏 | `railPinHidden` | `ReadingRail.tsx:823,1696`；`App.tsx:647-648,800-801` | 真实对应 config | 保留 | 隐藏后箭头热区收起 |
| 阅读空间 | 阅读预设 | 无（面数据 `reader-presets`） | `useConfig.ts:1341`（getReaderPresets）；`SettingsView.tsx:1357-1365`（applyReaderPreset 写 readerFontSize/readerWidth/readerSkin） | 真实对应 config | 保留 | 预设本身非 config；点击后写三个 config 字段 |
| 阅读空间 | 行宽 | `readerWidth` | `PreviewView.tsx:147,190-193`；`ContentArea.tsx:657,679-681`；`StatusBar.tsx:141,336-380` | 真实对应 config | 保留 | 状态栏另有独立入口 |
| 阅读空间 | 熟练模式 | `paneMode` | `App.tsx:118,186-262,695,1275-1332`；`useConfig.ts:371-387` | 真实对应 config | 保留 | simple/standard/hardcore；面数据 `pane-modes` 提供热区参数 |
| 阅读空间 | 关爱界面 | `paneScale` | `useConfig.ts:389-407`（applyPaneScale）；`StatusBar.tsx:160-166`；CSS `--pane-scale-factor` | 真实对应 config | 保留 | 面数据 `care-scale` 提供倍率 |
| 阅读空间 | 配色 | `readerSkin` | `PreviewView.tsx:148,199`；`useConfig.ts:359-361` | 真实对应 config | 保留 | 纸墨/靛青/松绿/赭石 |
| 阅读空间 | 默认布局 | `railLayout`（railViewSpec） | `stores/index.ts:1572-1575`（setRailLayout）；`ReadingRail.tsx:807,1350-1412,1640` | 真实对应 config | 保留 | 写 `railViewSpec` + `viewSpec` 双镜像 |
| 阅读空间 | 默认密度 | `railDensity`（railViewSpec） | `stores/index.ts:1581-1584`；`ReadingRail.tsx:808,1311,1428,1621` | 真实对应 config | 保留 | 同上双镜像 |
| 阅读空间 | 卡片高度 | `railCardHeight`（railViewSpec） | `stores/index.ts:1589`；`ReadingRail.tsx:809,1312,1445-1453,1622` | 真实对应 config | 保留 | 仅卡片档生效；88–160 |
| 网格概览 | 默认分组 | `gridGroup`（镜像自 `viewSpec.gridGrouping`/`themeGroups`） | `GridView.tsx:71,109,646`；`GridToolbar.tsx:44,305-308` | 真实对应 config | 保留 | 与 AI 视图规格 `aiViewSpec` 存在镜像关系 |
| 网格概览 | 默认排序 | `gridSort`（镜像自 `viewSpec.gridSort`） | `GridView.tsx:70`；`GridToolbar.tsx:43` | 真实对应 config | 保留 | 同上 |
| 网格概览 | 视图模式（网格/列表） | `viewSpec.gridMode`（镜像自 `aiViewSpec`） | `GridView.tsx:112,645`；`GridToolbar.tsx:47` | 真实对应 config | 保留 | 注意与「悬浮预览」的 `previewSettings.gridMode` 是**两个不同字段** |
| 悬浮预览 | 悬停行显示预览 | `previewSettings.railHover` | `ReadingRail.tsx:1147,1180,1206` | 真实对应 config | 保留 | 依赖 `previewSettings.enabled` |
| 悬浮预览 | 网格预览模式（悬停/点击/关闭） | `previewSettings.gridMode` | `GridView.tsx:228,282`（gridTriggerOf） | 真实对应 config | 保留 | 与「网格概览·视图模式」无关，勿混 |
| AI 服务 | 服务提供方 | `openaiEndpoint` + `openaiModel` | `ai_agent_cmd.rs:48-49`；`translate.rs:200-202` | 真实对应 config | 保留 | 选择提供方只填 endpoint/model 两个字段 |
| AI 服务 | 接口与模型 | `openaiEndpoint` / `openaiModel` | 同上 | 真实对应 config | 保留 | 后端 AI agent / 翻译消费 |
| AI 服务 | API 密钥 | 无 config（OS keyring） | `config.rs:1544`（get_api_key）；`ai_agent_cmd.rs:56` | 真实对应 config | 保留 | 密钥不落 config 文件，仅钥匙串 |
| 扩展 | 扩展导入（文件夹/zip/拖放） | 无（`extensions` 启用态） | `extension_packages.rs:816,1224`（import_extension_package） | 真实对应 config | 保留 | 启用态写 `extensions` map |
| 扩展 | 已安装（启用/打开/导出/预览/卸载） | `extensions` | `extension_packages.rs:673,989,1008,1058` | 真实对应 config | 保留 | 内置包不可卸载/导出 |
| 扩展 | AI 生成 | 无（`extensions`） | `extension_packages.rs:1132`（generate_extension_package） | 真实对应 config | 保留 | 生成后写启用态 |
| 快捷键 | 核心快捷键（只读列表） | 无（面数据 `keybindings`） | `src/lib/shortcuts.ts`（useShortcuts/getSurfaceItems） | 真实对应 config | 保留 | 纯展示，无写入 |
| 数据与备份 | 配置快照（列出/恢复） | 无（快照文件） | `config.rs:1453,1457`（list/restore_config_snapshot） | 真实对应 config | 保留 | 恢复后 reloadAppConfig |
| 关于 | 版本信息 | 无 | `package.json`（pkg.version） | 真实对应 config | 保留 | 纯展示 |

---

## 建议删除清单（判定=已废弃 / 从未生效，证据充分）

> **结论：设置页当前没有可直接删除的「已废弃 / 从未生效」条目。**
> 全部 39 个条目均映射到真实消费点，或本身即只读展示面数据（图标 / 快捷键 / 关于）。
> 下表列出**最接近陈旧**的 3 个条目，但均**不建议**在本票删除，附理由。

| 条目 | 字段 | 现象 | 为何不建议删 |
|---|---|---|---|
| 提示时长 | `noticeDuration` | UI 占位符写 `3.0`，实际缺省回退 `400ms`（`useConfig.ts:705,713-717`） | 字段有真实消费；仅**默认值文案不一致**，属文案 bug，不是陈旧条目 |
| 文档属性·显示样式 | `propertyBar.displayStyle` | 设置页已无该入口（仅注释「legacy 字段，仅原样持久化」）；形态由 `docPropertyVariant` 决定，且 `#2291` 起生效形态固定 B | 字段仍被持久化/镜像，但**设置页无对应 UI 条目**，故不在本表删除范围；可在 1.7b 考虑从 `AppConfig` 清理 |
| 图标标签级别 | `iconLabel` | 全仓无任何组件读取 `iconLabel`（仅 `aiViewSpec` 描述文案与 store 镜像写入）；设置页亦无入口 | **死字段**，但设置页没有对应条目，属于 `AppConfig` 层的清理项，非设置页条目 |

## 待人工确认（拿不准，不判死）

| 条目 | 疑点 |
|---|---|
| 无 | 本次盘点未发现需要裁决的模糊条目 |

## 附：设置页**未暴露**但存在于 `AppConfig` 的字段（供 1.7b 参考，非本票范围）

以下字段在 `src/types/index.ts` / `src-tauri/src/config.rs` 有定义且部分有消费，但设置页无对应条目：

- `headingColors`：有消费（PreviewView/ContentArea），无设置入口，仅 AI/配置可写。
- `aiConfirmDensity`：有消费（`useAiEntry.ts:180`），无设置入口。
- `sidebarLeftVisible` / `sidebarRightVisible` / `sidebarLeftWidth` / `sidebarRightWidth`：store 有状态与 setter，但**无任何组件读取**（疑似旧双栏布局残留）。
- `translationProvider` / `langPair`：`useTranslation.ts` 无调用方，仅后端 `translate.rs` 用 `ollama_endpoint`。
- `outlineW` / `outlineMaxH` / `searchFloatW`：有消费（OutlineMenu / SearchReplacePanel），无设置入口。
- `iconLabel`：死字段（见上表）。
- `docPropertyVariant`：有消费（面板形态），设置页无入口。

---

**盘点条目总数**：39（含只读展示类）
**判定为陈旧（已废弃/从未生效）的条目数**：0
**最接近陈旧的候选**：3（提示时长默认值文案 / propertyBar.displayStyle legacy / iconLabel 死字段），均属 `AppConfig` 层或文案问题，非设置页可直接删除条目。
