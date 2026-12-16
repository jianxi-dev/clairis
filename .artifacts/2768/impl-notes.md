# Issue #2768 — docx vbaProject.bin 宏检测

Change: `viewer-document-foundations` task 3.2。
Worktree: `/Users/mason/ToHighs/clairis-format-viewer`（分支 `feat/docx-macro`）。
Contract: `openspec/changes/viewer-document-foundations/specs/reading/spec.md`（`docx 宏检测` 需求）。

## 目标

`src-tauri/src/docx_viewer.rs` 检测 `word/vbaProject.bin`（宏工程），与 `xlsx_viewer.rs` /
`pptx_viewer.rs` 的 `VBA_PROJECT_ENTRY` 模式一致：打开含宏 `.docx`(m) 时以可读错误拒绝，
绝不静默当纯文本读取（零执行铁律）。

## 改动文件

1. `src-tauri/src/docx_viewer.rs`
   - 新增常量 `VBA_PROJECT_ENTRY = "word/vbaProject.bin"`（紧邻 `DOCUMENT_ENTRY`）。
   - `detect_docx`：把原来的 `any(...)` 单条件扫描改为单遍循环，同时收集 `has_document`
     与 `has_vba`；`has_vba` 为真 → `Validation` 错误「含宏的 Word 文档已拒绝（不支持宏执行）」。
     保留 ZIP magic / `word/document.xml` 检查与三条 `MAX_ZIP_*` 配额不变。
   - `extract_docx_document_xml`：在条目数配额检查后、按名读取 `document.xml` 前，
     单遍扫描条目名，命中 `VBA_PROJECT_ENTRY` → 同错误拒绝。
   - 更新两处 doc 注释，补「含宏工程 → 拒绝（零执行）」。
   - 新增 2 个 Rust 测试：`detect_rejects_macro_docx`、`extract_rejects_macro_docx`
     （复用既有 `build_zip` in-memory fixture helper）。
2. `e2e/mocks/tauri-mock.js`
   - `read_docx_document` mock 新增 `__biaoyue_docx_macro__` 路径钩子：命中即
     `Promise.reject("含宏的 Word 文档已拒绝（不支持宏执行）")`，与既有
     `__biaoyue_docx_fail__` 同构。
3. `e2e/tauri/docx-macro.spec.ts`（新增）
   - 断言含宏路径显示可读错误态、不渲染受控正文节点（`docx-viewer-content` 计数 0）、
     CM6 容器隐藏且未装载内容。

未改动：其他 viewer 行为、前端组件（错误态已由 `DocxViewer.tsx` 既有 `error` 分支承载）、
`openspec/specs/` 主规格、既有 zip 配额 / magic 检查。

## 验证命令与原始结果

### 1. Rust 单测

```
$ cargo test --manifest-path src-tauri/Cargo.toml --lib docx
running 22 tests
test docx_viewer::tests::detect_rejects_macro_docx ... ok
test docx_viewer::tests::extract_rejects_macro_docx ... ok
test docx_viewer::tests::detect_accepts_valid_docx ... ok
test docx_viewer::tests::detect_rejects_non_zip ... ok
test docx_viewer::tests::detect_rejects_zip_without_document_xml ... ok
test docx_viewer::tests::extract_reads_document_xml ... ok
test docx_viewer::tests::extract_rejects_missing_document_xml ... ok
test docx_viewer::tests::extract_rejects_non_zip ... ok
test docx_viewer::tests::traversal_entry_name_is_rejected ... ok
test docx_viewer::tests::entry_count_over_limit_is_rejected ... ok
test docx_viewer::tests::declared_size_over_limit_is_rejected ... ok
test docx_viewer::tests::read_docx_blocks_combines_extract_and_parse ... ok
test docx_viewer::tests::parse_empty_document_returns_empty ... ok
test docx_viewer::tests::parse_paragraph_with_runs ... ok
test docx_viewer::tests::parse_heading_levels ... ok
test docx_viewer::tests::parse_table_rows_cells ... ok
test docx_viewer::tests::parse_list_ordered_flag ... ok
test docx_viewer::tests::parse_italic_and_preserve_space ... ok
test docx_viewer::tests::parse_malformed_skips_bad_nodes_without_panic ... ok
test docx_viewer::tests::parse_truncated_xml_does_not_panic ... ok
test docx_viewer::tests::parse_unknown_elements_skipped_text_kept ... ok
test docx_viewer::tests::doc_block_serializes_to_camel_case_tagged_shape ... ok

test result: ok. 22 passed; 0 failed; 0 ignored; 0 measured; 774 filtered out; finished in 0.09s
```

### 2. 类型检查

```
$ npx tsc --noEmit
（无输出，0 错误）
```

### 3. ESLint

```
$ npx eslint src/
✖ 66 problems (0 errors, 66 warnings)
```

0 errors；66 warnings 均为既有（`react-hooks/refs` 等，非本次改动文件）。

### 4. Vitest

```
$ npm test
 Test Files  275 passed (275)
      Tests  3496 passed (3496)
   Duration  36.27s
```

### 5. Playwright（Tauri mock 配置）

```
$ PW_DEV_PORT=1450 npx playwright test --config=playwright.tauri.config.ts \
    e2e/tauri/docx-macro.spec.ts --workers=1
Running 1 test using 1 worker
  1 passed (4.5s)
```

## 截图

`.artifacts/2768/docx-macro-error.png` — 含宏 `.docx` 打开后，viewer 显示红色可读错误
「含宏的 Word 文档已拒绝（不支持宏执行）」，正文区不渲染任何受控节点。

## 假设与说明

- 宏检测口径与 xlsx/pptx 完全一致：仅按条目名 `word/vbaProject.bin` 精确匹配，不解析内容。
- 错误文案沿用既有风格（「含宏的 … 已拒绝（不支持宏执行）」），与 xlsx/pptx 同构。
- 未新增依赖；未改前端（错误态复用 `DocxViewer.tsx` 既有 `error` 分支）。
- 未 commit（按票面要求，改动留在 `feat/docx-macro`）。
- `rustfmt --edition 2021 --check src-tauri/src/docx_viewer.rs` → 0 diff（格式合规）。