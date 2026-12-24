---
title: Excalidraw 编辑引擎全格式汇验记录
type: delivery
status: accepted
last_updated: 2026-12-24
source_of_truth: supporting
---

# Excalidraw 编辑引擎全格式汇验记录（excalidraw-editor 3.1 / #3171）

> 汇验基线：origin/main `3b4b8eac`（1.1–2.5 全部合并）。
> headless 证据（Chromium + tauri-mock）为防退化守卫；WKWebView 真机项见同目录 `real-device-checklist.md`，全部标注「需真机确认」。

## 一、QG-6 集成 checkpoint（.artifacts/3171/qg6-checkpoint.json）

构建通过（`npm run build` 12.76s）后，真实打开一次各格式，记录用户可见行为：

| 场景                                            | 用户可见行为                                                                        | 结果 | 截图                 |
| ----------------------------------------------- | ----------------------------------------------------------------------------------- | ---- | -------------------- |
| `.excalidraw` 打开 → 只读白板 → 编辑画矩形 → ⌘S | 预览出现矩形白板；编辑态画布出现；保存落盘 1 次；保存后自动回只读预览（新内容可见） | ✓    | check-excalidraw.png |
| `.excalidraw.md` 打开                           | Obsidian 格式 Drawing 块解码渲染白板 + 编辑入口                                     | ✓    | check-md.png         |
| `.excalidraw.svg`（内嵌 scene）打开             | 白板渲染 + 编辑入口                                                                 | ✓    | check-svg.png        |
| `.excalidraw.png`（内嵌 scene）打开             | 白板渲染 + 编辑入口                                                                 | ✓    | check-png.png        |
| Markdown `![白板](x.excalidraw)` 内嵌           | 编辑态内嵌只读白板（矩形）+「编辑白板」入口                                         | ✓    | check-inline.png     |

checkpoint 结论：**四格式 + Markdown 内嵌全链用户路径通过**（5/5）。

## 二、e2e 汇验（主路径：打开 → 编辑 → 保存 → 取消 → 错误态）

7 个 spec / 24 条全部通过（15.8s，Chromium headless + tauri-mock）：

| spec                             | 条数 | 覆盖                                                                     |
| -------------------------------- | ---- | ------------------------------------------------------------------------ |
| excalidraw-editor.spec.ts        | 2    | 默认只读 / 编辑入口 / 退出回只读（R-1）                                  |
| excalidraw-save.spec.ts          | 3    | ⌘S 保存 / 外部冲突拒收 / 取消不写盘（R-3）                               |
| excalidraw-fidelity.spec.ts      | 4    | merge 保真 / 32MB 超限 / 5MB 保存 / 关闭拦截取消与丢弃（R-6）            |
| excalidraw-markdown.spec.ts      | 5    | Obsidian json 与 compressed-json 往返 / 块外字节不变 / locked / 缺块损坏 |
| excalidraw-image-formats.spec.ts | 4    | SVG/PNG 内嵌往返 / 无 scene 降级 / 取消不写盘                            |
| excalidraw-export.spec.ts        | 4    | 导出另存 SVG/PNG / 原文件不变 / 取消零产物 / 导出产物重开闭环            |
| markdown-board-embed.spec.ts     | 3    | 内嵌白板零编辑 chunk / Obsidian 内嵌 / 缺失回退                          |

失败数 = 0。防退化（既有行为）与新增路径均无回归。

## 三、全 change 门禁汇总（3b4b8eac 实测）

| 门禁                                                   | 结果                                                                |
| ------------------------------------------------------ | ------------------------------------------------------------------- |
| `npx tsc --noEmit`                                     | 0 错误                                                              |
| `npx eslint src/`                                      | 0 错误（warnings 既有）                                             |
| `node scripts/check-tokens.mjs`                        | 通过                                                                |
| `node scripts/check-app-acl.mjs --check`               | 158/158 同步                                                        |
| `bash scripts/css-manifest-check.sh`                   | 143/282                                                             |
| `node scripts/check-px.mjs`                            | 1019 处（基线 1021，只减不增）                                      |
| `cargo test --lib excalidraw`                          | 89 passed                                                           |
| `npm test`（vitest 全量）                              | 312 文件 / 4179 tests 全过                                          |
| `npm run build`                                        | 通过（12.76s）                                                      |
| e2e（7 spec）                                          | 24/24 passed                                                        |
| `./scripts/cw-conformance.sh verify excalidraw-editor` | 退出 0                                                              |
| QG-5 各票独立探针                                      | 1.3（5 场景×3）/ 2.1（4×3）/ 2.2（5×3）/ 2.3（4×3）/ 2.4（4×3）全绿 |
| QG-6 集成 checkpoint                                   | 5 场景全绿（本记录第一节）                                          |

## 四、四态 state-coverage 汇总

| 票        | 目录             | 状态数 |
| --------- | ---------------- | ------ |
| 1.1 #3163 | .artifacts/3163/ | 4      |
| 1.2 #3164 | .artifacts/3164/ | 4      |
| 1.3 #3165 | .artifacts/3165/ | 5      |
| 2.1 #3166 | .artifacts/3166/ | 4      |
| 2.2 #3167 | .artifacts/3167/ | 5      |
| 2.3 #3168 | .artifacts/3168/ | 4      |
| 2.4 #3169 | .artifacts/3169/ | 4      |
| 3.1 #3171 | .artifacts/3171/ | 5      |

## 五、conformance 锚点核验

- **A-6.1（汇验证据制品）**：各 ui 票 state-coverage ≥ 4 ✓；`.artifacts/excalidraw-editor/real-device-checklist.md` 存在、非空、WKWebView 项全部标注「需真机确认」✓；集成 checkpoint 记录含 `QG-6`（qg6-checkpoint.json `checkpoint` 字段）✓。
- **A-6.2（审计与台账落档）**：`docs/delivery/format-viewers-dependency-audit.md` §2.6 标 SUPERSEDED + §2.7「采纳（带条件）」台账 ✓；`docs/design/system/decisions.md` 含 excalidraw-editor 三行台账（编辑入口 / 编辑工具栏 / Markdown 内嵌白板）✓。

## 六、残留与移交

- 真机 WKWebView 清单（`real-device-checklist.md`）：首开/首编延迟、字体网络面板、IME、剪贴板、实机保存对话框、真实 Obsidian/iCloud 文件——**全部未测，需真机确认**，不伪造结果。
- 取消 / 关闭残留：各态 e2e 断言编辑宿主与浮层归零（fidelity/export/embed 系列），无临时节点残留。
