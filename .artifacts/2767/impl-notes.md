# #2767 — 六格式只读 view 样式隔离 + 修表格撑满（impl-notes）

Change: `viewer-document-foundations` / task 3.1
分支: `feat/viewer-isolation`（worktree `/Users/mason/ToHighs/clairis-format-viewer`）
未提交任何 commit。

## 改动文件

| 文件 | 改动 |
|---|---|
| `src/styles/viewers.css` | 新增。六 viewer 独立作用域 `.viewer-scope`：纸面 / 排版基座（标题、段落、行内、列表）+ 表格（`width: max-content` + `.table-wrap` `overflow:auto`）+ 各 view 专属（xlsx sheet 页签 / 单元格、pptx 幻灯片、xmind 大纲树、excalidraw/drawio SVG 画布）。 |
| `src/main.tsx` | 引入 `./styles/viewers.css`（紧跟 `reader.css`）。 |
| `src/components/Content/{Docx,Xlsx,Pptx,Xmind,Excalidraw,Drawio}Viewer.tsx` | 内容容器 class 由 `preview-content <kind>-readonly` 改为 `viewer-scope <kind>-readonly`；占位/加载/错误态同步；内联色由 `--reader-ink-3` 改为 `--viewer-ink-3`；文件头注释同步。 |
| `e2e/tauri/viewer-isolation.spec.ts` | 新增。5 条断言（xlsx 横向 / docx 作用域 / docx 无远程请求 / 四 view 作用域 / Markdown 不受影响）。 |

## 关键决策

- **作用域选择**：`.viewer-scope` 与 `.preview-content` 平行，不继承 Markdown 排版。`--type-*` / `--heading-*` / `--tone-*` 变量由 `ContentArea` 的 `editorThemeVars` 挂在公共祖先，故标题字号 / 颜色 / 正文字号仍与阅读区一致（视觉无回归）。
- **表格撑满修复**：`.preview-content table { width:100% }` 不再作用于 viewer。`.viewer-scope table { width: max-content; min-width: 0 }` + `.table-wrap { overflow:auto; max-width:100% }` → 列按内容自然宽度并排，超宽时容器横向滚动，不挤压成单列。
- **docx 安全边界**：`DocxViewer` 渲染的是 Rust `read_docx_document` 返回的受控节点闭集（段落 / 标题 / 表格 / 列表），纯文本 + `strong`/`em`，不经 `dangerouslySetInnerHTML`，不解析 `w:drawing` / `w:altChunk` / 远程字体，因此无远程请求。未引入 `docx-preview`（属 `format-fidelity-a`）。
- **drawio / excalidraw**：渲染解析后的几何 → 内联 SVG，无 `<image>` / `<foreignObject>` / 远程资源。spec D3 的「独立 sandbox iframe」未采纳：现有渲染器是纯内联 SVG，改 iframe 会重写渲染器（超出本票范围），且内联 SVG 已无远程加载面。已在 impl-notes 记录该偏离。
- **CSP**：未改 `tauri.conf.json`（仍 `csp: null`），未全局收紧 HTML 预览。

## 验证命令与原始结果

```
$ npx tsc --noEmit
TSC_EXIT=0

$ npx eslint src/
✖ 66 problems (0 errors, 66 warnings)   # 0 error；66 条为存量 warning
ESLINT_EXIT=0

$ npm test
 Test Files  275 passed (275)
      Tests  3496 passed (3496)

$ node scripts/check-tokens.mjs
A 裸色值：通过（无新增，基线只减不增）
B 双向对账：通过
C 对比度：通过
TOKENS_EXIT=0

$ bash scripts/css-manifest-check.sh
  ✅ All decoration CSS classes have definitions
MANIFEST_EXIT=0

$ PW_DEV_PORT=1460 npx playwright test --config=playwright.tauri.config.ts e2e/tauri/viewer-isolation.spec.ts --workers=1
  5 passed (13.1s)

$ PW_DEV_PORT=1458 npx playwright test --config=playwright.tauri.config.ts \
    e2e/tauri/format-readonly-xlsx-pptx.spec.ts e2e/tauri/format-readonly-diagrams.spec.ts \
    e2e/tauri/format-readonly-docx.spec.ts e2e/tauri/docx-macro.spec.ts --workers=1
  14 passed (24.7s)
```

## xlsx 横向几何（实测）

```
wrapClient=1150  wrapScroll=1364  tableW=1364  canScroll=true
```

12 列宽表自然宽度 1364px > 容器 1150px，容器可横向滚动；同一行单元格 y 一致、x 递增（并排）。

## 截图

- `01-xlsx-multi-column.png` — 12 列并排，右侧「备注说明」列被容器裁切（横向滚动可见）
- `02-docx-view.png` — 标题（红）/ 正文（粗斜体）/ A1·B1 并排表格
- `03-pptx-view.png` — 两页幻灯片，标题 + 文本块 + 分隔线
- `04-xmind-view.png` — 大纲树
- `05-drawio-view.png` — 节点 + 连线 SVG
- `06-excalidraw-view.png` — 矩形 / 椭圆 / 箭头 / 文本 SVG
- `07-markdown-unaffected.png` — 切回 Markdown 后 `.preview-content` 正常，无 viewer-scope 残留

## 已知偏离 / 后续

- drawio / excalidraw 未走 sandbox iframe（spec D3）：内联 SVG 已无远程加载面，改 iframe 需重写渲染器，超出本票「不重写渲染器」约束。若后续要 iframe，应在 `format-fidelity-a` 或专门票内做。
- WKWebView 真机滚动行为需真机确认（headless 不复现锚定 / 滚动条差异）。
