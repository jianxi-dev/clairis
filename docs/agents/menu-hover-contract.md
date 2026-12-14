# 菜单 hover 契约（浮层 / 二级菜单）

> 最后更新：2026-12-14
> 适用：所有 `role="menu"` 浮层、带二级面板的菜单行（当前实现见 `src/components/Content/DocPropertyBar.tsx` 的 `MoreMenu` / `TemplateSubmenu`）。
> 由来：2026-12-13 第三轮反馈「显示二级菜单，鼠标未滑入，再移到其他选项，二级菜单不消失」——菜单类缺陷反复出现，故把规则固化为契约，新增菜单一律照此实现并配 e2e。

## 五条硬规则

1. **hover 兄弟项关闭或切换**：指针进入父菜单的**其他**行时，当前打开的二级面板必须关闭；若该行自身带二级，则切换到它。不允许「二级菜单粘住不动」。
2. **滑入子菜单不误关（≤150ms 宽限）**：指针从父项移进二级面板要跨过间隙，立即关闭会让二级在指针到达前消失。离开「触发钮 ∪ 面板」并集后启动宽限计时（本仓取 120ms），进入面板即取消。宽限上限 150ms。
3. **Escape / 点外关闭**：`Escape` 关闭当前层（二级先关自身并冒泡到父级关闭）；点击面板与触发钮之外的任意位置关闭。外部点击用 `click` 而非 `mousedown`——`mousedown` 阶段菜单项的 `click` 还没派发，此时卸载 portal 会让「点菜单项」丢失。
4. **子菜单不与父菜单重叠**：二级定位走 `useAnchoredPosition` 的 `avoid` 选项传入父菜单元素（`avoid: () => parentMenuRef.current`），落点矩形与父菜单相交时先推到其右缘外，仍越界则翻到左缘外。
5. **必须有 e2e 防退化**：新增 / 改动菜单必须配真实浏览器用例，断言落到 DOM 几何与可见性（矩形不重叠、hover 后计数变化），不停留在「元素存在」。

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

// 2) 兄弟行：普通行调度关闭；带二级的行自身 onPointerEnter=openSub 会取消计时，
//    故「移进二级」不会被误关，普通行则靠这次调度关掉整个菜单。
<button onPointerEnter={scheduleClose} onClick={...}>普通行</button>
<button onPointerEnter={openSub} onClick={openSub}>带二级的行</button>

// 3) 面板：进入取消、离开调度。
<span ref={menuRef} onPointerEnter={cancelClose} onPointerLeave={scheduleClose}>

// 4) 二级定位避让父菜单。
const { pos, ref } = useAnchoredPosition(open ? anchor : null, {
  avoid: () => parentMenuRef.current,
});
```

## 执行要点

- **宽限是「并集」语义**：触发钮与面板之间的间隙不算离开，否则指针穿过间隙时面板会闪灭。
- **兄弟行关闭复用同一计时**：不要为兄弟行单开一套延迟，否则两条计时互相打架（先开的先关，后开的被取消）。
- **Escape 分层**：二级面板的 Escape 先关自己，并调用父级 `onClose`，避免「按一次 Esc 只关二级、父菜单还开着」。
- **外部点击监听挂 document**，且用 `click`；面板 / 触发钮的 `contains` 判定要排除，否则点触发钮会立即关掉刚打开的菜单。

## 强制 e2e（防退化）

- `e2e/doc-property-feedback-r3.spec.ts`
  - 「更多菜单：指针滑走消失；二级菜单不与父菜单重叠」——矩形不相交 + 滑出后父与二级都消失。
  - 「更多菜单：指针从触发钮移入菜单不误关（宽限）」——跨过间隙后菜单仍在。
  - 「更多菜单：指针移到兄弟行关闭整个菜单（含二级）」——兄弟行 hover 后父与二级都关闭。
  - 「更多菜单：从触发钮移入二级不误关（宽限 + 切换）」——指针移进二级面板后仍在。
- 新增菜单时在同文件追加用例，或新建 spec 并在本文登记。

## 已知边界

- 宽限取值 120ms（`MoreMenu` / `TemplateSubmenu` 共用），契约上限 150ms；调整需同步两处并跑上述 e2e。
- 契约只管 hover / Escape / 点外与避让；键盘导航（↑↓ 换选、Enter 选用）与 `aria-expanded` 状态语义按具体菜单另配用例。
