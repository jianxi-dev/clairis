---
title: Excalidraw 编辑体验修正（四）汇验记录
type: delivery
status: accepted
last_updated: 2026-12-28
source_of_truth: supporting
---

# Excalidraw 编辑体验修正（四）汇验记录（excalidraw-editor-4 2.1 / #3299）

> 汇验基线：`de1a28eb`（1.1–1.7 全部合并，HEAD = 合并 1.7 后的 main）。headless 证据为防退化守卫；WKWebView 真机项见同目录 `excalidraw-editor-4-real-device-checklist.md`，全部标注「需真机确认」。

## 汇验门禁（实测）

| 门禁                                                    | 结果                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node scripts/excalidraw-patches.mjs --check`           | 通过（0.18.1：local 字体 1 / Xiaolai 字体 209 / CDN 残留 0 / eval 残留 0 / data-worker 残留 0 / blob-worker 4 / Xiaolai metadata 官方 1 / Liberation local:!0 1 / bound-text reflow 残留 0 / bound-text 锚点残留 0 / zh-CN 缺失键 0 / 字体分类按钮中文提示就绪（zh-CN 英文残留 0 + en 词典就绪）/ 本地字体桥就绪 + 选择器中文优先排序就绪 + 场景字族 CJK 分组就绪） |
| `npx tsc --noEmit`                                      | 0 错误                                                                                                                                                                                                                                                                                                                                                              |
| `npx eslint src/`                                       | 0 错误（113 既有 warning）                                                                                                                                                                                                                                                                                                                                          |
| `node scripts/check-px.mjs`                             | 通过（1020 处，基线 1021）                                                                                                                                                                                                                                                                                                                                          |
| `npx vitest run`（全量）                                | **4332 passed / 0 failed**（322 文件）                                                                                                                                                                                                                                                                                                                              |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib` | **1427 passed / 0 failed**                                                                                                                                                                                                                                                                                                                                          |
| `npm run build`                                         | 通过（15.06s）                                                                                                                                                                                                                                                                                                                                                      |
| e2e（`--workers=1`，`PW_DEV_PORT=1428`）                | **84 passed / 0 failed**（excalidraw 27 套 + markdown-board-embed + drawio-fidelity）                                                                                                                                                                                                                                                                               |

> e2e 分三批跑（27 + 57 + 1 个用例），全部通过；`PW_DEV_PORT=1428` 的 dev server cwd 已确认属本 worktree（`lsof -p 24965` → `/Users/mason/ToHighs/clairis-excalidraw-editor`）。

## QG-6 集成 checkpoint（`.artifacts/3299/qg6-checkpoint.json`，12 场景全绿）

| 场景                        | 用户可见行为                                                                                                       | 结果 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---- |
| S1 预览菜单                 | 只读预览官方菜单无「保存到」（false）、「导出图片」在（true）、「帮助/快捷键」在（true）                           | 通过 |
| S2 字体选择器排序           | 选择器 8 个条目，中文 2 个最大索引 1 < 英文最小索引 2（苹方-简 / 宋体-简在 Arial / Helvetica / Excalifont 等之前） | 通过 |
| S3 本地中文字体渲染         | 只读预览 canvas font 串含 PingFang SC=true（5 条 font 赋值）                                                       | 通过 |
| S4 手绘 Xiaolai             | 点「手绘」后 canvas font 含 Xiaolai=true（新增 3 条）；选择器独立「小赖字体 / Xiaolai」项=0                        | 通过 |
| S5 字体分类按钮提示         | 三按钮提示含「手绘/正常/代码」=true；英文残留=false                                                                | 通过 |
| S6 保存按钮                 | 保存 42.0px → 保存中 42.0px（Δ0.00px ≤1px）；文案恒「保存」=true；spinner=1                                        | 通过 |
| S7 椭圆双击文字居中         | 椭圆(100x50) 双击后文字编辑框中心偏移 dx=0.19px dy=0.40px（≤2px）                                                  | 通过 |
| S8 菱形双击文字居中         | 菱形(100x50) 双击后文字编辑框中心偏移 dx=0.19px dy=0.40px（≤2px）                                                  | 通过 |
| S9 矩形不回归 + 保存往返    | 椭圆 100x50（偏移 0.00,0.00）、菱形 100x50（偏移 0.00,0.00）、矩形 180x50；文字单行=true                           | 通过 |
| S10 编辑态跨页签保持        | 切到素材库浏览器页签再切回：编辑工具条=1、编辑入口=0（仍编辑态）；浏览器页签数 0→1                                 | 通过 |
| S11 addLibrary 导入         | addLibrary 桥导入后素材库条目=1；浏览器页签未出现本应用副本页=true                                                 | 通过 |
| S12 「...」本地 dialog 导入 | 系统文件选择被调用；导入后素材库条目=1；无「无法加载素材库」错误=true                                              | 通过 |

证据：`.artifacts/3299/qg6-checkpoint.json`（含 ticket `#3299` / commit / 时间戳 / 每场景截图路径）+ `.artifacts/3299/*.png`（12 张）+ `.artifacts/3299/state-coverage.json`（7 状态：preview-menu-no-save-to / font-picker-cjk-first / local-cjk-font-render / handdrawn-xiaolai-render / save-button-stable / ellipse-dblclick-center / library-addlibrary-import）。

## 1.1–1.7 票汇总

1.1 预览态官方菜单隐藏「保存到...」（同编辑态 export:false）· 1.2 字体选择器中文名优先排序 + 本地中文字体真实渲染生效/保存回显 · 1.3 手绘字体真实生效（离线打包 Xiaolai 12.67MB / 209 片）+ 合并去掉独立「小赖字体」选择项 · 1.4 字体分类按钮（手绘/正常/代码）中文提示补齐 · 1.5 保存按钮不加宽、文案恒「保存」+ spinner 指示 · 1.6 椭圆/菱形双击文字垂直居中（≤2px，保持单行 / 100x50）· 1.7 素材库链路（编辑会话跨页签保持 + addLibrary 拦截导入 + 「...」菜单本地文件选择导入）。

## 本次汇验发现的回归与修复

- **无功能回归**：1.1–1.7 的实现均通过全量回归，未发现新引入的回归。
- **汇验 spec 自身的两个测试基建坑**（已在 `e2e/tauri/excalidraw-editor-4-qg6-checkpoint.spec.ts` 修正，非产品缺陷）：
  - `page.addInitScript` 只在**下次导航**注入。原稿在 `goto` 之后才注册夹具，导致夹具不生效。改为在 `goto` 前注册系统字体覆盖与各场景夹具。
  - 官方 `registerLocalFont` 对同一 id **幂等不覆盖**。跨场景改变系统字体会让 id 漂移并与已注册项冲突（S3 一度渲染成 Georgia）。改为全场景共用同一套系统字体（含中文 `localized`），保证 id 稳定。
  - S6 需要捕获保存中态：mock 的 `save_excalidraw_document` 立即返回，无中间态。按 `excalidraw-save-button.spec.ts` 的做法 hook `__TAURI_INTERNALS__.invoke` 延迟 300ms，真实点击捕获 spinner。

## 遗留 / 真机待确认

见 `excalidraw-editor-4-real-device-checklist.md`。headless 无法覆盖 WKWebView 的字体度量、IME 组字、捏合手势 `event.target` 路径、iCloud 真实路径与系统文件选择 dialog，全部标注「需真机确认」。
