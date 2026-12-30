/**
 * 下沉区域豁免 hook：把浮层元素当前的视口 rect 登记给 Rust hitTest 探针，
 * rect 内指针不穿透到下层网页（主 webview 接管）。
 *
 * 用于悬浮在浏览器内容区之上的 DOM 浮层——晨测：状态栏图标、主题菜单项
 * 点击被 hitTest 挖除吞掉。rect 在挂载/激活时测量一次，窗口 resize、元素
 * 尺寸变化（ResizeObserver）与属性（style/class，位置移动）变化时重测；
 * inactive/卸载时注销。
 */
import { useEffect, type RefObject } from "react";
import { setSinkExemptRect } from "../lib/browserHost";

export function useSinkExemptRect(
  source: string,
  ref: RefObject<HTMLElement | null>,
  active: boolean,
): void {
  useEffect(() => {
    if (!active) {
      setSinkExemptRect(source, false);
      return;
    }
    const el = ref.current;
    if (!el) {
      // 元素尚未挂载（如 portal 菜单在 effect 时序里晚于激活）：注销兜底。
      setSinkExemptRect(source, false);
      return;
    }
    const push = () => {
      setSinkExemptRect(source, true, el.getBoundingClientRect());
    };
    push();
    const ro = new ResizeObserver(push);
    ro.observe(el);
    // #3403：浮层位置移动（选区/缩放变化改 style.left/top）不改尺寸，
    // ResizeObserver 不触发；监听属性变化重推 rect，防止豁免区域停在旧坐标。
    const mo = new MutationObserver(push);
    mo.observe(el, { attributes: true, attributeFilter: ["style", "class"] });
    window.addEventListener("resize", push);
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", push);
      setSinkExemptRect(source, false);
    };
  }, [source, active, ref]);
}
