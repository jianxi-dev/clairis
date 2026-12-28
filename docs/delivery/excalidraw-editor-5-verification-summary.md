---
title: Excalidraw 内嵌体验修正（五）汇验记录
type: delivery
status: accepted
last_updated: 2026-12-28
source_of_truth: supporting
---

# Excalidraw 内嵌体验修正（五）汇验记录（excalidraw-editor-5 2.1 / #3316）

> 汇验基线：`0b4762d8`（1.1–1.4 全部合并，HEAD = 合并 1.4 后的 main）。headless 证据为防退化守卫；WKWebView 真机项见同目录 `excalidraw-editor-5-real-device-checklist.md`，全部标注「需真机确认」。

## 汇验门禁（实测）

| 门禁                                                    | 结果                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node scripts/excalidraw-patches.mjs --check`           | 通过（0.18.1：local 字体 1 / Xiaolai 字体 209 / CDN 残留 0 / eval 残留 0 / data-worker 残留 0 / blob-worker 4 / Xiaolai metadata 官方 1 / Liberation local:!0 1 / bound-text reflow 残留 0 / bound-text 锚点残留 0 / zh-CN 缺失键 0 / 字体分类按钮中文提示就绪 / 本地字体桥就绪 + 选择器中文优先排序就绪 + 场景字族 CJK 分组就绪） |
| `npx tsc --noEmit`                                      | 0 错误                                                                                                                                                                                                                                                                                                                                                              |
| `npx eslint src/`                                       | 0 错误                                                                                                                                                                                                                                                                                                                                                              |
| `node scripts/check-px.mjs`                             | 通过（1020 处，基线 1021）                                                                                                                                                                                                                                                                                                                                          |
| `npx vitest run`（全量）                                | **4339 passed / 0 failed**（322 文件）                                                                                                                                                                                                                                                                                                                              |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib` | **1427 passed / 0 failed**                                                                                                                                                                                                                                                                                                                                          |
| `npm run build`                                         | 通过（13.73s）                                                                                                                                                                                                                                                                                                                                                      |
| e2e（`--workers=1`，`PW_DEV_PORT=1428`）                | **95 passed / 0 failed**（5.0m；excalidraw 全套 + markdown-board-embed + drawio-fidelity）                                                                                                                                                                                                                                                                          |

> e2e 单批跑（95 用例）全部通过；`PW_DEV_PORT=1428` 的 dev server cwd 已确认属本 worktree（`lsof -p 24965` → `/Users/mason/ToHighs/clairis-excalidraw-editor`）。

## QG-6 集成 checkpoint（`.artifacts/3316/qg6-checkpoint.json`，12 场景全绿）

| 场景                        | 用户可见行为                                                                                                       | 结果 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---- |
| S1 编辑内嵌初始 fit         | 编辑态内嵌初始：左 21.8 右 808.2（容器宽 830），内容中心偏移 dx=0.0px（≤5% 容器宽），右缘不越界                     | 通过 |
| S2 容器缩窄重适配           | 容器缩窄至 600px 后：左 10.1 右 571.9（容器宽 582），右缘不越界                                                     | 通过 |
| S3 手动缩放不被覆盖         | 手动缩放 zoom=0.600；再次改变容器宽度后 zoom=0.600（保留=true）                                                     | 通过 |
| S4 预览内嵌显示图形         | 预览态内嵌：画布 822x560、场景图形 41 个、画面非空白=true、无回退=true                                              | 通过 |
| S5 预览内嵌宽幅非窄条       | 预览态内嵌宿主宽 856px（正文区 856px），非窄条                                                                      | 通过 |
| S6 预览内嵌 fit 居中        | 预览态内嵌 fit：左 17.8 右 804.2（容器宽 822），内容中心偏移 dx=0.0px（≤5%）                                        | 通过 |
| S7 「编辑白板」打开居中     | 预览点「编辑白板」进入编辑：内容中心偏移 dx=0.0px dy=0.0px（≤5%），全部图形在可视区                                 | 通过 |
| S8 直接打开编辑同口径基线   | 直接打开 dazuka 进入编辑：内容中心偏移 dx=0.0px dy=0.0px（与 S7 同口径）                                           | 通过 |
| S9 亮色主题内嵌跟随         | 官方 theme=light=true、宿主底色=--app-bg=true、渲染主色 #f7f7f6→目标 #f7f7f6（Δ0 ≤1）                              | 通过 |
| S10 暖色主题内嵌跟随        | 官方 theme=light=true、宿主底色=--app-bg=true、渲染主色 #f2e9da→目标 #f2e9da（Δ0 ≤1）                              | 通过 |
| S11 暗色主题内嵌跟随        | 官方 theme=dark=true、宿主预补偿底色（≠--app-bg）=true、渲染主色 #131415→目标 #131316（Δ1 ≤1）                     | 通过 |
| S12 主题实时切换 + 零残留   | 编辑态三主题实时刷新 dark/warm/light；预览态 dark/warm/light；多次挂载/卸载后仍正常渲染；真实 console error=0      | 通过 |

证据：`.artifacts/3316/qg6-checkpoint.json`（含 ticket `#3316` / commit / 时间戳 / 每场景截图路径）+ `.artifacts/3316/*.png`（12 张）+ `.artifacts/3316/state-coverage.json`（12 状态：s1-edit-embed-fit-center / s2-container-narrow-refit / s3-manual-zoom-preserved / s4-preview-embed-shows-graphics / s5-preview-embed-wide / s6-preview-embed-fit-center / s7-edit-board-open-center / s8-direct-open-edit-baseline / s9-light-theme / s10-warm-theme / s11-dark-theme / s12-theme-live-refresh-no-residue）。

## 1.1–1.4 票汇总

1.1 编辑态内嵌白板初始按容器宽度适配居中 + resize 重适配（手动缩放后不强制覆盖）· 1.2 预览态内嵌白板正常显示图形（高度链路 + 类名收口，不空白不窄条）· 1.3 「编辑白板」打开后内容默认适配居中（fit 等容器布局完成，与直接进入编辑同口径）· 1.4 内嵌白板主题跟随应用当前主题并实时刷新（亮/暖官方 light + 宿主 --app-bg；暗色官方 dark + 预补偿底色）。

## 本次汇验发现的回归与修复

- **无功能回归**：1.1–1.4 的实现均通过全量回归，未发现新引入的回归。
- **汇验 spec 自身的两个测试基建坑**（已在 `e2e/tauri/excalidraw-embed-qg6-3316-checkpoint.spec.ts` 修正，非产品缺陷）：
  - S3 的 canvas 选择器 `.cm-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive` 在编辑态解析到 2 个元素（一个真实画布、一个 0x0 占位），需 `.first()` 取真实画布。
  - S8 紧接 S7（预览点「编辑白板」已进入编辑态）之后，直接 openFile 同一文件不会产生「编辑入口」；需先 `forceCloseTab` 清场回到「直接打开文件」起点。
  - 既有 `createRoot()` 重复挂载警告为基建噪声（e4 spec 已同口径过滤），非本功能引入。

## 遗留 / 真机待确认

见 `excalidraw-editor-5-real-device-checklist.md`。headless 无法覆盖 WKWebView 的内嵌高度链路、字体度量、fit-to-width 真机表现、主题实时刷新与捏合/滚动手势路径，全部标注「需真机确认」。
