# 票 2766 — SourceRef 结构契约 实现记录

Change: `viewer-document-foundations` task 2.3
Branch: `feat/sourceref`
Contract: `openspec/changes/viewer-document-foundations/specs/document-service/spec.md`（`SourceRef 统一结构契约`）+ `design.md` §D7

## 改动文件

| 文件 | 改动 |
|---|---|
| `src-tauri/src/document_service.rs` | 新增 `SourceLocator` + `SourceRef` 两个 `#[derive(Serialize, Deserialize)] #[serde(rename_all = "camelCase")]` 结构；`use serde::{Deserialize, Serialize}`；新增 2 个单测 |
| `src/types/index.ts` | 新增 `SourceLocator` + `SourceRef` 接口（字段名与 Rust camelCase 逐一对齐） |
| `src/__tests__/sourceRef.test.ts` | 新增（vitest）：类型级键集断言 + 运行时键集/空 locator 断言 |

未新增 Tauri 命令（纯数据契约，wave 2 才接入索引）。

## 契约字段

顶层：`sourceId / docKey / kind / title / locator / quote / revision / capturedAt`
locator 子字段（全部可选）：`sheet / range / headingPath / slide / shapeId / unitId`

- `docKey` = 持久身份（source + 归一化相对路径）
- `revision` = 内容 sha256，单独记录用于 stale 检测
- `locator` 无字段时序列化为空对象（`skip_serializing_if = "Option::is_none"` 使空 locator 输出 `{}`），形状稳定

## 验证命令与原始结果

### Rust

```
$ cargo test --manifest-path src-tauri/Cargo.toml --lib source_ref
running 2 tests
test document_service::tests::source_ref_empty_locator_serializes_as_object ... ok
test document_service::tests::source_ref_serializes_exact_camel_case_key_set ... ok
test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 810 filtered out; finished in 0.00s

$ cargo test --manifest-path src-tauri/Cargo.toml --lib
test result: ok. 812 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 5.08s
```

### TypeScript

```
$ npx tsc --noEmit
（无输出，0 错误）

$ npx eslint src/
✖ 66 problems (0 errors, 66 warnings)
（全部为既有 warning，位于 src/ui/primitives/useLayerDismiss.ts 等未改动文件；本次改动文件 0 问题）

$ npx vitest run src/__tests__/sourceRef.test.ts
 Test Files  1 passed (1)
      Tests  2 passed (2)

$ npm test
 Test Files  276 passed (276)
      Tests  3498 passed (3498)
```

### ACL

```
$ node scripts/check-app-acl.mjs --check
✅ App ACL manifest check passed
  111 registered handlers, 89 frontend-invoked commands, 111 allowlist entries — all in sync.
```

## 说明

- 未接入索引/存储（wave 2 范围）。
- 未改 `openspec/specs/` 主规格；未 commit。
- 环境注意：本机 node 经 nvm 管理，shell 默认 PATH 无 node，需 `export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use 24.22.1`。