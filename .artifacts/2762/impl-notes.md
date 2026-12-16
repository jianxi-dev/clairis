# #2762 / change viewer-document-foundations / task 1.1 实施记录

阅读空间左栏收敛为「显示 / 隐藏」两态。工作树 `/Users/mason/ToHighs/clairis-format-viewer`，分支 `feat/rail-two-state`（未提交，改动留在工作树）。

## 文件改动

### 核心逻辑与渲染

- `src/lib/railView.ts`
  - 删 `RAIL_EDGE_PX`、`HOVER_OPEN_MS`、`HOVER_CLOSE_MS`。
  - `RAIL_WIDTH_PX` 240 → 280。
  - `RailState` `"collapsed" | "hover" | "pinned"` → `"collapsed" | "pinned"`（复用名，语义=隐藏/显示）。
  - `RailEvent` 删 `hover-enter` / `hover-leave`；`nextRailState` 只留 `toggle-pin` / `collapse` / `toggle-key`。
  - 新增 `normalizeRailState(value)`：`pinned` 原样，其余（含旧 `hover`）归一 `collapsed`。
  - 模块头注释「三态状态机」→「两态状态机」。
- `src/lib/aiViewSpec.ts`：`DEFAULT_VIEW_SPEC.railPinnedWidth` 240 → 280；`RAIL_PINNED_WIDTH_MIN` 200 → 240（范围 240–360）；注释同步。
- `src/stores/index.ts`：`railState` 注释改两态；`setRailState` 经 `normalizeRailState` 归一（兼容旧字符串直写），`railPinned` 恒为镜像。`railState` 本身是瞬态不持久化；读时归一口径见 `normalizeRailState` 与单测。
- `src/components/Rail/ReadingRail.tsx`
  - 删 `rail-edge` 按钮、`onEnter`/`onLeave` hover 处理器、`openTimer`/`closeTimer`、hover 浮层渲染、`resizingRef` 死代码。
  - 渲染收敛为：`effectiveState === "pinned"` → flex 常驻面板（含 resize handle + header）；否则 `return null`（隐藏态不占宽度）。
  - 档位覆盖：`simple` → 显示态；`hardcore` → 隐藏，临时显现期（Cmd+Shift+U）按显示态渲染。
  - 组件头 JSDoc 与注释由「三态」改为「两态」。
- `src/App.tsx`
  - `filter-type` 工作区分支 `setRailState("hover")` → `"pinned"`。
  - `toggle-reading-rail` 与 `toggle-rail-pin` 均为显示 ↔ 隐藏两态切换；删除 `toggle-rail-pin-hidden` 处理器与 `revealIfHidden`（无悬挂 handler）。
- `src/components/GridView.tsx`：`locateInRail` 的 `setRailState("hover")` → `"pinned"`。
- `src/styles/editor.css`：删 `.rail-edge` / `.rail-edge-icon` 规则。
- `src/components/SettingsView.tsx`：仅更新遗留「固定隐藏左边栏」开关说明文案（去掉已不存在的 hover 滑入/箭头描述）。

### 键位数据面（废弃项迁移）

- `src/lib/shortcuts.ts`
  - 删除 `global-rail-pin-hidden`（⌘⇧X 固定隐藏）；global 家族 13 → 12 条。
  - `global-rail-pin`（⌘⌥\）标签改「阅读空间显示 / 隐藏」并加 decision「两态收敛（viewer-document-foundations D4）：与 ⌘\\ 同义」。
  - `⌘\`（`global-reading-rail`）保持显示/隐藏切换，未动。
- `src/lib/keybindings/appDispatch.ts`：删除 `"global-rail-pin-hidden": "toggle-rail-pin-hidden"` 映射。
- `src-tauri/src/resources/keybindings.default.json`：与上者逐条对齐（移除 `global-rail-pin-hidden`，更新 `global-rail-pin` label / decision；默认键位 66 → 65 条）。
- `src-tauri/src/resources/commands.default.json`：移除 `toggle-rail-pin-hidden` 命令登记。
- `src-tauri/src/surfaces.rs`：内嵌默认键位数断言 66 → 65（与移除 `global-rail-pin-hidden` 同步）。

### 测试迁移（不删覆盖，改写为两态）

- `src/__tests__/railView.test.ts`：常量断言改 280；状态机改两态；新增 `normalizeRailState` 用例（含旧 `hover` 归一）。
- `src/__tests__/aiViewSpec.test.ts`：宽夹取 100 → 240。
- `src/__tests__/lib/shortcuts.test.ts`：global 计数 13 → 12；`CONTESTED_IDS` 换为 `global-rail-pin`；`implemented` 断言改布尔。
- `src/__tests__/lib/keybindingsSurface.test.ts`：`implemented` 与 SHORTCUTS 对齐。
- `src/__tests__/lib/keybindingsAppDispatch.test.ts`：默认面 66 → 65 条断言。
- `e2e/tauri/keybindings-surface.spec.ts`：总览行数按 `DEFAULTS.length` 断言（不再硬编码 66）。
- `playwright.tauri.config.ts`：`testDir` 扩至 `./e2e` + `testMatch: ["**/tauri/**/*.spec.ts", "**/rail-two-state.spec.ts"]`，使 ticket 验收命令 `--config=playwright.tauri.config.ts e2e/rail-two-state.spec.ts` 可收集并运行（原 `testDir=./e2e/tauri` 收集 0 个用例），既有 tauri 套件不变。
- e2e：`reading-rail.spec.ts`（重写两态用例、宽度 280、chips 15、删多余 pin 点击）、`rail-pin-hidden-857.spec.ts`（重写为两态守卫：隐藏无边缘条/hover 不唤出、⌘\ 与 ⌘⌥\ 往返、⌘⇧X 废弃不改变状态）、`immersive-chrome.spec.ts`、`app.spec.ts`、`rail-cards.spec.ts`、`icon-system.spec.ts`、`pane-drag.spec.ts`、`primitives-migration.spec.ts`、`selection-pill.spec.ts`、`video-multi-pane.spec.ts`、`print.spec.ts`、`floating-preview.spec.ts`、`floating-preview-media.spec.ts`、`plaintext-line-numbers.spec.ts`、`search-float.spec.ts`、`tauri/pane-presets.spec.ts`。
- 新增 `e2e/rail-two-state.spec.ts`（4 例）：隐藏无 rail-edge/左缘 hover 不唤出/⌘\ 显示 280；显示→隐藏→显示往返+正文恢复满宽；默认严格 280 且隐藏正文宽增量 > 0；拖宽后隐藏→显示仍为记忆宽度。

## 截图（`.artifacts/2762/`）

- `01-hidden.png`：隐藏态，无左缘条、正文满宽。
- `02-visible.png`：显示态，280px flex 常驻。
- `03-roundtrip.png`：⌘\ 往返后仍 280px。
- `04-width-persisted.png`：拖宽后宽度持久化状态（隐藏→显示仍为拖过的值）。
- 截图已直读复核，视觉状态与断言一致。

## 验证（原始输出，最终态）

### `npx tsc --noEmit`（node v24.22.1）
```
npm warn Unknown user config "electron_mirror". ...
TSC_EXIT=0
```

### `npx eslint src/`
```
✖ 66 problems (0 errors, 66 warnings)
ESLINT_EXIT=0
```
0 error；66 warning 均为既有，本票未新增。

### `npm test`
```
 Test Files  275 passed (275)
      Tests  3496 passed (3496)
TEST_EXIT=0
```

### `bash scripts/css-manifest-check.sh`
```
✅ All decoration CSS classes have definitions
Summary: 145 declared in TS, 284 defined in CSS
CSS_EXIT=0
```

### `cargo test --manifest-path src-tauri/Cargo.toml --lib`
```
test result: ok. 794 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 6.29s
CARGO_EXIT=0
```

### Playwright 新 spec（ticket 验收命令，tauri mock 配置；`PW_DEV_PORT=1461`）
dev server 归属确认：
```
lsof -a -p 66897 -d cwd -Fn → n/Users/mason/ToHighs/clairis-format-viewer
```
命令与结果：
```
PW_DEV_PORT=1461 npx playwright test --config=playwright.tauri.config.ts e2e/rail-two-state.spec.ts --workers=1
Running 4 tests using 1 worker
····
  4 passed (7.7s)
PW_EXIT=0
```

### Playwright 迁移后 rail e2e（root config，`PW_DEV_PORT=1461`）
```
PW_DEV_PORT=1461 npx playwright test e2e/reading-rail.spec.ts e2e/rail-pin-hidden-857.spec.ts e2e/shortcuts.spec.ts --workers=1
Running 20 tests using 1 worker
  20 passed (26.8s)
PW_MIGRATED_EXIT=0
```

### Playwright tauri keybindings / pane-presets（`PW_DEV_PORT=1461`）
```
PW_DEV_PORT=1461 PANE_PRESETS_APP_URL=http://localhost:1461 npx playwright test --config=playwright.tauri.config.ts e2e/tauri/keybindings-surface.spec.ts e2e/tauri/keybindings-app-dispatch.spec.ts e2e/tauri/pane-presets.spec.ts --workers=1
Running 20 tests using 1 worker
  20 passed (34.7s)
PW_TAURI_EXIT=0
```

## 备注

- 无新增依赖；未改 `openspec/specs/` 主规格；未 commit/push。
- `global-rail-pin`（⌘⌥\）保留为与 ⌘\ 同义的显示/隐藏别名（中性化旧固定/悬停语义，label/decision 已注明）；`global-rail-pin-hidden`（⌘⇧X）从专用键位与命令登记中移除，按下不再派发。
- 遗留 `railPinHidden` 配置字段与设置页「固定隐藏左边栏」开关保留（不在本票范围，Rust 既有单测依赖该字段）；它只强制隐藏态，不再有 ⌘⇧X 快捷键入口，文案已更新为两态措辞。
- 未运行 `npm run tauri dev` 手动点验（本票验收以 Playwright 真实渲染 + 截图为据；WKWebView 桌面壳如需真机专项确认另行执行）。

## 复核（本轮 fresh run，修正后，2026-12-17）

本轮在既有实现上修正三处与 ticket 契约不符的点，并重跑全部验证。

### 本轮修正
1. `e2e/rail-two-state.spec.ts` 补第 4 例「显示态拖宽持久化：隐藏→显示后宽度仍是拖过的值」——原实现只截到 `03-roundtrip`，`04-width-persisted.png` 无 spec 产出（证据断链）。现 4 例分别产出 01/02/03/04 四张状态截图。
2. `⌘⇧X`（`global-rail-pin-hidden`）彻底中性化：从 `src/lib/shortcuts.ts`、`src-tauri/src/resources/keybindings.default.json`、`src-tauri/src/resources/commands.default.json` 移除该条目，删 `src/App.tsx` 的 `toggle-rail-pin-hidden` 处理器与 `revealIfHidden`（连同 `toggle-reading-rail`/`toggle-rail-pin` 两处调用），删 `src/lib/keybindings/appDispatch.ts` 的映射。源内已无 dangling 引用（仅 target/ 二进制残留）。
3. `playwright.tauri.config.ts` 的 `testDir` 由 `./e2e/tauri` 改为 `./e2e` + `testMatch: ["**/tauri/**/*.spec.ts", "**/rail-two-state.spec.ts"]`——ticket 验收命令 `--config=playwright.tauri.config.ts e2e/rail-two-state.spec.ts` 原先报 `No tests found`（testDir 不含 e2e/ 根）。现该命令 4 例全收集。
4. `e2e/rail-pin-hidden-857.spec.ts` 迁移：旧「固定隐藏」用例（设置开关 + ⌘⇧X）随功能废弃删除，改写为两态等价守卫（⌘\ / ⌘⌥\ 往返、隐藏态无边缘条、左缘 hover 不唤出、#924 网格下 ⌘⇧X 不改变栏态）。
5. `e2e/tauri/keybindings-surface.spec.ts` 的 `default-66` 证据标签改 `default-65`（条目数随移除降为 65）。
6. Rust `surfaces.rs` 三处键位条数断言 66 → 65。

### 验证（原始输出）

`npx tsc --noEmit` → `TSC_EXIT=0`

`npx eslint src/` → `✖ 66 problems (0 errors, 66 warnings)`，`ESLINT_EXIT=0`（0 error，warning 均为既有）

`npm test` →
```
 Test Files  275 passed (275)
      Tests  3496 passed (3496)
```

`cargo test --manifest-path src-tauri/Cargo.toml --lib` →
```
test result: ok. 794 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 4.75s
```

`bash scripts/css-manifest-check.sh` → `Summary: 145 declared in TS, 284 defined in CSS`，`CSS_EXIT=0`

Playwright（dev server cwd 已确认 = 本 worktree；端口 1455/1456）：

ticket 验收命令（tauri config）：
```
PW_DEV_PORT=1456 npx playwright test --config=playwright.tauri.config.ts e2e/rail-two-state.spec.ts --workers=1
Running 4 tests using 1 worker
  4 passed (7.8s)
```

迁移后 rail e2e（root config，24 例）：
```
PW_DEV_PORT=1455 npx playwright test e2e/rail-two-state.spec.ts e2e/reading-rail.spec.ts e2e/rail-pin-hidden-857.spec.ts e2e/shortcuts.spec.ts --workers=1
Running 24 tests using 1 worker
  24 passed (31.4s)
```

tauri config（pane-presets / keybindings-surface）：
```
PW_DEV_PORT=1456 PANE_PRESETS_APP_URL=http://localhost:1456 npx playwright test --config=playwright.tauri.config.ts e2e/tauri/pane-presets.spec.ts --workers=1
Running 13 tests using 1 worker
  13 passed (27.1s)

PW_DEV_PORT=1456 npx playwright test --config=playwright.tauri.config.ts e2e/tauri/keybindings-surface.spec.ts --workers=1
Running 3 tests using 1 worker
  3 passed (7.5s)
```

### 截图（直读复核）
- `01-hidden.png`：隐藏态，无左缘条，正文满宽。
- `02-visible.png`：⌘\ 显示，左栏 280px flex 常驻，正文让出宽度。
- `03-roundtrip.png`：显示→隐藏→显示往返后仍 280px。
- `04-width-persisted.png`：拖宽至 >280 后隐藏→显示，宽度回到拖过的记忆值。
