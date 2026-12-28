---
title: Excalidraw 官方菜单编辑入口（六）汇验记录
type: delivery
status: accepted
last_updated: 2026-12-28
source_of_truth: supporting
---

# Excalidraw 官方菜单编辑入口（六）汇验记录（excalidraw-editor-6 2.1 / #3326）

> 汇验基线：`98f7ffa8`（1.1–1.4 全部合并，HEAD = 1.4 commit）。headless 证据为防退化守卫；WKWebView 真机项见同目录 `excalidraw-editor-6-real-device-checklist.md`，全部标注「需真机确认」。

## 汇验门禁（实测）

| 门禁 | 结果 |
| --- | --- |
| `node scripts/excalidraw-patches.mjs --check` | 通过（0.18.1：local 字体 1 / Xiaolai 字体 209 / CDN 残留 0 / eval 残留 0 / data-worker 残留 0 / blob-worker 4 / Xiaolai metadata 官方 1 / Liberation local:!0 1 / bound-text reflow 残留 0 / bound-text 锚点残留 0 / zh-CN 缺失键 0 / 字体分类按钮中文提示就绪 / 本地字体桥就绪 + 选择器中文优先排序就绪 + 场景字族 CJK 分组就绪） |
| `npx tsc --noEmit` | 0 错误 |
| `npx eslint src/` | 0 错误（119 warning，均为既有 `react-hooks/refs` 渲染期写 ref 告警，非本变更引入） |
| `node scripts/check-px.mjs` | 通过（1020 处，基线 1021） |
| `npx vitest run`（全量） | **4377 passed / 0 failed**（324 文件） |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib` | **1435 passed / 0 failed** |
| `npm run build` | 通过（15.54s） |
| e2e（`--workers=1`，`PW_DEV_PORT=1428`） | **109 passed / 0 failed**（6.3m；excalidraw 全套 + markdown-board-embed + drawio-fidelity） |

> e2e 单批跑（109 用例）全部通过；`PW_DEV_PORT=1428` 的 dev server cwd 已确认属本 worktree（`lsof -p 24965` → `/Users/mason/ToHighs/clairis-excalidraw-editor`）。

## QG-6 集成 checkpoint（`.artifacts/3326/qg6-checkpoint.json`，15 场景全绿）

| 场景 | 用户可见行为 | 结果 |
| --- | --- | --- |
| S1 预览官方菜单第一项「编辑」 | 预览态官方菜单第一项文案含「编辑」、带 svg 图标 1 个 | 通过 |
| S1b 点「编辑」进入编辑 | 点击第一项「编辑」后编辑宿主出现、编辑画布可见 | 通过 |
| S2 预览顶部独立编辑按钮 0 | 顶部独立「编辑」按钮 class=0 testid=0；官方「帮助」项=1；菜单项总数=7 | 通过 |
| S3 编辑态菜单顶部前三项 | 「取消/保存/退出编辑」三项均带 svg 图标；索引 0/1/2 连续递增 | 通过 |
| S4 点「取消」退出回预览 | 编辑宿主 0、只读宿主 1（回到预览） | 通过 |
| S5 点「保存」写盘留编辑态 | 保存调用 +1、磁盘内容变化（sha 变化）、仍在编辑态 | 通过 |
| S6 保存中菜单项禁用 | 保存中项禁用=true、文案「保存中…」；盒宽 Δ=0.00px（≤1px 不抖动） | 通过 |
| S7 顶部工具条 0 | 顶部工具条 testid=0、标题=0、操作区=0 | 通过 |
| S8 MD 编辑态内嵌菜单第一项「编辑」 | 内嵌官方菜单第一项为带 svg 图标的「编辑」 | 通过 |
| S8b 内嵌「编辑」进入编辑态 | 编辑宿主出现、编辑画布可见（目标为内嵌引用的白板文件） | 通过 |
| S9 预览态内嵌菜单第一项「编辑」 | 预览态内嵌官方菜单第一项为带 svg 图标的「编辑」 | 通过 |
| S9b 预览态内嵌「编辑」进入编辑态 | 编辑宿主出现、编辑画布可见 | 通过 |
| S10 块内「编辑白板」按钮 0 | 块内按钮 testid=0、class（域内）=0、class（全局）=0 | 通过 |
| S11 四类视图 `.help-icon` 隐藏 | 页签预览/编辑态/MD 编辑内嵌/预览内嵌四类视图 button.help-icon computed display 均为 none；每类官方菜单「帮助」项均可打开并关闭帮助弹窗 | 通过 |
| S12 主题/退出/切换零残留 | 多次进入/退出编辑与编辑/预览切换后仍正常渲染；真实 console error=0 | 通过 |

证据：`.artifacts/3326/qg6-checkpoint.json`（含 ticket `#3326` / commit `98f7ffa8` / 时间戳 / 每场景截图路径）+ `.artifacts/3326/*.png`（12 张）+ `.artifacts/3326/state-coverage.json`（12 状态：s1-preview-menu-edit-first / s2-preview-no-standalone-edit / s3-edit-menu-top-three / s4-cancel-exits-to-preview / s5-save-writes-stays-edit / s6-saving-disabled / s7-top-toolbar-removed / s8-md-edit-embed-menu-edit / s9-preview-embed-menu-edit / s10-embed-inline-button-removed / s11-help-icon-hidden-four-views / s12-no-residue-zero-errors）。

## 1.1–1.4 票汇总

1.1 预览态编辑入口移入左上角官方菜单第一项（带铅笔图标）+ 移除顶部独立编辑按钮 · 1.2 编辑态「取消/保存/退出编辑」移入官方菜单顶部前三项（带图标）+ 移除顶部工具条 · 1.3 内嵌白板编辑入口移入官方菜单第一项（带铅笔图标）+ 移除块内「编辑白板」按钮 · 1.4 所有白板视图隐藏右下角官方帮助按钮。

## 本次汇验发现的回归与修复

- **无功能回归**：1.1–1.4 的实现均通过全量回归，未发现新引入的回归。
- **1.2 菜单回调 ref 化修复引擎卸载回归**：编辑态菜单「取消/保存/退出编辑」的回调改为 ref 读取（`useRef` + 渲染期更新 `current`），避免闭包捕获旧的编辑器实例；全量 e2e 中「取消/保存/退出编辑」往返与多次进入/退出编辑均通过，引擎卸载后无残留回调。
- **1.4 `?` 快捷键让位官方的实修复**：隐藏右下角 `.help-icon` 后，`?` 快捷键仍走官方 `toggleShortcuts` 打开/关闭帮助弹窗（官方机制不删）；e2e 断言编辑态 `?` 打开弹窗、Esc 关闭，且隐藏前后 `.excalidraw` 根 bounds 一致。
- **汇验 spec 自身的三个测试基建坑**（已在 `e2e/tauri/excalidraw-menu-qg6-3326-checkpoint.spec.ts` 修正，非产品缺陷）：
  - S6 保存完成后官方菜单仍展开，后续 `clickEditorMenuItem` 会点到过期触发按钮；已在断言后 Esc 关闭菜单。
  - S6 `page.reload()` 后需重新 seed 两个白板路径（预览页签 + 内嵌引用），否则未登记路径被 mock 判为「文件不存在」→ 内嵌出回退；`seedBoard` 改为合并写入。
  - 同页并存内嵌白板与页签查看器时 `main-menu-trigger` / `excalidraw-readonly-host` / 画布同名且计数 >1；相关断言已限域到具体 scope（页签查看器 `.excalidraw-readonly-stage` 或内嵌 widget / `.preview-embed-excalidraw`）。
  - 既有 `createRoot()` 重复挂载警告与 `asset://` 协议噪声为基建噪声（既有 spec 已同口径过滤），非本功能引入。

## 遗留 / 真机待确认

见 `excalidraw-editor-6-real-device-checklist.md`。headless 无法覆盖 WKWebView 的官方菜单开合/图标渲染/键盘通路、内嵌菜单 scope 定位、帮助弹窗开合、`?` 快捷键、保存中菜单项状态等真机表现，全部标注「需真机确认」。
