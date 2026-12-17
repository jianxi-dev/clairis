# 2765 — 存储分层与清数据三作用域（viewer-document-foundations 票 2.2）

分支：`feat/storage-layering`（worktree `/Users/mason/ToHighs/clairis-format-viewer`）
契约：`openspec/changes/viewer-document-foundations/specs/document-service/spec.md` → `派生索引与用户状态分层`；`design.md` §D2。

## 分层边界（本票建立）

应用配置目录（`config_base` = `app_config_dir()`）下的布局：

| 层 | 路径 | 可重建 | 清数据作用域 |
| --- | --- | --- | --- |
| 派生索引 | `index/`（未来 `index.sqlite`，wave 2 落地） | 是 | `derivedIndex` |
| 用户状态 | `user-state/`（建议 / 证据卡，wave 2 落地） | 否 | `userState` |
| 数据源配置 | `user/sources.json` | 否 | `sourceConfig` |
| 用户设置（既有） | `user/settings.json` | 否 | 不在本票三作用域内 |
| 派生状态（既有） | `state/state.json` | 是（应用维护） | 不在本票三作用域内 |

**关键不变量**：清 `derivedIndex` 只删 `index/`，绝不触碰 `user-state/` 与 `user/sources.json`。三作用域互不牵连。

**wave 1 边界**：本票只落边界 + 入口；`index/` 与 `user-state/` 可能尚不存在（建议/证据卡由后续 change 落地）。清理对缺失路径是 **no-op-safe**（`removed = 0`，不报错、不误删）。派生索引的真实内容（SQLite / CJK FTS5）归 `data-sources-local-index`，本票不实现。

## 改动文件

| 文件 | 改动 |
| --- | --- |
| `src-tauri/src/config.rs` | 新增 `DERIVED_INDEX_DIR` / `USER_STATE_DIR` / `SOURCE_CONFIG_FILE` 常量 + `derived_index_dir` / `user_state_dir` / `source_config_path` 路径函数 + `ClearDataScope` 枚举 + `ClearDataResult` + `clear_data_at()` + `remove_path_if_exists()`；新增 5 个单测 |
| `src-tauri/src/commands/config_cmd.rs` | 新增 `clear_data` Tauri 命令 |
| `src-tauri/src/lib.rs` | 注册 `clear_data` 到 `generate_handler!` + `use` 导入 |
| `src-tauri/permissions/app-commands.toml` | `npm run acl:fix` 重新生成（110 → 111 条） |
| `src-tauri/gen/schemas/acl-manifests.json` | 同上（acl:fix 副作用） |
| `src/components/SettingsView.tsx` | 「数据与备份」区新增「清数据」三作用域入口（各自两步确认） |
| `e2e/mocks/tauri-mock.js` | 新增 `clear_data` mock（记录 `__biaoyue_clear_data_calls__`） |
| `e2e/tauri/storage-layering-clear-data.spec.ts` | 新增 3 个 e2e 用例 |

## 验证命令与原始结果

### `cargo test --manifest-path src-tauri/Cargo.toml --lib`

```
test result: ok. 810 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 5.04s
```

新增 5 个用例（`cargo test --lib clear_`）：

```
test config::tests::clear_data_rejects_unknown_scope ... ok
test config::tests::clear_data_on_missing_paths_is_noop_safe ... ok
test config::tests::clear_user_state_leaves_derived_index_and_source_config_intact ... ok
test config::tests::clear_source_config_leaves_derived_index_and_user_state_intact ... ok
test config::tests::clear_derived_index_leaves_user_state_and_source_config_intact ... ok
test result: ok. 5 passed; 0 failed; 0 ignored; 805 filtered out; finished in 0.00s
```

`clear_derived_index_leaves_user_state_and_source_config_intact` 断言：清 `derivedIndex` 后 `index/` 不存在，而 `user-state/suggestions.json`、`user-state/evidence.json`、`user/sources.json` 字节不变（`b"suggestion-bytes"` / `b"evidence-bytes"` / `b"source-config-bytes"`）。

### `npx tsc --noEmit`

```
（无输出，0 错误）
```

### `npx eslint src/`

```
✖ 66 problems (0 errors, 66 warnings)
```

66 条 warning 全部为既有（`src/ui/primitives/useLayerDismiss.ts` 等），`src/components/SettingsView.tsx` 单独跑 0 输出（无 error/warning）。

### `npm test`

```
 Test Files  275 passed (275)
      Tests  3496 passed (3496)
```

### `node scripts/check-tokens.mjs`

```
C 对比度：通过
```

### `bash scripts/css-manifest-check.sh`

```
Summary: 145 declared in TS, 284 defined in CSS
（退出码 0）
```

### `node scripts/check-app-acl.mjs --check`

```
✅ App ACL manifest check passed
  111 registered handlers, 89 frontend-invoked commands, 111 allowlist entries — all in sync.
```

### `PW_DEV_PORT=1451 npx playwright test --config=playwright.tauri.config.ts e2e/tauri/storage-layering-clear-data.spec.ts --workers=1`

```
Running 3 tests using 1 worker

  ✓  1 [tauri-mocked] › e2e/tauri/storage-layering-clear-data.spec.ts:35:1 › 三作用域分别列出，各自两步确认 (3.8s)
  ✓  2 [tauri-mocked] › e2e/tauri/storage-layering-clear-data.spec.ts:64:1 › 取消确认零动作 (1.2s)
  ✓  3 [tauri-mocked] › e2e/tauri/storage-layering-clear-data.spec.ts:77:1 › 数据源配置作用域独立确认 (1.1s)

  3 passed (7.9s)
```

## 未做（归后续 change）

- `index.sqlite` / CJK FTS5 实际索引（`data-sources-local-index`）。
- 建议 / 证据卡的实际存储与消费（后续 change）。
- `user/sources.json` 的实际写入方（数据源管理 change）。

## 备注

- 未 commit（按票面要求，改动留在 `feat/storage-layering` 工作区）。
- 未改 `openspec/specs/` 主规格。
- 未加依赖。
- 测试全部用 `tempfile::TempDir` / `std::env::temp_dir()`，未触碰真实用户数据。