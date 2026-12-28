# proposal — pptx-sorter-refine

> spec issue：[#3340](https://github.com/jianxi-dev/clairis/issues/3340)（`## 输入对账（6 行）`已确认：#1 选备选 A，其余全按默认，2026-12-28）
> 前置 change：`pptx-pages-view`（#3302，已归档 `2026-12-28-pptx-pages-view`）——本 change 为其真机复测修正轮（同 `excalidraw-editor-4` 先例）。

## Why

`pptx-pages-view` 交付的幻灯片浏览视图真机复测暴露 4 个体验缺口（缩放不联动、无 Esc 退出与文案互换、分组标题偏大且不可点）与 2 个选中态缺陷（双边框、单击残留），用户逐条反馈（#3340 输入对账），需按真机反馈修订。

## What Changes

- 幻灯片浏览页网格支持工具条缩放（+/-、⌘+/⌘-/⌘0、Ctrl+滚轮/捏合），浏览态与阅读态**各自记忆缩放**（用户裁决备选 A）：进入浏览沿用浏览视图上次的缩放记忆，退出回阅读态沿用阅读态记忆，⌘0 各自复位 100%。
- 浏览态按 Esc 退回阅读视图（演示全屏/浮层打开时浮层优先，不抢 Esc；退出不清除已选页）；开关按钮文案随状态互换：普通态「幻灯片浏览」、浏览态「阅读视图」。
- 分组标题字号小一档（12px → 11px，落 `docs/design/system/decisions.md` 台账一行）；点击分组标题 = 选中该分组全部页（并入当前选中集，不清空其他已选页；无分区平铺态无此交互）。
- **缺陷修复**：同一页只显示一条强调色边框——选中态 = outline 强调色边框，当前页 = 页码高亮/底色标记（不再画 border），缩略图栏与页网格一致；无修饰键单击其他页 = 选中集替换 + 切当前页，前一页选中边框消失（无残留）。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `reading`：「pptx 幻灯片浏览视图与多选」requirement 修订——浏览态缩放（独立记忆）、Esc 退出与开关文案互换、分组标题字号/整组选择、单边框选中语义与单击替换（MODIFIED，替换原 requirement 全文与全部 scenario）。

## Impact

- 前端：`src/components/Content/PptxViewer.tsx`（浏览态缩放状态、Esc 键绑、开关文案、分组标题点击、选中/当前页渲染类）、`src/styles/viewers.css`（`.pptx-sorter-item.is-active/is-selected` 边框语义、`.pptx-sorter-section-title` 字号、网格项缩放尺寸）、`src/lib/pptxSelection.ts`（如需整组选择纯函数 `groupSelection`）。
- 测试：`e2e/tauri/pptx-pages-view.spec.ts` 扩展（缩放联动/⌘0、Esc/文案、分组标题点击、单边框计算样式、单击替换）+ 既有用例断言修订（双边框 → 单边框口径）。
- 设计系统：`docs/design/system/decisions.md` 追加一行台账（分组标题字号）。
- 不改 Rust 后端、不改原文件字节、不改配置 schema（无数据面字段）。
