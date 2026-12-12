/** 属性面板控件选择器：面板内自身处理聚焦的控件（输入框 / 按钮 / 值区 / 行…）。
 *
 * 面板根（React `onMouseDownCapture`）与嵌入宿主（原生 `mousedown` 捕获，见
 * `docPropertyEmbed.ts`）共用同一份：两处都只拦截「非控件」的空白点击，
 * 避免宿主留白把点击送进 `.cm-content` 让正文获焦（#2414 / #2459）。
 */
export const PANEL_CONTROL_SELECTOR = [
  "input",
  "textarea",
  "select",
  "button",
  "a",
  '[data-testid="dpb-value"]',
  '[data-testid="dpb-label"]',
  '[data-testid="dpb-title"]',
  '[data-testid="dpb-row-handle"]',
  '[data-testid="dpb-copy"]',
  '[data-testid="dpb-file-chip"]',
  '[data-testid="dpb-tag-name"]',
  '[data-testid="dpb-tag-rename"]',
  '[data-testid="dpb-select-open"]',
  '[data-testid="dpb-opt-menu-btn"]',
  '[data-testid="dpb-chip-value"]',
  '[data-testid="dpb-tags-group"]',
  '[data-testid="dpb-opt-chip"]',
  '[data-testid="dpb-link-chip"]',
  '[data-testid="dpb-palette"]',
  '[data-testid="dpb-ops"]',
  '[data-testid="dpb-tools"]',
  '[data-testid="dpb-fold-triangle"]',
  '[data-testid="dpb-menu"]',
  ".dpb-menu",
  ".dpb-picker",
  ".dpb-dt-panel",
].join(",");
