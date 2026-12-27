---
title: Excalidraw 编辑体验修正（三）汇验记录
type: delivery
status: accepted
last_updated: 2026-12-27
source_of_truth: supporting
---

# Excalidraw 编辑体验修正（三）汇验记录（excalidraw-editor-3 2.1 / #3259）

> 汇验基线：origin/main `a3bc0e2e`（1.1–1.10 全部合并，含 #3281）。headless 证据为防退化守卫；WKWebView 真机项见同目录 `excalidraw-editor-3-real-device-checklist.md`，全部标注「需真机确认」。

## 汇验门禁（实测）

| 门禁 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 0 错误 |
| `npx eslint src/` | 0 错误（111 既有 warning） |
| `node scripts/check-px.mjs` | 通过（1020 处，基线 1021） |
| `node scripts/excalidraw-patches.mjs --check` | 通过（0.18.1：local 字体 210 / CDN 残留 0 / eval 残留 0 / zh-CN 缺失键 0 / bound-text reflow 残留 0 / Xiaolai 可选 + 本地字体桥就绪） |
| `npx vitest run`（全量） | **4321 passed / 0 failed**（319 文件） |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib` | **1427 passed / 0 failed** |
| `npm run build` | 通过（33.88s） |
| e2e（`--workers=1`，`PW_DEV_PORT=1428`） | **73 passed / 0 failed**（excalidraw 20 套 + markdown-board-embed + drawio-fidelity） |

> 首次全量 vitest 有 1 条 `docxStream.test.tsx` 5s 超时（并行负载下的既有抖动）；单独重跑 24/24 通过，二次全量 4321/4321 通过。非本 change 引入。

## QG-6 集成 checkpoint（`.artifacts/3259/qg6-checkpoint.json`，12 场景全绿）

| 场景 | 用户可见行为 | 结果 |
| --- | --- | --- |
| S1 主题跟随 | 亮 `#f7f7f6` / 暗 `#131316` / 暖 `#f2e9da` 编辑态背景跟随；暖色官方岛屿 `rgb(251,244,232)` = 应用 surface、工具按钮 = 应用 bg（不再纯白）；暗色预览经官方反转落在 `--app-bg` | 通过 |
| S2 进入编辑居中 | 旧视口 zoom 0.2 / scroll(999,-777) 文档进入编辑后 zoom=1.000、内容中心偏移 dx=0 dy=0 | 通过 |
| S3 zh-CN 中文化 | 字体选择器 tooltip「显示字体选择器」；clearCanvas / toggleGrid / theme / hint 中文键齐全 | 通过 |
| S4 椭圆/菱形双击不变形 | 真实 dazuka 椭圆(100x50) 中心双击进入文字编辑，容器尺寸不变（补丁残留 0） | 通过 |
| S5 内嵌白板 | 行内代码 `![alt](x.excalidraw)` 渲染为代码文本（`.cm-inline-code` 1 处）；独占段内嵌 widget 1 个 | 通过 |
| S6 菜单与素材库 | 官方菜单无「保存到」（false）、「导出图片」在（true）；素材库「浏览素材库」按钮存在 | 通过 |
| S7 首次进入编辑 | 真实 dazuka 首开 174ms 到达 ready（阈值 8000ms），无需二次点击 | 通过 |
| S8 保存按钮宽度 | 保存 88.0px → 保存中 88.0px（Δ0.00px ≤1px） | 通过 |
| S9 字体 | 字体选择器含「小赖字体 / Xiaolai」1 个、「可用字体」本地分组 1 个、苹方-简 1 个 | 通过 |
| S10 缩放控件 | 预览工具条自研缩放按钮 0 个、官方缩放控件 2 个；⌘+ 1.000→1.100、⌘- →1.000、⌘0 →1.000 | 通过 |
| S11 编辑态缩放 | 编辑态 ⌘+ 0.800→0.900，全局 `--type-font-size` 不变 | 通过 |
| S12 暗色预览 | 暗色只读预览 `#131415` → 目标 `#131316`（Δ1 ≤1），不发灰 | 通过 |

证据：`.artifacts/3259/qg6-checkpoint.json`（含 commit / 时间戳 / 每场景截图路径）+ `.artifacts/3259/*.png` + `.artifacts/3259/state-coverage.json`（4 状态：light-edit / dark-preview / zhcn-edit / warm-edit）。

## 1.1–1.10 票汇总

1.1 白板主题跟随（编辑态背景 + 官方 UI 暖色 token + 暗色预览预补偿）· 1.2 进入编辑默认居中适配 · 1.3 zh-CN 语言包补齐全部缺失键 · 1.4 椭圆/菱形绑定文字双击不变形 · 1.5 内嵌白板行内代码不解析 + 独占段全宽 · 1.6 官方菜单「保存到...」隐藏 + 素材库应用内浏览器打开 · 1.7 首次进入编辑卡顿修复 · 1.8 保存按钮宽度稳定 · 1.9 小赖字体 + 系统本地字体可选 · 1.10 去自研缩放按钮 + ⌘+/⌘-/⌘0 白板缩放。

## 本次汇验发现的回归与修复

- **1.2 引入的保存污染**：`ignoreStoredViewport` 注入的 `scrollToContent: true` 是官方 `initialData` 的引擎提示键，会随 `ExcalidrawCanvas` 的 `originalScene` 快照进入保存 merge 底，漏进用户 `.excalidraw` 文件（`excalidraw-fidelity.spec.ts` A-3.1 断言未知顶层字段恰好 1 个时失败）。已在 `excalidrawMerge.ts` 剔除 `scrollToContent`（`INITIAL_DATA_HINT_KEYS`），用户自定义未知顶层字段仍照常保留；新增单测覆盖，e2e 恢复全绿。

## 遗留 / 真机待确认

见 `excalidraw-editor-3-real-device-checklist.md`。headless 无法覆盖 WKWebView 的字体度量、IME 组字、捏合手势 `event.target` 路径与 iCloud 真实路径，全部标注「需真机确认」。
