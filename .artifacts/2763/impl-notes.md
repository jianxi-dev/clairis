# #2763 标题栏左右栏切换图标 — 实现说明

Change: `viewer-document-foundations` task 1.2（Parent #2760）
分支: `feat/pane-toggles`（worktree `/Users/mason/ToHighs/clairis-format-viewer`）
状态: 未提交（按要求保留在工作区）

## 交付物

两个全局面板切换图标：

- **左边栏 `panelLeft`**：落在 macOS 红绿灯右侧的窗口控件避让区（`window-controls-reserve`，宽 78px）内，点击或 `⌘\` 切换阅读空间栏显示/隐藏（#2762 两态），展开态高亮（`--app-accent`）、收起态常规色。所有场景可见（不再随 `railPinned` 消失）。
- **右边栏 `panelRight`**：全局唯一，固定在窗格最右侧（`.pane-toggles` 绝对定位贴右上），多 pane 不复制到每个 pane header；点击或 `⌘⇧A` 切换右侧 AI 入口（现有 `toggleForm` 行为），激活态高亮。

## 改动文件

| 文件 | 改动 |
|---|---|
| `src/ui/icons.ts` | `IconName` union + `ICONS` 增 `panelLeft` / `panelRight`（24×24、`currentColor`、描边 1.7；整框 + 侧栏板，左右镜像） |
| `src/editors/icons.ts` | `ICON_REGISTRY` 增 `panelLeft` / `panelRight`，复用 `UI_ICONS.*.s`（两表不漂移） |
| `src-tauri/src/resources/icons.default.json` | 追加 `panelLeft` / `panelRight` 两项（与 TS `ICONS` 逐键一致，Rust 单测对账） |
| `e2e/mocks/tauri-mock.js` | `DEFAULT_ICON_ITEMS` 追加两项（mock 与 JSON 默认源对账） |
| `src-tauri/src/ai_agent.rs` | icons 计数断言 `161 → 163`（3 处：`read_data_surface_icons_*`、`read_data_surface_returns_three_sections_for_all_four`、`patch_data_surface_reset_*`） |
| `src/components/Content/PaneTreeView.tsx` | `PaneHeader` 避让区内联 `panelLeft` 按钮（移除 `!railPinned` 条件）；新增 `PaneToggleRight` 组件 + `.pane-toggles` 容器渲染全局唯一 `panelRight` |
| `src/lib/shortcuts.ts` | `global-ai-bubble` label `AI 小窗·停靠 → 切换右侧 Agent 边栏`（与 ⌘⇧A 语义一致） |
| `src-tauri/src/resources/keybindings.default.json` | 同上 label 同步 |
| `src/styles/editor.css` | 新增 `.pane-toggles`（绝对定位右上、恒显）与 `.pane-toggle` 规则；不随 `.pane-actions` 的 hover 显隐门控 |
| `playwright.tauri.config.ts` | `testMatch` 增 `**/pane-toggles.spec.ts` |
| `e2e/pane-toggles.spec.ts` | 新建：3 用例（左图标切 rail / 右图标唯一且切 AI / 左图标不压红绿灯与页签） |

未改动：`openspec/specs/` 主规格（按约束）；右 Agent 边栏会话模型（后续 change）。

## 精确命令与原始结果

### `npx tsc --noEmit`
```
TSC=0
```

### `npx eslint src/`
```
✖ 66 problems (0 errors, 66 warnings)
ESLINT=0
```
（66 条均为既有 warning，无 error；本次未新增 error。）

### `npm test`
```
 Test Files  275 passed (275)
      Tests  3496 passed (3496)
   Duration  31.77s
```

### `node scripts/check-tokens.mjs`
```
A 裸色值：通过（无新增，基线只减不增）
B 双向对账：通过（键集相等 / 主题块键存在 / var() 有定义）
C 对比度：通过（:root / .dark / .warm 全 PASS）
TOKENS=0
```

### `bash scripts/css-manifest-check.sh`
```
✅ All decoration CSS classes have definitions
Summary: 145 declared in TS, 284 defined in CSS
CSS=0
```

### `cargo test --manifest-path src-tauri/Cargo.toml --lib`
```
test result: ok. 794 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

### `PW_DEV_PORT=1455 npx playwright test --config=playwright.tauri.config.ts pane-toggles --workers=1`
```
Running 3 tests using 1 worker
···
  3 passed (6.8s)
```

### 回归：`PW_DEV_PORT=1455 npx playwright test --config=playwright.tauri.config.ts rail-two-state --workers=1`
```
Running 4 tests using 1 worker
····
  4 passed (8.2s)
```

## 截图（`.artifacts/2763/`）

- `01-left-icon-rail-hidden.png` — 左图标在避让区内可见，左栏隐藏（常规色）
- `02-left-icon-toggles-rail-on.png` — 点击后左栏显示 280px，左图标高亮
- `03-right-icon-single-pane.png` — 单 pane 右图标在窗格最右
- `04-right-icon-multi-pane.png` — 多 pane 右图标仍唯一，AI 入口已开（激活态）

## 备注

- 右图标当前接线到既有 `toggleForm`（打开 AI 小窗 / 停靠切换）；完整右侧 Agent 边栏会话模型属后续 change `agent-citations-suggestions`，本票仅落 shell 图标。
- `panelLeft` 不再依赖 `railPinned` 决定渲染：避让区恒在，图标恒显，仅 `aria-pressed` / 高亮随态切换。
