# 交付对账表 — #3428（drawio-editing/1.1）QG-5 REJECT 修复

## 修复的三个 REJECT 问题

| 问题 | 根因 | 修复 | 证据 |
|---|---|---|---|
| 画布从未渲染 | iframe 同设 `src` + `srcDoc`，srcdoc 优先 → 官方 index.html 从不加载 | 改单入口页：iframe 只用 `src` 指向自建 `biaoyue.html` | frameLocator 断言画布容器几何盒 + svg 内容非空；cw-vision 复核截图确认「带网格画布的图表编辑器」 |
| 官方页在 opaque origin 下 CSS/资源被 CORS 拦 | `sandbox="allow-scripts"` 无 allow-same-origin → origin 'null'，`<link>` CSS 与 XHR 语言包跨源被拦 | CSS 内联进 biaoyue.html；语言包用 `<script src="resources/dia.js">` 加载（经典脚本不受 CORS 限）+ 包装 `mxUtils.getAll` 跳过 XHR | 探针：`bodyDisplay: grid`、`diagramH: 433`、svgText 含全部图标签 |
| e2e 断言薄弱 | 查完 sandbox 即退出；test2 用 500ms 固定 sleep | 删 sleep；frameLocator 真断言画布容器 + 几何盒 + svg 内容 + `graph.isEnabled()`；状态文案「编辑中」 | e2e 2 passed（13.2s） |

## code-review 后补修（Standards + Spec 双轴）

- **CSP 回归**：`biaoyue.html` 无 CSP meta（Tauri `dangerousDisableAssetCspModification: true` 不注入，子框架不继承父 CSP）。已加页内 meta CSP（`default-src 'none'`、`connect-src 'none'`、script/style/img/font 仅 self/data/blob）。
- **压缩页净化绕过**：宿主 `sanitizeXmlText` 只净化未解压的 mxfile，桥内 `Graph.decompress` 后直接 `setGraphXml`。已在桥内加 `sanitizeModel`（解压后、`setGraphXml` 前），与宿主同逻辑。
- **死代码**：`editor/index.html` 切换后无引用，已删除。
- **PROVENANCE 漂移**：已更新「复用方式」（biaoyue.html + dia.js + images/ + CSP）。
- **多页**：桥仍只加载 `diagrams[0]`（本票红线不做保存，多页保持属后续票）；已在汇报中标注为已知限制。

## 范围红线遵守

- 不改官方 editor 资产文件（PreConfig/bootstrap/app.min.js 原样）；`biaoyue.html` 是自建入口页。
- 不放宽 CSP、不加 allow-same-origin（保持 `sandbox="allow-scripts"`）。
- 不改 openspec delta、不动主工作区、不 push、不动 issue。
- 不用固定 sleep（e2e 全事件驱动等待）。
- 编辑态改动暂存内存，退出丢弃；不做保存/防抖/上限。

## 新增/修改文件

- 新增 `public/viewers/drawio/editor/biaoyue.html`（单入口页：内联 grapheditor.css + 桥脚本）
- 新增 `public/viewers/drawio/editor/resources/dia.js`（dia.txt 内联，绕 CORS）
- 新增 `public/viewers/drawio/editor/images/`（官方 UI 图标，消除 404）
- 改 `src/components/Content/DrawioEditor.tsx`（单入口 src + 净化 + 消息协议）
- 改 `e2e/tauri/drawio-editing.spec.ts`（真画布断言，无 sleep）
- 重录 `.artifacts/3428/` 4 态截图 + state-coverage.json

## 验证（四件套 + e2e）

- `npx tsc --noEmit`：绿
- `npx eslint src/`：0 errors（124 warnings 仓库既有）
- `npm test`：4431 passed；docxStream.test.tsx 在全量并发下 flaky（单跑 25 passed，非本票引入）
- `cargo test drawio`：全绿
- `openspec validate drawio-editing --strict`：绿（exit 0）
- e2e `drawio-editing.spec.ts`：2 passed

## 画布已渲染的自证

- e2e frameLocator 断言：`.geDiagramContainer` 可见 + 几何盒 width>0/height>0 + `.geDiagramContainer svg` textContent 长度 >0。
- cw-vision describe `02-drawio-editing.png` 原文：「右侧主工作区内嵌 draw.io 流程图编辑器」「带网格画布的图表编辑器」「画布中的图表采用柔和马卡龙配色」。
- 宿主状态文案：「编辑中（改动暂存内存，退出丢弃）」。
