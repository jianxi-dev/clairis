# 菜单悬停生命周期契约（浮层 / 二级菜单 / 胶囊面板）

> 最后更新：2026-12-14（第六轮反馈）
> 适用：所有 `role="menu"` 浮层、带二级面板的菜单行、胶囊工具条面板。
> 规则来源：`docs/design/approved/popup-lifecycle/spec.md`（R1–R6），本文件是其在本仓的实现契约。
> 当前实现见 `src/components/Content/DocPropertyBar.tsx` 的 `MoreMenu` / `TemplateSubmenu`、`src/editors/orchestration/capsule-toolbar.ts`、`src/editors/orchestration/floating-toolbar.ts` 的 callout 颜色面板。
> 由来：第五轮曾把契约误读为 click-to-open（悬停仅高亮），用户第六轮指出二级菜单要点击/双击才出——那是回归。第三轮「鼠标往下滑，会被下面的按钮触发显示的菜单消失或出现新的菜单」的根因是 **hover 打开没有 retarget / 宽限**，不是 hover 本身。故恢复 hover 打开，并按 popup-lifecycle 六条规则实现。

## 六条规则（实现契约）

- **R1 进入即取消**：指针进入面板（或桥接区）取消已排期的关闭；关闭只在离开「触发钮 ∪ 面板」并集后重新排期。实现：`cancelClose()` 清空 timer 置 null，`scheduleClose()` 先 `cancelClose()` 再排期；面板 `pointerenter` 绑 `cancelClose`，`pointerleave` 用 `relatedTarget` 判定是否真的离开并集。
- **R2 间隙归零**：触发器与面板之间的视觉间隙由面板自身的透明内边距承担，不留空白死区。实现：`.capsule-panel` 顶部内边距 16px（可见盒子在内边距之内）、`.dpb-menu` 顶部 10px、`.cm-callout-color-pop` 顶部 14px。
- **R3 关闭冗余**：外部 `pointerdown`（对触发器与面板分别 `contains()` 守卫）、`Esc`、页面滚动、窗口尺寸变化都关闭。实现：`document` 捕获 `pointerdown` + `keydown`，`window` 捕获 `scroll`（capture）+ `resize`。
- **R4 卸载清理**：组件卸载清 timer 与全部监听器。实现：`useEffect` 返回清理函数 / `cleanup()` 统一移除。
- **R5 父级卸载安全**：浮层不得随父容器一起消失。状态栏主题 / 宽度面板已有 `popupOpenRef` 上报（见 `src/components/StatusBar.tsx`）；胶囊与文档属性菜单 portal 到 `document.body`，天然不受父级卸载影响。
- **R6 可访问性**：触发器 `aria-haspopup="menu"` + `aria-expanded`（反映真实状态）；面板 `role="menu"` + `aria-label`；选项 `role="menuitemradio"`（当前值用 `aria-checked`）或 `menuitem`。键盘：`ArrowDown` / `ArrowUp` 打开并把焦点移到首项，面板内方向键移动，`Esc` 关闭并归还焦点到触发器（`stopPropagation`，不触发全局 Esc），`Tab` 关闭。

## 打开语义（dwell-open，非飞过即开）

- **悬停打开有 90ms dwell**：指针在触发器上停留 ≥90ms 才开；飞过（<90ms）不开。这是第三轮「滑过按钮就开合」的解药——滑过不停留就不开。
- **点击仍作回退**：点击同一按钮 = 关闭（toggle）；点击另一带面板按钮 = 切换到它的面板。点击不执行「主操作」，因为带面板按钮的主操作就是开面板。
- **菜单内普通行不排关闭**：菜单打开后，指针在面板内移动（含移入普通行）一律 `cancelClose`，不得排关闭；只有离开「触发钮 ∪ 面板」并集才 `scheduleClose`。移到带二级的行 = 该行自身 90ms dwell 后开二级（父菜单保持）。不重开、不残留陈旧二级。（#2725 修正：第六轮曾把「兄弟行 retarget」误实现为普通行 `onPointerEnter={scheduleClose}`，导致指针滑向「添加字段」途中菜单提前消失。）

## 可复用实现模式

```tsx
// 1) 打开 dwell + 并集宽限：两个独立 timer，进入任一侧取消。
const openTimer = useRef<number | null>(null);
const closeTimer = useRef<number | null>(null);
const cancelOpen = () => { if (openTimer.current) { clearTimeout(openTimer.current); openTimer.current = null; } };
const cancelClose = () => { if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; } };
const scheduleClose = () => {
  cancelClose();
  closeTimer.current = window.setTimeout(() => { closeTimer.current = null; setOpen(false); }, 120);
};

// 2) 触发钮：pointerenter 排 dwell，pointerleave 取消 dwell / 排宽限。
<button
  aria-haspopup="menu" aria-expanded={open}
  onPointerEnter={() => { cancelOpen(); openTimer.current = setTimeout(openMenu, 90); }}
  onPointerLeave={(e) => {
    if (e.relatedTarget && btnRef.current?.contains(e.relatedTarget as Node)) return;
    cancelOpen();
    if (!open) return;
    if (e.relatedTarget && menuRef.current?.contains(e.relatedTarget as Node)) return;
    scheduleClose();
  }}
  onClick={openMenu}
/>

// 3) 面板：进入取消、离开排期。
<span ref={menuRef} role="menu" onPointerEnter={cancelClose} onPointerLeave={scheduleClose}>

// 4) 二级定位避让父菜单。
const { pos, ref } = useAnchoredPosition(open ? anchor : null, {
  avoid: () => parentMenuRef.current,
});
```

```ts
// 胶囊工具条（原生 DOM）：按钮 pointerenter → 90ms dwell → openPanelOf；
// 面板 pointerenter → cancelClose，pointerleave → 并集判定后 scheduleClose。
btn.addEventListener("pointerenter", () => {
  clearOpenTimer();
  openTimer = window.setTimeout(() => { clearOpenTimer(); closePanel(); open(); }, 90);
});
btn.addEventListener("pointerleave", (e) => {
  clearOpenTimer();
  if (openPanel?.btn !== btn) return;
  if (e.relatedTarget instanceof Node && openPanel.el.contains(e.relatedTarget)) return;
  scheduleClose();
});
panel.addEventListener("pointerenter", cancelClose);
panel.addEventListener("pointerleave", (e) => {
  if (e.relatedTarget instanceof Node && openPanel?.btn.contains(e.relatedTarget)) return;
  scheduleClose();
});
```

## 执行要点

- **dwell 与宽限是两个 timer**：dwell 排开、宽限排关，互不复用；进入任一侧取消两者中相关的一个。
- **并集判定用 `relatedTarget`**：`pointerleave` 的 `relatedTarget` 落在触发钮或面板内 = 没离开并集，不排期。比 keep-open 标记更直接。
- **面板内移动复用同一宽限**：面板 `pointerenter` 绑 `cancelClose`，`pointerleave` 用 `relatedTarget` 判定是否真的离开并集；普通行不绑 `onPointerEnter`（绑了会在指针滑入时排关闭，抵消面板的取消）。带二级的行自身 dwell 打开会 `cancelClose`，故不误关。
- **Esc 分层**：二级面板 Esc 先关自己并 `onClose` 冒泡到父级；`stopPropagation` 避免触发全局 Esc（退出沉浸 / 清搜索 / 关全屏）。
- **外部点击监听挂 document**，面板 / 触发钮的 `contains` 判定要排除。
- **桥接用内边距，不用 `::before`**：`::before` 会拦截面板内点击，透明内边距才能既桥接又不挡事件。

## 强制 e2e（防退化）

- `e2e/doc-property-feedback-r3.spec.ts`
  - 「更多菜单：指针滑走消失；二级菜单不与父菜单重叠」——矩形不相交 + 滑出后父与二级都消失。
  - 「更多菜单：悬停打开后指针移入菜单不误关（宽限）」——跨过间隙后菜单仍在。
  - 「更多菜单：悬停『从模版复制』展开二级」——hover 后二级出现。
  - 「更多菜单：悬停触发钮 dwell 后打开（R6 键盘同通路）」——`aria-expanded` / `role=menu` / Esc。
  - 「更多菜单：指针移入普通行不误关，移出菜单才关闭（#2725）」——菜单内移动保持打开，滑出并集后父与二级都关闭。
  - 「更多菜单：缓慢横越（间隙停顿 ≥200ms）后面板仍可见」——分步移动 + 停顿。
  - 「更多菜单：三条关闭路径（外部点击 / Esc / 滚动）」。
- `e2e/doc-property-more-menu.spec.ts`：所有打开路径走 `hover`。
- `e2e/submenu-centering.spec.ts` / `e2e/dpb-toolbar-leak.spec.ts`：胶囊面板打开走 `btn.hover()`。
- `e2e/underline-*.spec.ts` / `e2e/table-cell-underline.spec.ts` / `e2e/toolbar-care-scale.spec.ts`：胶囊面板打开走 `hover()`。
- 新增菜单时在同文件追加用例，或新建 spec 并在本文登记。

## 已知边界

- 宽限取值 120ms（`MoreMenu` / `TemplateSubmenu` / 胶囊 / callout 共用），契约上限 150ms；dwell 90ms。调整需同步各处并跑上述 e2e。
- 契约只管 hover / 点击 / Escape / 点外 / 滚动 /  resize 与避让；键盘导航（↑↓ 换选、Enter 选用）按具体菜单另配用例。
