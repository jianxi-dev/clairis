# 交付对账表 — #3428（drawio-editing/1.1）

| 功能点 | 规格出处 | 实现位置 | 状态 |
|---|---|---|---|
| 官方 editor 构建打包（v32.8.8，Apache-2.0，固定上游提交） | design.md D2 | `public/viewers/drawio/editor/`（PROVENANCE.md 记录来源/指纹/license） | ✅ 已交付 |
| 只读视图「编辑」入口（唯一 `data-testid="drawio-edit-entry"`） | reading spec「drawio 只读查看」场景「只读不可编辑不可保存」 | `src/components/Content/DrawioViewer.tsx` | ✅ 已交付 |
| 点「编辑」动态加载官方编辑器（独立 chunk，默认读路径不加载） | design.md D2 / D3 | `DrawioViewer.tsx` 动态 `import("./DrawioEditor")` + `import("./drawioSource")` | ✅ 已交付 |
| 编辑态 sandbox iframe 渲染可编辑画布 | design.md D3 | `src/components/Content/DrawioEditor.tsx`（`new EditorUi(new Editor())`） | ✅ 已交付 |
| 退出编辑回只读（无残留监听 / timer） | reading spec「进入编辑态」 | `DrawioEditor.tsx` `onExit` + 卸载清理 | ✅ 已交付 |
| 编辑态 CSP 零违规、零远程请求 | design.md D3 / reading spec「零远程请求」 | `DrawioEditor.tsx` per-response CSP（`connect-src 'none'`） | ✅ 已交付（e2e 断言） |
| 屏蔽上游 save/saveAs/new/open/export/print（禁用而非 flush） | design.md D4 | `DrawioEditor.tsx` `disableUpstreamMenus` | ✅ 已交付（禁用） |
| Rust `read_drawio_source`（原始 mxfile XML + base_sha256） | design.md D5 | `src-tauri/src/drawio_viewer.rs` + `lib.rs` invoke_handler | ✅ 已交付 |
| `.vsdx` 离线导入 spike（成功或失败都算完成） | design.md D7 / proposal | `.artifacts/drawio-editing/vsdx-spike.md`（结论：成功，零远程） | ✅ 已交付 |
| reading spec delta（六条 MODIFIED + 三条 ADDED） | proposal「Modified Capabilities」 | `openspec/changes/drawio-editing/specs/reading/spec.md` | ✅ 已交付 |
| file-management spec delta（C-4 MODIFIED + Visio ADDED） | proposal「Modified Capabilities」 | `openspec/changes/drawio-editing/specs/file-management/spec.md` | ✅ 已交付 |
| e2e/tauri/drawio-editing.spec.ts | 票面 Acceptance criteria | `e2e/tauri/drawio-editing.spec.ts`（2 用例） | ✅ 已交付 |
| state-coverage.json（≥4 态） | 票面 Expected Outcome | `.artifacts/3428/state-coverage.json`（4 态 passed） | ✅ 已交付 |

## 范围红线遵守

- 不做保存路径（1.3）：编辑态改动暂存内存，退出丢弃；屏蔽上游保存菜单为「禁用」而非 flush。
- 不做 200ms 防抖回传（1.2）。
- 不做安全上限（1.4）。
- 未改 `public/viewers/drawio/viewer.min.js` 与既有只读默认行为。
- 未改 `openspec/changes/drawio-editing/` delta 内容（仅修复 validate 漏场景 + 压长度）。

## 验证

- `npx tsc --noEmit`：绿
- `npx eslint src/`：0 errors（124 warnings 为仓库既有）
- `npm test`：4435 passed / 1-2 flaky（App ⌘P 打印、callout-insert 超时；单跑全绿，非回归）
- `cargo test drawio`：25 passed
- `cargo check`：绿
- `npx vite build`：绿
- `openspec validate drawio-editing --strict`：绿（exit 0）
- e2e `drawio-editing.spec.ts`：2 passed
