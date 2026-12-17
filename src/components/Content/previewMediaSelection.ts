/**
 * 预览态内嵌视频块的选中态（round-10）。
 *
 * 同一时刻只选中一个 slot；选中 key = 文档路径 + `data-media-from`（媒体引用
 * 的文档偏移），跨重渲染保持：拖拽改宽会触发整篇 markdown 重算 + 新占位 DOM，
 * 新 slot 的 `from` 不变 → 登记时按 key 恢复选中、8 把手继续显示。
 */

interface Registration {
  layer: HTMLElement;
  docPath: string | null;
  from: string | null;
}

const registrations = new Map<HTMLElement, Registration>();
let selectedKey: string | null = null;

function keyOf(docPath: string | null, from: string | null): string | null {
  if (from === null) return null;
  return `${docPath ?? ""}@${from}`;
}

function hideAll(): void {
  for (const [el, reg] of registrations) showLayer(el, reg, false);
}

function showLayer(slot: HTMLElement, reg: Registration, show: boolean): void {
  reg.layer.style.display = show ? "" : "none";
  slot.dataset.selected = show ? "true" : "false";
}

export function registerPreviewMediaHandleLayer(
  slot: HTMLElement,
  layer: HTMLElement,
  docPath?: string | null,
): void {
  const from = slot.dataset.mediaFrom ?? null;
  const reg: Registration = { layer, docPath: docPath ?? null, from };
  registrations.set(slot, reg);
  const key = keyOf(reg.docPath, from);
  showLayer(slot, reg, key !== null && key === selectedKey);
}

export function selectPreviewMediaSlot(slot: HTMLElement): void {
  const reg = registrations.get(slot);
  if (!reg) return;
  hideAll();
  selectedKey = keyOf(reg.docPath, reg.from);
  showLayer(slot, reg, true);
}

export function clearPreviewMediaSelection(): void {
  selectedKey = null;
  hideAll();
}

if (typeof document !== "undefined") {
  // 按下起点是否在槽内：拖把手放大时按下在把手、松手可能落到槽外（居中放大
  // 只有一半跟进光标），合成 click 的 target 在槽外——不能把这次点击当「点
  // 外部」清掉选中。
  let downInsideSlot = false;
  document.addEventListener(
    "mousedown",
    (event) => {
      const target = event.target;
      downInsideSlot =
        target instanceof Element && target.closest(".preview-media-slot") !== null;
    },
    true,
  );
  document.addEventListener("click", (event) => {
    if (downInsideSlot) return;
    const target = event.target as Node | null;
    if (!(target instanceof Element)) return;
    if (target.closest(".preview-media-slot")) return;
    clearPreviewMediaSelection();
  });
}
