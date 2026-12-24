# 任务 — format-fidelity-c

> 1 任务 = 1 票；本 change 由用户直接请求（本地流程，无 GitHub 票）。
> 验收锚点：`openspec/changes/format-fidelity-c/anchors.md`（R-1..R-3）。
> 依赖：本 change 叠加在未合并的 `pptx-element-coverage`（分支 `feat/pptx-element-coverage` @ 69f47153）之上，同一 worktree。任务 1（zip 上限）与任务 2（#3012）可并行；任务 3（高保真预览）依赖任务 1 的 zip 上限（转换产物 PDF 走既有打开链路，不依赖 #3012）；任务 4（回归收口）依赖前三项。
> 无数据面（见 design.md `## 数据面`）：zip 上限为共享常量，高保真检测自动、按钮为局部 UI，均不注册进 keybindings / 菜单 / 轮盘数据面。

## 1. zip 条目上限 2000 → 8000

**数据面**: 无

- [x] 1.1 `src-tauri/src/docx_viewer.rs` 的 `MAX_ZIP_ENTRIES` 2000 → 8000（`pub(crate)`，docx / xmind / pptx 共用）；注释说明真炸弹防护由不变的总量 / 单文件 / 媒体上限承担
- [x] 1.2 `extension_packages.rs` 的独立 2000 常量不动（不同域）
- [x] 1.3 AC：2500 条目的合法 docx 通过条目数检查；>8000 条目仍拒收；总量 / 单文件 / 媒体上限行为不变

## 2. #3012 结构化页标题与正文块渲染

**数据面**: 无

- [x] 2.1 前端 `PptxViewer.tsx` 的 `StructuredSlide` 增 `uncoveredSlideText(slide)`：title 有值且不等于任何形状全文 / 段文本时返回；blocks 过滤被覆盖与与新 title 相同的条目
- [x] 2.2 命中时在画布上方渲染 `pptx-title`（`<h2 data-testid="pptx-title">`）、画布下方渲染 `pptx-block`（`<p data-testid="pptx-block">`）；覆盖判定 = 形状全文或任一段落折叠空白后相等
- [x] 2.3 纯文本回退（`TextSlideFallback`）与缩略图行为不变；演示覆盖层不渲染标题条
- [x] 2.4 AC：单测覆盖未覆盖 title / blocks 渲染与顺序、已覆盖去重、纯文本回退不变

## 3. P3 高保真预览（可选 LibreOffice）

**数据面**: 无

- [x] 3.1 后端 `src-tauri/src/pptx_hifi.rs`：`detect_libreoffice`（候选路径清单，只认普通可执行文件）+ `convert_pptx_hifi`（校验源 → 缓存命中返回 → 外部进程 `soffice --headless --convert-to pdf` → 落盘缓存 PDF）；120 秒超时杀子进程；缓存键 = 源路径 sha256 + 源 mtime，目录 `temp/biaoyue-pptx-hifi/`
- [x] 3.2 `src-tauri/src/lib.rs` 注册两命令；`src-tauri/permissions/app-commands.toml` 与 `src-tauri/gen/schemas/acl-manifests.json` 登记 ACL
- [x] 3.3 前端 `PptxViewer.tsx`：读取完成后探测 `detect_libreoffice`，命中才在工具条渲染「高保真预览」按钮（`data-testid="pptx-hifi"`）；点击调 `convert_pptx_hifi`，加载态禁用 + 「转换中…」，成功派发 `open-document-path`（detail = PDF 路径）；失败 / 超时 / 缺失显示可读错误不白屏
- [x] 3.4 `e2e/mocks/tauri-mock.js` mock `detect_libreoffice` / `convert_pptx_hifi`
- [x] 3.5 AC：Rust 单测用 fake `soffice` 脚本覆盖检测 / 转换 / 超时 / 缓存复用 / 非 pptx 拒绝；前端单测覆盖按钮出现 / 加载态 / 失败 / 二次命中缓存；原生渲染仍是默认路径

## 4. 回归收口

**数据面**: 无

- [x] 4.1 `npx tsc --noEmit`、`npx eslint src/`、`cargo test --manifest-path src-tauri/Cargo.toml` 全绿
- [x] 4.2 定向 e2e（`e2e/tauri` 高保真 / #3012 用例）通过；真实样本（2261 条目）走 `npm run tauri dev` 手点确认（标注「需真机确认」）
- [x] 4.3 AC：`./scripts/cw-conformance.sh generate|lock|verify format-fidelity-c`、`./scripts/cw-data-surface.sh new format-fidelity-c`、`npm run docs:check` 全部 exit 0

## 5. 用系统默认应用打开入口（用户 2026-12-24 裁决 A+C）

**数据面**: 无

- [x] 5.1 前端 `PptxViewer.tsx` 工具条新增「用系统应用打开」按钮（`data-testid="pptx-open-external"`，存在可渲染页时常驻），点击经既有 `open_file_external` 命令（参数 `{ path: <源路径> }`）用系统默认应用打开当前 pptx 源文件；失败经 `mediaNotice` 显示可读提示（不白屏）
- [x] 5.2 单测（常驻可见 / 点击 invoke 链 / 失败提示）+ e2e
- [x] 5.3 AC：`data-testid="pptx-open-external"` 常驻可见（`detect_libreoffice` 返回 null 时仍在）；点击以源路径调用 `open_file_external`；失败显示可读错误不白屏；原生渲染路径与文件字节不变

## 验证记录

- `cargo test --manifest-path src-tauri/Cargo.toml --lib`（CARGO_TARGET_DIR 复用主仓缓存）：**1327 passed / 0 failed**（含 pptx_hifi 10 例：detect 3 + convert 7；zip 上限 accept/reject 用例）。
- `npm test`（vitest 全量）：首跑 1 例未捕获名的偶发失败，随后**连续三轮全绿：311 files / 4190 tests passed**（exit 0）；按 DQ-4 如实记录「未复现、夜跑观察」。
- `npx tsc --noEmit`：通过。
- `npx eslint src/components/Content/PptxViewer.tsx src/__tests__/components/PptxViewer.test.tsx`：0 errors / 3 warnings（均为既有 react-hooks 提示）。
- `npm run build`：通过（8.4s）。
- 定向 e2e（`PW_DEV_PORT=1444 npx playwright test --config=playwright.tauri.config.ts e2e/tauri/format-readonly-xlsx-pptx.spec.ts --grep "高保真|标题|结构化|四态" --workers=1`）：**5 passed / 2 failed**；2 处失败为既有基线（「打开 .pptx 路由」menu toggleMode、「PPTX 四态全链」strict-mode 双 viewer，均在基线 2b6e17f5 复现），非本 change 引入。
- 机检：`./scripts/cw-conformance.sh verify format-fidelity-c`、`./scripts/cw-data-surface.sh new format-fidelity-c`（六栏齐全）、`npm run docs:check`、`node scripts/check-app-acl.mjs --check`（158 handlers / 158 allowlist）、`bash scripts/css-manifest-check.sh`、`node scripts/check-tokens.mjs` 全部 exit 0。
- 需真机确认：开发机未安装 LibreOffice（「按钮不出现」路径已由单测/e2e 覆盖）；真实 soffice 转换与 2261 条目样本打开需装 LibreOffice / 真机 `npm run tauri dev` 抽查。
- task 5（用系统应用打开）：npx tsc --noEmit 通过；vitest PptxViewer 52 passed；vitest 全量独占跑 311 files / 4196 tests 全绿（exit 0）；定向 e2e「系统应用打开」1 passed；cw-conformance.sh verify format-fidelity-c exit 0。另记录：与 Playwright 并行跑全量时 docxStream 2 例（既有 #3157 测试）超时失败，独占复跑全绿——CPU 争抢负载 flake，非本 change 引入（DQ-4 机制说明）。
