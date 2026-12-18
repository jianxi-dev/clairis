# #2797 / change format-fidelity-a / task 5.1 三格式 e2e 四态汇验

> 汇验票：三格式四态 e2e 已随 #2794 / #2795 / #2796 各自落地，本票逐格式核对覆盖完整性并汇总证据。无新增实现代码。

## 汇验矩阵（2026-12-18，main `5817cffc` 基线，编排者亲跑）

| 格式 | 打开 | 渲染 | 损坏 | 不可保存 | spec |
|---|---|---|---|---|---|
| docx | ✓（路由到 viewer） | ✓（编号字形/字号/合并表格/页眉页脚/嵌入图/锚点 14） | ✓（可读错误态） | ✓（Cmd+S 0 次） | `e2e/tauri/docx-fidelity.spec.ts` + `format-readonly-docx.spec.ts` + `docx-macro.spec.ts` |
| xlsx | ✓ | ✓（列宽像素/数字格式/日期换算/合并/冻结/虚拟滚动 44 行/超限 fail-closed） | ✓ | ✓ | `e2e/tauri/xlsx-fidelity-grid.spec.ts` |
| drawio | ✓ | ✓（官方 shape/压缩页解码/切页往返/缩放 fit/stencil 告警/远程请求 0） | ✓ | ✓ | `e2e/tauri/drawio-fidelity.spec.ts` + `format-readonly-diagrams.spec.ts` |

缺失态数 = 0（锚点 A-10.1）。

## 原始输出

```
PW_DEV_PORT=1450 npx playwright test --config=playwright.tauri.config.ts \
  e2e/tauri/docx-fidelity.spec.ts e2e/tauri/xlsx-fidelity-grid.spec.ts \
  e2e/tauri/drawio-fidelity.spec.ts e2e/tauri/format-readonly-docx.spec.ts \
  e2e/tauri/format-readonly-diagrams.spec.ts e2e/tauri/viewer-isolation.spec.ts \
  e2e/tauri/docx-macro.spec.ts
Running 33 tests using 6 workers
  33 passed (28.0s)
```

## QG-4 口径核对

三格式 fidelity spec 的断言全部为计算样式（fontSize / list-style-type / scale 变换 / 颜色）、几何（getBoundingClientRect 列宽、bbox、waypoint 命中、正文宽度差）、文本（格式化显示值 / 页眉页脚 / 告警文本）；元素存在型断言数 = 0（各票 PR 的 QG-4 逐条核对在案）。

## 每态证据

- docx：`.artifacts/2794/state-coverage.json`（5 态）
- xlsx：`.artifacts/2795/state-coverage.json`（5 态）
- drawio：`.artifacts/2796/state-coverage.json`（5 态）

## 需真机确认（交付说明）

headless Chromium 通过 ≠ 真机可用。以下差异 headless 不复现，交付后需真机 `npm run tauri dev` 走查：

1. **WKWebView 字体度量**：docx-preview 编号字形 / 字号段距在 WKWebView 的渲染度量可能与 Chromium 有差异。
2. **WKWebView sandbox iframe**：drawio 官方 viewer 在 WKWebView 的 sandbox / opaque origin / postMessage 行为（`DecompressionStream` 可用性）需真机确认。
3. **xlsx 虚拟滚动**：WKWebView 滚动事件频率与惯性滚动的视口收敛表现。
