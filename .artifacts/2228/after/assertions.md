# #2228 证据断言（QG-5）

## 根因（实测）

`smartEnter`（`src/editors/smart-input.ts`）的行内守卫
`if (main.head !== line.to && cursorInLine < lineText.length) return false;`
在光标位于列表项**文字中间**时返回 false，交回默认行为。此时 CM6 markdown
（`Prec.high(keymap.of(markdownKeymap))`，`insertNewlineContinueMarkup`）接管，
在光标处插入 `\n` + 续行标记，把原行从中间劈开：

- 输入：`- lskdf` / `  - skd` / `    - slkdjf`，光标在 `slk|djf`
- 修复前：`- lskdf` / `  - skd` / `    - slk` / `    - skldfjdjf`
  （新输入的 `skldfj` 落在新行标记之后、原后半段 `djf` 之前 → 视觉上「文字跑到 `-` 前面」）
- 修复后：`- lskdf` / `  - skd` / `    - slkdjf` / `    - skldfj`

与票面假设对照：不是「插入位置/缩进捕获错」（行尾路径一直正确），也不是
「悬挂缩进视觉错位」（源码确实被劈成两行），而是**行内回车未被 smartEnter 接管**。
depth≥3 因悬挂缩进让标记与文字视觉距离拉大，最容易察觉；实测 depth 0–3 均复现。

## 修复

`smartEnter` 列表分支（无序 / 有序 / 任务）不再依赖光标在行尾：行内回车时先把
插入点归位到 `line.to` 再续写。非列表行保持原口径（行内交回默认行为）。

## 状态覆盖（after，6 态）

| 态 | 截图 | 断言 |
|----|------|------|
| open | `01-open-depth3.png` | 3 层列表初始渲染正常 |
| cursor-mid | `02-cursor-mid.png` | 光标落入文字中间（行内） |
| enter-depth3 | `03-after-enter-depth3.png` | 行内回车后原行完整、新行在第 3 层标记后 |
| depth2-regression | `04-after-depth2-regression.png` | 第 2 层同样不劈行（防回归） |
| empty | `05-empty.png` | 空文档态 |
| preview | `06-preview.png` | 预览态 3 层嵌套正常 |

## before / after 成对

- before：`.artifacts/2228/before/03-BEFORE-enter-split.png`（劈行，源码 `- slk` + `- skldfjdjf`）
- after：`.artifacts/2228/after/03-after-enter-depth3.png`（单行完整 + 新行 `- skldfj`）

## 门禁

- `npx tsc --noEmit`：0 error
- `npx eslint src/`：0 error（65 warning，均为既有 react-hooks/refs）
- `npm test`：2837 passed
- `npx playwright test e2e/list-depth3-enter-2228.spec.ts`：5 passed
