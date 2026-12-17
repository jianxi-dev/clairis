# 2771 / task 5.2 实施记录 — 第三方渲染依赖审计

worktree：`/Users/mason/ToHighs/clairis-format-viewer`（分支 `feat/dep-audit`）
日期：2026-12-17
交付物：`docs/delivery/format-viewers-dependency-audit.md` + 本文件

## 枚举过程

1. **读契约**：`openspec/changes/viewer-document-foundations/specs/reading/spec.md`（只读 view 内容安全边界，三条 Requirement：样式隔离 / 内容安全 / 宏检测）；plan revision §16.3 定位本票为 5.2。
2. **读代码确认六 view 的真实接线**：`src/components/Content/{Docx,Xlsx,Pptx,Xmind,Excalidraw,Drawio}Viewer.tsx` 全部仅 `invoke` Tauri 命令 + React 状态；`ContentArea.tsx:1484-1494` 为唯一挂载点（`fileKind` 条件渲染）。
3. **读 Rust 侧确认解析栈**：`src-tauri/src/{docx,xlsx,pptx,xmind,excalidraw,drawio}_viewer.rs`；`lib.rs:635-640` 注册六个 `read_*_document` 命令。
4. **依赖面**：`package.json`（dependencies 全表）+ `package-lock.json`（lockfileVersion 3）；`src-tauri/Cargo.toml` + `Cargo.lock`。
5. **license 取证**：npm 取 `node_modules/<pkg>/package.json` 的 `license` 字段；crate 取 `~/.cargo/registry/src/*/<crate>-<ver>/Cargo.toml` 的 `license`（本地已解压源码）。crates.io API 直连被 403 拦截，改用本地注册表源码，口径一致。
6. **sha256 取证**：npm 取 `packages["node_modules/<name>"].integrity`；Rust 取 `Cargo.lock` 的 `checksum`。未自行重算。

## 关键判定结果

- 六 view **无第三方渲染库**：docx/xlsx/pptx/xmind 走 `zip` + `quick-xml` 自写解析 → React 受控节点；excalidraw/drawio 为内联 `<svg>`。
- **离线达标**：渲染路径无网络请求、无远程字体 / 图片 / 样式；字体为系统栈 `--type-font-sans`（`src/styles/editor.css:137`）。
- **零执行达标**：三个 OOXML 查看器均检测并拒绝 `vbaProject.bin`。
- 明确排除项：`zustand` / `marked` / `dompurify` / `katex` / `lucide-react` / `@codemirror/*` / `@lezer/highlight` / `@embedpdf/*` / `artplayer` / `pele` 均服务于编辑器、Markdown 预览或媒体，不计入六 view 渲染依赖；`reqwest` 仅 `ai_agent.rs` 使用。

## 复现的验证

- `npx tsc --noEmit` → exit 0（未改代码，仅新增两份文档）。
- `npm test` → 276 文件 / 3498 测试全通过。
- 未提交任何 git commit；改动仅两处：`docs/delivery/format-viewers-dependency-audit.md`、`.artifacts/2771/impl-notes.md`。

## 引用来源

- 仓库内：`package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、六个 viewer 组件、六个 `*_viewer.rs`、`src/styles/editor.css`、`src-tauri/assets/`（无字体文件）。
- 本地 cargo 注册表：`~/.cargo/registry/src/*/{zip,quick-xml,serde,serde_json,tauri,tauri-plugin-dialog,tempfile,tokio}-<ver>/Cargo.toml`。
- 项目口径：`docs/research/technical/genoffice-format-engine-reference-analysis.md` §九（GenOffice 许可指导：Apache-2.0 核心、`ee/` 单独授权、商标未授予、NOTICE / 字体审计）。
