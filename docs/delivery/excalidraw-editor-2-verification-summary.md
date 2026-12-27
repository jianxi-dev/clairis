---
title: Excalidraw 编辑体验修正汇验记录
type: delivery
status: accepted
last_updated: 2026-12-26
source_of_truth: supporting
---

# Excalidraw 编辑体验修正汇验记录（excalidraw-editor-2 2.1 / #3227）

> 汇验基线：origin/main `cc43a1de`（1.1–1.9 全部合并）。headless 证据为防退化守卫；WKWebView 真机项见同目录 `excalidraw-editor-2-real-device-checklist.md`，全部标注「需真机确认」。

## 汇验门禁（实测）

| 门禁                                     | 结果                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| `npx tsc --noEmit`                       | 0 错误                                                                     |
| `npx eslint src/`                        | 0 错误（既有 warning）                                                     |
| `node scripts/check-tokens.mjs`          | 通过                                                                       |
| `node scripts/check-app-acl.mjs --check` | 158/158 同步                                                               |
| `bash scripts/css-manifest-check.sh`     | 141/283 通过                                                               |
| `node scripts/check-px.mjs`              | 1019 处（基线 1021）                                                       |
| `cargo test --lib excalidraw`            | 95 passed                                                                  |
| `npm run build`                          | 通过（22.0s）                                                              |
| e2e（13 spec / --workers=1）             | **50 passed**（excalidraw 12 套 + markdown-board-embed + drawio-fidelity） |

## QG-6 集成 checkpoint（.artifacts/3227/qg6-checkpoint.json，6 场景全绿）

| 场景                             | 用户可见行为                                |
| -------------------------------- | ------------------------------------------- |
| 1 原生 `.excalidraw`             | 只读白板（官方只读视图）+「编辑」入口       |
| 2 `.excalidraw.md`（Obsidian）   | Drawing 块解码渲染白板 + 编辑入口           |
| 3 `.excalidraw.svg`              | 内嵌 scene 渲染白板 + 编辑入口              |
| 4 `.excalidraw.png`              | 内嵌 scene 渲染白板 + 编辑入口              |
| 5 裸 `.md` 白板（`思考致富.md`） | 按白板打开（非 Markdown 乱码）              |
| 6 Markdown 内嵌白板              | `![白板](demo.excalidraw)` 内嵌官方只读画布 |

## 1.1–1.9 票汇总（G3 批次 1–9 已贴 #3217）

1.1 官方只读预览/主题色背景/全幅 · 1.2 draw.io 全幅 · 1.3 裸 `.md` 白板识别 · 1.4 保存留编辑态 · 1.5 移除导出按钮 · 1.6 撤销重做快捷键 · 1.7 内嵌白板修复 · 1.8 分屏捏合缩放隔离 · 1.9 引擎中文 + 多语言预留。

## 遗留 / 真机待确认

见 `excalidraw-editor-2-real-device-checklist.md`。
