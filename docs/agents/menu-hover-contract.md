# 菜单 click-to-open 契约（浮层 / 二级菜单 / 胶囊面板）

> 最后更新：2026-12-14（第五轮反馈）
> 适用：所有 `role="menu"` 浮层、带二级面板的菜单行、胶囊工具条面板。
> 当前实现见 `src/components/Content/DocPropertyBar.tsx` 的 `MoreMenu` / `TemplateSubmenu` 与 `src/editors/orchestration/capsule-toolbar.ts`。
> 由来：2026-12-13 第三轮反馈「鼠标往下滑，会被下面的按钮触发显示的菜单消失或出现新的菜单，工具条也是此类问题」——hover 打开在指针滑过按钮 / 行时反复开合，体验混乱。故把规则固化为 **click-to-open** 契约，新增菜单一律照此实现并配 e2e。

## 六条硬规则

1. **打开 / 切换只认 click**：指针悬停（`pointerenter` / `pointerover` / hover）**不得**打开或切换面板，只做高亮。点击触发钮打开面板；再次点击同一按钮作回退关闭；点击另一带面板的按钮切换到它的面板。
2. **打开后离开触发∪面板并集按宽限关闭**：面板打开期间，指针离开「触发钮 ∪ 面板」并集后启动宽限计时（本仓取 120ms，上限 150ms），进入任一侧即取消。这条只约束「已打开的面板」，不约束「打开动作」。
3. **Escape / 点外关闭**：`Escape` 关闭当前层（二级先关自身并冒泡到父级关闭）；点击面板与触发钮之外的任意位置关闭。外部点击用 `click` 而非 `mousedown`——`mousedown` 阶段菜单项的 `click` 还没派发，此时卸载 portal 会让「点菜单项」丢失。
4. **子菜单不与父菜单重叠**：二级定位走 `useAnchoredPosition` 的 `avoid` 选项传入父菜单元素（`avoid: () => parentMenuRef.current`），落点矩形与父菜单相交时先推到其右缘外，仍越界则翻到左缘外。
5. **面板打开即保持，直到外部 pointerdown / Esc / 选中某项才关**：指针移出工具条 + 面板并集不再自动关闭（2026-12-08 用户推翻原「离开即关」）。
6. **必须有 e2e 防退化**：新增 / 改动菜单必须配真实浏览器用例，断言落到 DOM 几何与可见性（矩形不重叠、hover 不打开、click 后计数变化），不停留在「元素存在」。

## 可复用实现模式

```tsx
// 1) 并集宽限：离开触发钮 ∪ 面板 → 计时关闭；进入任一侧取消。
const closeTimer = useRef<number | null>(null);
const cancelClose = useCallback(() => {
  if (closeTimer.current !== null) {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }
}, []);
const scheduleClose = useCallback(() => {
  cancelClose();
  closeTimer.current = window.setTimeout(() => {
    closeTimer.current = null;
    setOpen(false);
  }, 120); // ≤150ms
}, [cancelClose]);

// 2) 触发钮：只挂 onClick，不挂 onPointerEnter。
<button onClick={openMenu}>更多</button>

// 3) 兄弟行：普通行调度关闭；带二级的行点击打开自身（取消计时）。
<button onPointerEnter={scheduleClose} onClick={...}>普通行</button>
<button onClick={openSub}>带二级的行</button>

// 4) 面板：进入取消、离开调度。
<span ref={menuRef} onPointerEnter={cancelClose} onPointerLeave={scheduleClose}>

// 5) 二级定位避让父菜单。
const { pos, ref } = useAnchoredPosition(open ? anchor : null, {
  avoid: () => parentMenuRef.current,
});
```

```ts
// 胶囊工具条（原生 DOM）：按钮 click → run → openPanelOf；不挂 pointerenter 打开。
btn.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  item.run(); // item.run = paintXxxPanel → openPanelOf(kind, build, btn)
});
```

## 执行要点

- **宽限是「并集」语义**：触发钮与面板之间的间隙不算离开，否则指针穿过间隙时面板会闪灭。
- **兄弟行关闭复用同一计时**：不要为兄弟行单开一套延迟，否则两条计时互相打架（先开的先关，后开的被取消）。
- **Escape 分层**：二级面板的 Escape 先关自己，并调用父级 `onClose`，避免「按一次 Esc 只关二级、父菜单还开着」。
- **外部点击监听挂 document**，且用 `click`；面板 / 触发钮的 `contains` 判定要排除，否则点触发钮会立即关掉刚打开的菜单。
- **hover 只做高亮**：CSS :hover 改背景 / 颜色可以，但不得触发任何打开 / 切换逻辑。

## 强制 e2e（防退化）

- `e2e/doc-property-feedback-r3.spec.ts`
  - 「更多菜单：悬停不打开，点击才打开（click-to-open）」——hover 后菜单计数 0，click 后可见。
  - 「更多菜单：点击「从模版复制」才展开二级（悬停不展开）」——hover 二级不出现，click 后出现。
  - 「更多菜单：指针滑走消失；二级菜单不与父菜单重叠」——矩形不相交 + 滑出后父与二级都消失。
  - 「更多菜单：点击打开后指针移入菜单不误关（宽限）」——跨过间隙后菜单仍在。
  - 「更多菜单：指针移到兄弟行关闭整个菜单（含二级）」——兄弟行 hover 后父与二级都关闭。
- `e2e/doc-property-more-menu.spec.ts`：所有打开路径走 `click`。
- `e2e/submenu-centering.spec.ts` / `e2e/dpb-toolbar-leak.spec.ts`：胶囊面板打开走 `btn.click()`。
- 新增菜单时在同文件追加用例，或新建 spec 并在本文登记。

## 已知边界

- 宽限取值 120ms（`MoreMenu` / `TemplateSubmenu` 共用），契约上限 150ms；调整需同步两处并跑上述 e2e。
- 契约只管 click / hover / Escape / 点外与避让；键盘导航（↑↓ 换选、Enter 选用）与 `aria-expanded` 状态语义按具体菜单另配用例。
