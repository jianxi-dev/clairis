# 票 2764 — 临时 DocumentHandle 只读边界 + 路径安全

change: `viewer-document-foundations` task 2.1
worktree: `/Users/mason/ToHighs/clairis-format-viewer`（branch `feat/document-handle`）
parent: #2760

## 交付内容

### 新增
- `src-tauri/src/document_service.rs` — 临时文档句柄服务：
  - `DocumentHandle { id, canonicalPath, identity, revision, readonly }`（camelCase 序列化）。
  - 模块级注册表（`OnceLock<Mutex<Registry>>`，镜像 `editorRef.ts` 的实例 Map 思路，不进 store）。
  - `issue_handle(path, root)`：realpath 归一 → 拒绝父目录穿越 → 拒绝越界（`root` 为 `Some` 时）→ 读身份 + sha256 revision → 登记。
  - `read_via_handle(handle_id, requested_path)`：校验句柄存在 → 目标路径必须等于句柄 canonical 路径 → 复核文件身份（dev/ino + mtime + size，反 TOCTOU）→ 返回字节 + revision。
  - `read_text_via_handle`：UTF-8 文本读取，二进制返回可读错误。
  - Tauri 命令：`document_open_handle(path)`、`document_read_handle(handleId, path)`。
  - 9 个破坏性单测。
- `e2e/tauri/document-handle.spec.ts` — 3 个 e2e：打开流程签发句柄 / 句柄只读且 revision 64 位十六进制 / 越权路径被拒。

### 修改（additive，未删既有命令）
- `src-tauri/Cargo.toml` — 新增直接依赖 `sha2 = "0.10"`（锁文件内已是 tauri-utils 传递依赖 0.10.9，不引入新版本）。
- `src-tauri/src/lib.rs` — `mod document_service;` + 注册 `document_open_handle` / `document_read_handle`。
- `src/types/index.ts` — 新增 `DocumentHandle` 接口 + `Tab.documentHandle?` 字段。
- `src/stores/index.ts` — 新增 `setTabDocumentHandle` action。
- `src/App.tsx` — 新增 `issueDocumentHandle` 回调，接入三条打开路径（`handleOpenFile` 对话框 / `handleOpenPath` 门户·最近·拖拽 / `openDroppedPaths` 多文件拖拽）。失败只记日志，不阻断打开。
- `e2e/mocks/tauri-mock.js` — 新增 `document_open_handle` / `document_read_handle` mock（后者与真实实现同契约：越权路径拒绝）。

### 未做（按票面 MUST NOT）
- 未迁移六个 viewer 到句柄（它们仍走 `read_*_document(path)`）。
- 未实现完整数据源管理（归 `data-sources-local-index`）。
- 未改 `openspec/specs/` 主规格；未 commit/push。

## 路径安全实现要点

- **realpath 归一**：`fs::canonicalize` 解析符号链接、`.`、`..`。
- **父目录穿越**：归一前检查 `Component::ParentDir`，命中即拒。
- **符号链接逃逸 / 越界**：`root` 为 `Some` 时，归一后路径必须 `starts_with(root)`；symlink 指向根外 → 归一后越界 → 拒。
- **TOCTOU**：签发时记录 `Identity { dev, ino, mtime_secs, mtime_nanos, size }`；读取时重新 stat 并逐字段比对，任一变化即拒。

## 验证命令与原始输出

### 1. Rust 单测（document_service）
```
$ cargo test --manifest-path src-tauri/Cargo.toml --lib document_service
running 9 tests
test document_service::tests::unknown_handle_is_rejected ... ok
test document_service::tests::parent_traversal_is_rejected ... ok
test document_service::tests::symlink_escape_is_rejected ... ok
test document_service::tests::handle_revision_matches_content_sha256 ... ok
test document_service::tests::reading_a_different_path_than_the_handle_is_rejected ... ok
test document_service::tests::read_via_handle_returns_content ... ok
test document_service::tests::out_of_root_read_is_rejected ... ok
test document_service::tests::non_utf8_content_rejected_as_text ... ok
test document_service::tests::toctou_identity_change_is_rejected ... ok

test result: ok. 9 passed; 0 failed; 0 ignored; 0 measured; 796 filtered out; finished in 0.01s
```

### 2. Rust 全量 lib 测试（无回归）
```
$ cargo test --manifest-path src-tauri/Cargo.toml --lib
test result: ok. 805 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 5.11s
```

### 3. 类型检查
```
$ npx tsc --noEmit
（无输出 = 0 错误）
```

### 4. ESLint
```
$ npx eslint src/
✖ 66 problems (0 errors, 66 warnings)
```
（66 warnings 全为既有；改动文件 `App.tsx` / `stores/index.ts` / `types/index.ts` 0 error，4 个既有 warning 在 line 277/472，非本次改动。）

### 5. 前端单测
```
$ npm test
 Test Files  275 passed (275)
      Tests  3496 passed (3496)
```

### 6. E2E（tauri mock）
```
$ PW_DEV_PORT=1450 npx playwright test --config=playwright.tauri.config.ts e2e/tauri/document-handle.spec.ts --workers=1
Running 3 tests using 1 worker
  ✓  1 [tauri-mocked] › e2e/tauri/document-handle.spec.ts:33:3 › 经门户最近卡打开文件仍正常，且宿主签发只读句柄 (1.8s)
  ✓  2 [tauri-mocked] › e2e/tauri/document-handle.spec.ts:70:3 › 句柄只读：readonly 为 true 且 revision 为 64 位十六进制 (1.1s)
  ✓  3 [tauri-mocked] › e2e/tauri/document-handle.spec.ts:100:3 › 经句柄读取只对句柄所属文档生效（越权路径被拒） (1.0s)
  3 passed (4.6s)
```

## 假设与说明

- 生产路径 `issue_handle(path, None)` 不传固定根：用户经界面打开的文件来自系统对话框 / 拖拽，无固定根；越界检查在测试中以 `Some(root)` 覆盖。符号链接逃逸在无根时仍被拒（归一后必须仍是普通文件，且 `read_via_handle` 要求目标 == 句柄 canonical 路径）。
- `identity` 在 Unix 用 `dev:ino`，非 Unix 用 `size:mtime`（跨平台稳定串）。
- 句柄注册表为进程内内存（模块级 `Mutex`），进程重启即失效——符合「临时句柄」语义。
- e2e 的 `document_read_handle` mock 与真实实现同契约（越权拒绝），使 e2e 能断言越权行为；真实 sha256 由 Rust 单测覆盖（mock 用路径哈希占位）。