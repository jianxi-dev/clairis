---
title: PPTX 查看器页宽 / 幻灯片浏览 / 多选 / 复制 汇验记录
type: delivery
status: accepted
last_updated: 2026-12-28
source_of_truth: supporting
---

# PPTX 查看器页宽 / 幻灯片浏览 / 多选 / 复制 汇验记录（pptx-pages-view 2.1 / #3308）

> 汇验基线：`a15849a1`（1.1–1.4 全部合并）。headless 证据为防退化守卫；WKWebView 真机项见同目录 `pptx-pages-view-real-device-checklist.md`，全部标注「需真机确认」。

## 汇验门禁（实测）

| 门禁 | 结果 |
| --- | --- |
| `npx tsc --noEmit` | 0 错误 |
| `npx eslint src/` | 0 errors（115 既有 warnings） |
| `node scripts/check-px.mjs` | 通过（1020 处，基线 1021） |
| `bash scripts/css-manifest-check.sh` | 通过（141 declared / 283 defined） |
| `npx vitest run`（全量） | 324 files / **4370 passed / 0 failed** |
| `cargo test --manifest-path src-tauri/Cargo.toml --lib` | **1435 passed / 0 failed** |
| `npm run build` | 通过（42.38s） |
| PPTX e2e（`--workers=1`，`PW_DEV_PORT=1440`） | **31 passed / 0 failed**（`pptx-pages-view` 13 + `pptx-zoom` 4 + `pptx-round3` / `pptx-round4` / `pptx-device-fixes` / `pptx-arrow-image-tab` 其余 14） |
| `openspec validate --strict pptx-pages-view` | 通过 |
| `./scripts/cw-conformance.sh verify pptx-pages-view` | 通过 |
| `./scripts/cw-data-surface.sh new pptx-pages-view` | 六栏齐全（无新增可配置字段） |
| `./scripts/cw-tickets-check.sh --change pptx-pages-view --live` | 通过（C1/C11/C12） |

> `e2e/tauri/format-readonly-xlsx-pptx.spec.ts` 仍存在 4 条既有基线失败（第 67/108/1154/1289 行；已在 origin/main `98d9a146` 复现一致），与本 change 无关；本 change 对其修改的缩放断言用例通过。

## QG-5 独立探针与多态证据（`.artifacts/3308/state-coverage.json`，4 态全 passed）

| 状态 | 截图 | 断言 |
| --- | --- | --- |
| wide-960 | `.artifacts/3308/wide-960.png` | passed |
| sorter-sections | `.artifacts/3308/sorter-sections.png` | passed |
| thumbs-multiselect | `.artifacts/3308/thumbs-multiselect.png` | passed |
| copy-copied | `.artifacts/3308/copy-copied.png` | passed |

> 各票独立探针：3304（`.artifacts/3304/`）、3305（`.artifacts/3305/`）、3306（`.artifacts/3306/`）、3307（`.artifacts/3307/`），原始 PROBE 行已贴于各票。

## 1.1–1.4 交付汇总

- **1.1 页面宽度自适应**：去 1200px 列宽上限 + 960px 基准 + 窄窗格等比缩放。
- **1.2 幻灯片浏览视图**：页网格 / 分区标题分组 + 单击 / Ctrl / Shift / 拖拽圈选 + 选中边框 + 双击返回定位。
- **1.3 缩略图多选**：与幻灯片浏览共享选中集 + Ctrl / Shift / 拖拽圈选 + 选中边框。
- **1.4 复制选中页全部内容**：⌘C / 复制按钮，多页按页序，未选不劫持，空文本提示。

## 未交付 / 后续

- 对账 #5「发送到 AI 窗口」按用户「后续考虑」暂缓，本期仅预留选中模型与 `pptxPageText` 纯函数复用点。

## 真机待确认

- 全部真机项见 `pptx-pages-view-real-device-checklist.md`（及 `.artifacts/pptx-pages-view/real-device-checklist.md`），所有条目均标注「需真机确认」。

## QG-6

- 票数 5 < 6，不强制 QG-6 集成 checkpoint；2.1 已完成全量回归 + 4 态证据汇验。
