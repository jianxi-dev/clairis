# vsdx 离线导入 spike（drawio-editing 1.1）

## 结论

**成功**：官方 draw.io editor 客户端的 VSDX 导入模块在 sandbox（零远程请求）
内可把 `.vsdx`（Visio OOXML zip）转换为 mxfile XML。本仓 `.vsdx` 打开路由到
编辑表面在技术上可行，不必降级为可读提示。

## 探针设置

- 探针页：`public/viewers/drawio/editor/vsdxImporter.html`（官方独立导入页，
  加载 `js/vsdxImporter.js` + `js/app.min.js` + `js/extensions.min.js`）
- 夹具：`.artifacts/drawio-editing/minimal.vsdx`（最小 OOXML zip，含
  `[Content_Types].xml` / `visio/document.xml` / `visio/pages/pages.xml` /
  `visio/pages/page1.xml`，2484 B）
- 服务：`python3 -m http.server 1425`（`public/` 静态），探针用 Playwright
  Chromium headless 打开 `http://localhost:1425/viewers/drawio/editor/vsdxImporter.html`，
  页内 `window.doImport(null, ok, err, blob)` 喂入 vsdx 字节。
- 探针脚本：`tmp-vsdx-probe.mjs`（一次性，未提交）

## 导入链（一手核验）

- `EditorUi.prototype.importVisio`（`js/app.min.js`）：
  - 若 `this.doImportVisio` 已定义 → 直接 `doImportVisio(f, k, B, q)`；
  - 否则 `mxscript(window.DRAWIO_SERVER_URL + "js/extensions.min.js", E, ...)`。
- `doImportVisio`（`js/extensions.min.js`，内联）：
  - `new com.mxgraph.io.mxVsdxCodec(this).decodeVsdx(c, k, null, p)`；
  - `mxVsdxCodec` / `mxVsdxModel` / `VsdxShape` 等模型类与 `JSZip` 均内联在
    `extensions.min.js`（`grep -c`：JSZip 5、mxVsdxCodec 15、decodeVsdx 3）。
- 解码读 `visio/document.xml` + `visio/pages/pages.xml`（`vsdxPlaceholder="visio"`），
  页清单 → `mxVsdxModel.getPages()` → 逐页 `importPage` → 输出 mxfile XML。

## 探针原始输出

```json
{
  "result": {
    "ready": true,
    "xml": "<?xml version=\"1.0\" encoding=\"UTF-8\"?><mxfile><diagram name=\"Page-1\" id=\"Page-1\">UzV2zq1wL0osyPDNT0nNUTUyKC6pzElVNXZRNTJKSU1LLM0p0QULGQEFVI1dVY2di/LzSyCs3Arn1ByQpswUiA4DkCIjNxyyhmBZg4LEotS8EiwagAyE2UAOisuMXQE=</diagram></mxfile>"
  },
  "remote": [],
  "logs": []
}
```

- `ready: true`：`window.doImport` 可用（`vsdxImporter.js` 已加载）。
- `xml`：转换产物为合法 mxfile XML（`<mxfile><diagram name="Page-1" ...>`，
  diagram 内容为 base64 压缩的 mxGraphModel）。
- `remote: []`：**零远程请求**（探针监听所有非 localhost / file / data 请求）。
- `logs: []`：无 console error / pageerror。

## 失败路径对照（非夹具问题，记录以澄清）

首版夹具只含 `visio/pages/page1.xml`、缺 `visio/pages/pages.xml`（页清单），
导入器报 `Cannot read properties of null (reading 'entries')`（`getPages()` 返
回 null）。补页清单后成功。结论：导入模块本身可用，失败是夹具不完整。

## 边界与后续

- 本 spike 只做「转换可行性」先验，不做 `.vsdx` 登记 / 路由 / 保存（2.1 / 1.3 票）。
- 原始 `.vsdx` 字节不回写（本 spike 只读字节喂入，未写盘）。
- 真机 WKWebView 的包体 / 内存 / 首帧需 `npm run tauri dev` 实测（标注「需真机确认」）。
