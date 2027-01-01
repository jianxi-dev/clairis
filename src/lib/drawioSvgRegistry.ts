/**
 * drawio 官方渲染 SVG 提供者登记表（drawio-editing-feedback 3.1 / 对账 #10）。
 *
 * 页签右键「打印」需要当前 drawio 页的渲染图形（而不是 XML 源码）。真实渲染在
 * sandbox iframe 内，宿主通过 postMessage 向当前挂载的 viewer / editor 要 SVG；
 * 组件把「请求当前 SVG」的回调登记在此模块级 Map（按页签 sessionKey），
 * TabBar 打印时消费。与 drawioSaveBridge 同构（store 只存状态，命令式句柄放
 * 模块级 Map）。
 */

export type DrawioSvgProvider = () => Promise<string | null>;

const providers = new Map<string, DrawioSvgProvider>();

export function registerDrawioSvgProvider(
  tabId: string,
  fn: DrawioSvgProvider,
): void {
  if (!tabId) return;
  providers.set(tabId, fn);
}

export function unregisterDrawioSvgProvider(tabId: string): void {
  if (!tabId) return;
  const current = providers.get(tabId);
  if (current === undefined) return;
  providers.delete(tabId);
}

/** 取某页签当前渲染 SVG；未挂载 / 超时 / 失败 → null。 */
export async function getDrawioSvg(tabId: string): Promise<string | null> {
  const fn = providers.get(tabId);
  if (!fn) return null;
  try {
    return await fn();
  } catch {
    return null;
  }
}
