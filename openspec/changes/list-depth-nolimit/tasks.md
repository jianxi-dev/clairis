# 任务 — list-depth-nolimit

> 1 任务 = 1 票；本 change 由 #2248 / #2249 一票合并实施（同根因、同文件）。
> **数据面**: 无（不触及配置字段/主题/图标/菜单/轮盘/开关）。

## 1. 深度口径统一

- [x] 1.1 `list-number.ts`：`listLineDepths` 去掉 `LIST_DEPTH_CAP` clamp，直接写树深度；`classifyListLine` 的行启发保留为回落。
- [x] 1.2 `decorations/list.ts`：`createListDecorations` 的行装饰改写内联 `--list-depth`；删除 `LIST_DEPTH_CLASSES` / `listDepthClass`。
- [x] 1.3 `decorations/list.ts`：`createContentLineElement` 新增 `depth` 入参，按树深写 `--list-depth`。
- [x] 1.4 `decorations/block-dom.ts`：`renderBlockDom` 用同一 `listLineDepths` 取行段树深并下传。

## 2. 层级不限制

- [x] 2.1 `smart-input.ts`：`indentList` 移除 `depth >= LIST_DEPTH_CAP` 提前返回。
- [x] 2.2 `list-number.ts`：`computeOrderedNumbers` 计数器改为 `Map<depth, count>`，去掉 7 档上限。
- [x] 2.3 `styles/editor.css`：`.cm-line.cm-list` 改用 `calc(... min(var(--list-depth), 8))`，删除 `.cm-list-depth-1..6`。

## 3. 测试与证据

- [x] 3.1 新增 `src/__tests__/list-depth-unify-2248-2249.test.ts`：2/4 空格树深一致、12 层不封顶、深度属性、Tab 无上限、编号深层。
- [x] 3.2 更新既有 vitest（`list-nesting-blocktree` / `decorations/list` / `list-number`）与 e2e（`list-depth3-enter-2228` / `list-nesting-blocktree` / `list-indent-exit` / `editor-display-parity`）。
- [x] 3.3 新增 `e2e/list-depth-unify-2248-2249.spec.ts`：4 空格三层、12 层不限制、12 层空项回车、标注内 4 空格三层、标注内 4 层空项回车。
- [x] 3.4 证据落 `.artifacts/2248-2249/`（before/after 成对 + state-coverage）。

## 4. 收尾

- [x] 4.1 `openspec validate list-depth-nolimit --strict` 通过。
- [x] 4.2 px 栅栏 / CSS manifest / tsc / vitest / 相关 e2e 全绿（预存失败另行标注）。
