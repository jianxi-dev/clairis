# sample-fidelity.docx — DOCX citation spike 结论（#2791 / format-fidelity-a 2.2）

**结论：通过（A-3.1 三类形态未命中块数 = 0）**。docx-preview 生成的 DOM 与 Rust `blockKey` 可按「标题路径 + 段落序号」稳定对齐，2.3 可按「打锚点」路径实施。

## 对齐机制（实测）

- 数据侧：`read_docx_structure`（与 Tauri 命令 `read_docx_structure_document` 同一函数）导出 14 个顶层块，camelCase JSON。
- DOM 侧：`docx-preview@0.4.1` `renderAsync`（jsdom，`inWrapper:false, experimental:true, useBase64URL:true`）渲染真实夹具字节；`<section class="docx">` 内 `<article>` 的直子节点 = **14**，与 Rust 顶层块**一一对应**。
- 对位：按 `<article>` 直子顺序枚举，与 Rust `blockIndex` 对位；标题路径由 DOM 标题文本序列重建，与 Rust `headingPath` 逐块一致（14/14）。
- 锚点：`data-biaoyue-anchor="<blockKey>"` 写在每个顶层节点上；写入 14、去重 blockKey 14、命中 14。

## 三类形态命中

| 形态 | DOM 特征 | 命中 |
|---|---|---|
| 表格 | `<table class="docx_tablegrid">`（顶层节点本身即 table） | 1/1 |
| 列表 | `<p class="docx-num-{numId}-{ilvl}">`（**非** ol/ul；编号字形由 CSS 呈现） | 4/4 |
| 合并单元格 | `<td colspan="3">` / `<td rowspan="2">`（含 continue 行 `display:none` 占位单元格） | 1/1 |

合并单元格内部 span 不影响表格块级定位：锚点打在 `<table>` 顶层节点，与内部 colspan/rowspan 无关。

## 边界与限制（如实记录）

- 列表在 DOM 中是 `p.docx-num-*` 而非 `ol/ul`；引用 chip 若需列表项级定位，须按 `numId-ilvl` 语义另作映射（本 spike 只验块级）。
- 对齐依赖「docx-preview 顶层节点顺序 == OOXML body 顶层顺序」。夹具已验证；若文档含 `w:sectPr` 分页 / 分节导致 docx-preview 插入额外顶层节点，需重新验证。
- 探针在 jsdom 下渲染（无布局），未覆盖分页 / 页眉页脚重复渲染路径；页眉页脚在 `<header>` / `<footer>`，不在 `<article>` 直子内，不参与块级对齐。

## 复跑

```bash
# 重新导出 Rust 结构 JSON（写到 .artifacts/2791/docx-structure.json；已提交的快照位于
# e2e/fixtures/viewers/sample-fidelity.docx.structure.json，探针读的是这份已跟踪快照）
cargo test --manifest-path src-tauri/Cargo.toml spike_export_structure_json -- --nocapture
npx vitest run src/__tests__/docxCitationSpike.test.ts
```

原始输出：`.artifacts/2791/`（`docx-structure.json` / `dom-align-result.txt` / `heading-path-check.txt` / `spike-run-red.txt` / `spike-run-green.txt`）。
