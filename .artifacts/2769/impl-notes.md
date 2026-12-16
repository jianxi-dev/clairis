# #2769 / viewer-document-foundations 4.1 — Office 类型在阅读空间与文件面可见

分支：`feat/office-type-visible`（worktree `/Users/mason/ToHighs/clairis-format-viewer`）
状态：工作树改动已就绪，未提交（按要求 commit NOTHING）。

## 范围收紧（回退越界改动）

按任务要求回退了 ⌥ 类型过滤键位（保持既有约定：核心 8 类才有 ⌥1–8，xmind/excalidraw/drawio 与新增 docx/xlsx/pptx 一律 chip-only）：

```
git checkout -- src/lib/shortcuts.ts src-tauri/src/resources/keybindings.default.json \
  src/lib/keybindings/appDispatch.ts src-tauri/src/surfaces.rs src-tauri/src/ai_agent.rs \
  e2e/reading-rail.spec.ts e2e/tauri/keybindings-surface.spec.ts \
  src/__tests__/lib/keybindingsAppDispatch.test.ts src/__tests__/lib/shortcuts.test.ts
```

回退后逐文件比对 `git diff HEAD -- <path>` 均为空（CLEAN）。

注：`src-tauri/src/ai_agent.rs` 回退后仍因本次图标数据面改动被重新修改（见下），属 4.1 直接后果，非键位改动。

## 文件改动

| 文件 | 改动 |
|---|---|
| `src/lib/fileType.ts` | `FileTypeKind` 增 `docx/xlsx/pptx`；`TYPE_COLORS` 增对应色；`EXT` 增三扩展名 |
| `src/lib/railView.ts` | `RAIL_KIND_ORDER` / `RAIL_KIND_LABELS` 增三类型（Word/Excel/PPT） |
| `src/ui/icons.ts` | `IconName` + `ICONS` 增 docx/xlsx/pptx 字形 |
| `src/editors/icons.ts` | `FileDocxOutlined/FileXlsxOutlined/FilePptxOutlined` 复用 `UI_ICONS.*.s`（两表不漂移） |
| `src-tauri/src/resources/icons.default.json` | 增 docx/xlsx/pptx 三项（与 `ui/icons.ts` 逐字一致） |
| `src-tauri/src/commands/file.rs` | `DOC_EXTENSIONS` 增 xlsx/pptx（docx 已在）；`BINARY_EXTENSIONS` 三者本已全在；新增 `office_extensions_are_supported_documents` 测试，`doc_extensions_are_not_binary` 跳过表同步 |
| `src/styles/tokens.css` | 增 `--type-docx/#2b579a`、`--type-xlsx/#217346`、`--type-pptx/#b7472a` |
| `docs/design/system/spec.md` | §2.3 文件类型 8→11；新增「Office 文件类型图形规范」条款；§6 类型色补 6 项（含既有 xmind/excalidraw/drawio + 新增三项） |
| `e2e/mocks/tauri-mock.js` | `DEFAULT_ICON_ITEMS` 同步增三图标（与 icons.default.json 一致） |
| `e2e/tauri/office-type-visible.spec.ts` | 新增：分类 chips 计数/筛选、图标字形与计算色、最近列表文件面可见 |
| `src/__tests__/lib/fileType.test.ts` | 增三扩展名归类与色值断言 |
| `src/__tests__/railView.test.ts` | chips 12→15，kind 顺序补三项 |
| `src-tauri/src/ai_agent.rs` | 数据面 icons 有效集合计数 158→161（3 处），因新增 3 图标 |

## 一致性要点

- Office 三类型 = 受支持文档（`DOC_EXTENSIONS`）且二进制（`BINARY_EXTENSIONS`），永不走 `read_to_string`。
- 打开对话框「文档」过滤 = `DOC_EXTENSIONS`（`file.rs:335`），最近扫描 / 检索 = `is_supported_document`（`DOC_EXTENSIONS`），均已覆盖三类型。
- 图标两表（`ui/icons.ts` ↔ `icons.default.json`）与 mock 三者逐字一致；`editors/icons.ts` 复用 `UI_ICONS` 不复制路径。

## 验证命令与原始结果

### `npx tsc --noEmit`
```
TSC_EXIT=0
```
（0 错误）

### `npx eslint src/`
```
ESLINT_EXIT=0
✖ 66 problems (0 errors, 66 warnings)
```
（0 error；66 warning 为既有 react-hooks 警告，与本次改动无关）

### `npm test`
```
VITEST_EXIT=0
 Test Files  275 passed (275)
      Tests  3498 passed (3498)
   Duration  35.08s
```

### `cargo test --manifest-path src-tauri/Cargo.toml --lib`
```
CARGO_EXIT=0
test result: ok. 794 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```
（首次跑 3 个 ai_agent 数据面计数断言 158→161 失败，已更新为 161 后全绿）

### `bash scripts/css-manifest-check.sh`
```
CSS_EXIT=0
=== CSS Manifest Check ===
  ✅ All decoration CSS classes have definitions
Summary: 145 declared in TS, 284 defined in CSS
```
（通过；ORPHANED 列表为既有噪音，非本次引入）

### `PW_DEV_PORT=1450 npx playwright test --config=playwright.tauri.config.ts e2e/tauri/office-type-visible.spec.ts --workers=1`
```
PW_EXIT=0
Running 3 tests using 1 worker
···
  3 passed (11.3s)
```

## 结论

docx/xlsx/pptx 现为一等类型：rail 分类 chips（15 = 全部 + 14 类）、最近列表、打开对话框「文档」过滤、检索均认得；图标与类型色经设计系统条款注册并有 e2e 断言兜底。⌥ 键位未扩展，保持 chip-only。
