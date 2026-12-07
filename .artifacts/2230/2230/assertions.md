# 2230 证据 — 标注标题空白区点击修复

被测分支：`feat/callout-title-blank-menu-2230`
被测基线：`origin/main` 53663c61
环境：headless Chromium（Playwright），dev server VITE_DEV_PORT=1427（本 worktree clairis-g1-2230）
降级说明：`cw-evidence.sh doctor` 报 ffmpeg/ffprobe/屏幕捕获不可用 → 走 headless 文件协议（脚本化截图 + assertions.md）。
平台声明：本修复为白名单 DOM 判定，与 WKWebView 平台差异无关；但按 AGENTS.md 仍标注「需真机确认」。

## 真机复现定位（修复前）

DEV 探针（`floating-toolbar.ts` `onPointerDown`，`import.meta.env.DEV` 门控）原始输出：

```
[2230 probe] pointerdown target=cm-callout-header closestCallout=true isCalloutControl=false
menus: {"colorBar":1,"slashMenu":0,"blockMenu":0,"insertMenu":0}
```

```
[2230 probe] pointerdown target=cm-callout-title closestCallout=true isCalloutControl=false
menus: {"colorBar":1,"slashMenu":0,"blockMenu":0,"insertMenu":0} editor: 1
```

结论：点击标题空白区 / 标题文字都命中 `onPointerDown` 的 `showCalloutBar`（颜色浮条），
根因是 `isCalloutControl` 白名单漏 `.cm-callout-header`（标题在 header 内）。
插入菜单（基础/H1/引用/代码块）在标题链路从不出现（`slashMenu:0, insertMenu:0`）；
标注块手柄被 `.cm-content` 遮挡不可点。用户截图的插入菜单来自另一条链（块手柄/空行「+」），
与本票「标题空白区」无关。

## 接线归属裁量

票面写「改动落在 floating-toolbar.ts 的 isCalloutControl 白名单与 callout.ts 标题区触发链」。
真机复现证明：标题区触发链在 `callout.ts`（mousedown → openCalloutTitleEditor）工作正常，
标题点击已能打开行内编辑器（`editor:1`）；缺陷只在 capture 期的 `showCalloutBar` 抢跑。
故 `callout.ts` 经真机验证无触发链缺陷，不改；改动只落在 `floating-toolbar.ts` 白名单。

## 修复

`isCalloutControl` 白名单新增 `.cm-callout-header`（覆盖标题文字与空白区；emoji 已由
`.cm-callout-icon` 覆盖）。保留 DEV 门控打点（`import.meta.env.DEV`）记录每次 pointerdown 的
`control` 判定，供 e2e 断言分支被执行（AGENTS.md 硬约定）。

## 断言

- test_start: 点击标注标题空白区不再弹出任何菜单
  - assertion: 颜色浮条/斜杠菜单/块菜单/插入菜单节点均未挂载（`toHaveCount(0)`）；DEV 探针 `control=true` → passed
  - 截图: 01-title-blank-no-menu.png
- test_start: 点击标注正文仍弹出颜色浮条（回归锁定）
  - assertion: `[data-testid="callout-color-bar"]` 可见 → passed
  - 截图: 02-body-click-color-bar.png
- test_start: 点击标注标题文字打开行内标题编辑器
  - assertion: `[data-testid="cm-callout-title-editor"]` 可见且值「标题」→ passed
  - 截图: 03-title-click-editor.png
- test_start: 点击标注外部正文不弹颜色浮条
  - assertion: 颜色浮条未挂载 → passed
  - 截图: 04-outside-click-no-bar.png

## 门禁

- `npx tsc --noEmit`：通过
- `npx eslint src/editors/orchestration/floating-toolbar.ts`：0 error（1 个既有 warning，行 911，与本次改动无关）
- `npm test`：222 文件 / 2840 用例全通过
- 定向 Playwright（callout 相关）：25 passed, 1 skipped；1 failed 为既有失败（`纯高亮块无标题栏且无左边框`，stash 到 origin/main 复跑同样失败，与本次改动无关）
