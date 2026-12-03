import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { revealStatusBar } from "./helpers/ui-probe";

/**
 * 正文搜索命中持久高亮（#1841 / D6）真实浏览器用例。
 *
 * 走 e2e/mocks/tauri-mock.js：`__biaoyue_openFile__` 注入文档，
 * `__biaoyue_store__` 切模式。断言落到 CM6 正文的 `.cm-search-hit` 装饰
 * 节点数与计算样式，不停留在「元素存在」。
 *
 * 范围：只覆盖 CM6 正文（编辑态 / 源码态）。阅读 / 预览态由 PreviewView
 * （HTML）渲染，不在本票范围。
 */

/** 含 3 处重复词的文档：正文里「命中」出现 3 次。 */
const DOC = ["# 标题", "", "正文命中一", "", "正文命中二", "", "结尾命中"].join(
  "\n",
);

const ART_1841 = path.resolve(process.cwd(), ".artifacts/1841");

async function recordState1841(page: Page, state: string): Promise<void> {
  mkdirSync(ART_1841, { recursive: true });
  const file = path.join(ART_1841, `${state}.png`);
  await page.screenshot({ path: file });
  const manifest = path.join(ART_1841, "state-coverage.json");
  let states: Array<Record<string, string>> = [];
  try {
    states = JSON.parse(readFileSync(manifest, "utf8")).states ?? [];
  } catch {
    states = [];
  }
  states = states.filter((s) => s.state !== state);
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion: "passed",
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
  writeFileSync(
    manifest,
    `${JSON.stringify({ task: "1841-search-body-highlight", states }, null, 2)}\n`,
  );
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content: string): Promise<void> {
  await page.evaluate((c) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/Users/test/highlight.md", c, "highlight.md");
  }, content);
}

async function setMode(page: Page, mode: "preview" | "edit" | "source") {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m as "preview" | "edit" | "source");
  }, mode);
}

/** 正文 `.cm-search-hit` 节点数。 */
async function hitCount(page: Page): Promise<number> {
  return page.evaluate(
    () => document.querySelectorAll(".cm-search-hit").length,
  );
}

/** 正文 `.cm-search-hit` 的计算背景色（无节点时为 null）。 */
async function hitBackground(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".cm-search-hit");
    return el ? getComputedStyle(el).backgroundColor : null;
  });
}

/** 正文 `.cm-search-hit` 的计算底色与文字色（无节点时为 null）。 */
async function hitColors(
  page: Page,
): Promise<{ background: string; color: string } | null> {
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".cm-search-hit");
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { background: cs.backgroundColor, color: cs.color };
  });
}

/** 解析 rgb/rgba 字符串为 [r, g, b]；无法解析返回 null。 */
function parseRgb(v: string): [number, number, number] | null {
  const m = v.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** WCAG 对比度（与 doc-property-panel.spec.ts 同口径）。 */
function contrastRgb(a: string, b: string): number {
  const ca = parseRgb(a);
  const cb = parseRgb(b);
  if (!ca || !cb) throw new Error(`无法解析颜色 ${a} / ${b}`);
  const lum = (c: [number, number, number]) => {
    const ch = (x: number) => {
      const s = x / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]);
  };
  const l1 = lum(ca);
  const l2 = lum(cb);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** 经状态栏主题菜单切主题（与 doc-property-panel / app.spec 同一路径）。 */
async function switchTheme(page: Page, target: "light" | "dark"): Promise<void> {
  await revealStatusBar(page);
  await page.getByTestId("theme-entry").hover();
  await page.getByTestId(`theme-option-${target}`).click();
  await expect(page.locator("html")).toHaveClass(target === "dark" ? /dark/ : /^(?!.*dark).*$/);
}

/**
 * 含自带底色块内命中的文档（editor-surface-batch27 B.1）：围栏代码块（--app-sunken）、
 * 引用块（--reader-accent-soft）、行内代码（--reader-sunken）各一处命中。
 * 注：`> [!highlight]` 是 callout widget（Decoration.replace），widget 内文本不在
 * CM6 doc 区间、无法承载 Decoration.mark，故不用它覆盖「高亮块」；callout 内命中
 * 属 B.2/C.1 的区间契约范畴。
 */
const RICH_HIT_DOC = [
  "# 标题",
  "",
  "```ts",
  "const 命中 = 1;",
  "```",
  "",
  "> 引用命中正文",
  "",
  "行内 `命中` 代码",
].join("\n");

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page, DOC);
  await setMode(page, "edit");
});

test("#1841 编辑态：⌘F 输入重复词后正文全部命中持久高亮，清空 / 关闭即清除", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  const input = page.locator('[data-testid="search-float-input"]');
  await expect(input).toBeFocused();

  await input.fill("命中");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "3 处",
  );

  // 正文 3 处命中全部高亮，且背景非透明（真实可见）。
  await expect.poll(async () => hitCount(page)).toBe(3);
  expect(await hitBackground(page)).not.toBe("rgba(0, 0, 0, 0)");
  await recordState1841(page, "01-edit-all-hits");

  // 清空查询 → 正文高亮清除。
  await page.locator('[data-testid="search-float-clear"]').click();
  await expect.poll(async () => hitCount(page)).toBe(0);
  await recordState1841(page, "03-clear-query");

  // 再输入后关闭浮窗（Esc）→ 正文高亮清除。
  await input.fill("命中");
  await expect.poll(async () => hitCount(page)).toBe(3);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="search-float"]')).toBeHidden();
  await expect.poll(async () => hitCount(page)).toBe(0);
  await recordState1841(page, "04-close-cleared");
});

test("#1841 源码态：同一浮窗在源码态也高亮正文全部命中", async ({ page }) => {
  await page.keyboard.press("Meta+f");
  await page.locator('[data-testid="search-float-input"]').fill("命中");
  await expect.poll(async () => hitCount(page)).toBe(3);

  await setMode(page, "source");
  await expect.poll(async () => hitCount(page)).toBe(3);
  expect(await hitBackground(page)).not.toBe("rgba(0, 0, 0, 0)");
  await recordState1841(page, "02-source-all-hits");
});

test("#2023 B.1：自带底色块内命中为实底高对比（代码块 / 引用 / 行内代码）", async ({
  page,
}) => {
  await openDoc(page, RICH_HIT_DOC);
  await page.keyboard.press("Meta+f");
  await page.locator('[data-testid="search-float-input"]').fill("命中");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "3 处",
  );
  await expect.poll(async () => hitCount(page)).toBe(3);

  const colors = await hitColors(page);
  if (!colors) throw new Error("无命中节点");
  // 实底：背景 alpha 为 1（非 rgba 透明 / 非半透明浅底）。
  expect(colors.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(colors.background).toMatch(/^rgb\(/);
  // 文字与底色对比度 ≥ 4.5（design-system:§7.8）。
  const ratio = contrastRgb(colors.color, colors.background);
  expect(ratio).toBeGreaterThanOrEqual(4.5);
  await recordState1841(page, "05-b1-solid-hits");
});

test("#2023 B.1：亮 / 暗主题下块内命中实底且对比可辨", async ({ page }) => {
  await openDoc(page, RICH_HIT_DOC);
  await page.keyboard.press("Meta+f");
  await page.locator('[data-testid="search-float-input"]').fill("命中");
  await expect.poll(async () => hitCount(page)).toBe(3);

  for (const theme of ["light", "dark"] as const) {
    await switchTheme(page, theme);
    await expect(page.locator('[data-testid="search-float-input"]')).toBeVisible();

    const colors = await hitColors(page);
    if (!colors) throw new Error(`${theme} 无命中节点`);
    expect(colors.background).toMatch(/^rgb\(/);
    const ratio = contrastRgb(colors.color, colors.background);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  }
});

test("#2031：编辑↔预览回环后编辑态命中标记恢复（去重键含 mode/open）", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  const input = page.locator('[data-testid="search-float-input"]');
  await input.fill("命中");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "3 处",
  );
  await expect.poll(async () => hitCount(page)).toBe(3);

  // 切预览：编辑器装饰清除（防泄漏语义），预览态走 DOM 注入。
  // 注：预览 `<mark>` 复用 `cm-search-hit` 类，故编辑器节点须按 `.cm-editor` 作用域计数。
  await setMode(page, "preview");
  await expect(page.locator(".cm-editor .cm-search-hit")).toHaveCount(0);
  await expect(page.locator(".preview-content mark.cm-search-hit")).toHaveCount(3);

  // 切回编辑：标记必须恢复（#2031 回归点——旧去重键不含 mode，回环后不重派）。
  await setMode(page, "edit");
  await expect(page.locator(".cm-editor-container")).toBeVisible();
  await expect.poll(async () => hitCount(page)).toBe(3);
  const colors = await hitColors(page);
  if (!colors) throw new Error("回环后无命中节点");
  expect(colors.background).toMatch(/^rgb\(/);

  // 关浮窗 → 重开同查询：标记恢复。
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="search-float"]')).toBeHidden();
  await expect.poll(async () => hitCount(page)).toBe(0);

  await page.keyboard.press("Meta+f");
  await expect(input).toHaveValue("");
  await input.fill("命中");
  await expect.poll(async () => hitCount(page)).toBe(3);
  expect(await hitBackground(page)).not.toBe("rgba(0, 0, 0, 0)");
});
