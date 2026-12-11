import { mkdirSync } from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";

/**
 * #1653 ticket 1.1：阅读态纯高亮与编辑态同貌。
 *
 * - `> [!highlight]`：四边 1px 细边、4px 圆角、强荧光底；emoji 内联在
 *   正文首行前，换行缩进对齐到文字（悬挂缩进）；不印「纯高亮」。
 * - `> [!NOTE]`（空标题）：不补默认名「注释」，只留空标题槽（图标由 per-type
 *   ::before glyph 提供）。
 */

/** 证据截图落 `.artifacts/2451/`，由 `scripts/cw-evidence.sh record-state` 汇总。 */
const ART = path.resolve(process.cwd(), ".artifacts/2451");

test.beforeAll(() => {
  mkdirSync(ART, { recursive: true });
});

async function shot(page: Page, state: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${state}.png`) });
}

interface BridgeState {
  setEditorMode: (mode: string) => void;
}

interface BridgeWindow extends Window {
  __biaoyue_openFile__: (
    path: string,
    content: string,
    title: string,
  ) => boolean;
  __biaoyue_store__: { getState: () => BridgeState };
}

const DOC = [
  "> [!highlight]",
  "> 第一行文字",
  "> 第二行文字",
  "",
  "> [!NOTE]",
  "> 正文",
  "",
].join("\n");

async function openDoc(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_openFile__("/tmp/callout-mark-preview.md", body, "doc.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function switchToPreview(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
}

test("阅读态纯高亮：四边 1px / 4px 圆角 / emoji 内联", async ({
  page,
}) => {
  await openDoc(page);
  await switchToPreview(page);

  const mark = page.locator(".preview-content .callout.callout-mark").first();
  await expect(mark).toBeVisible();

  const styles = await mark.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      left: cs.borderInlineStartWidth,
      top: cs.borderTopWidth,
      right: cs.borderInlineEndWidth,
      bottom: cs.borderBottomWidth,
      radius: cs.borderRadius,
    };
  });
  expect(styles.left).toBe("1px");
  expect(styles.top).toBe("1px");
  expect(styles.right).toBe("1px");
  expect(styles.bottom).toBe("1px");
  expect(styles.radius).toBe("4px");

  // 纯高亮四边都有 1px 边、不建标题槽、不印「纯高亮」。
  await expect(mark.locator(".callout-title")).toHaveCount(0);
  await expect(mark).not.toContainText("纯高亮");

  // emoji 内联在正文首行前。
  const icon = mark.locator(".callout-mark-icon").first();
  await expect(icon).toBeVisible();
  await expect(icon).toHaveText("🖍️");

  // 悬挂缩进：emoji 与正文同属 grid，正文左缘在 emoji 右缘之后。
  const geometry = await mark.evaluate((el) => {
    const iconEl = el.querySelector<HTMLElement>(".callout-mark-icon");
    const bodyEl = el.querySelector<HTMLElement>(".callout-mark-body");
    if (!iconEl || !bodyEl) return null;
    const iconRect = iconEl.getBoundingClientRect();
    const bodyRect = bodyEl.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      display: cs.display,
      iconRight: iconRect.right,
      bodyLeft: bodyRect.left,
      sameParent: iconEl.parentElement === bodyEl.parentElement,
    };
  });
  expect(geometry).not.toBeNull();
  expect(geometry!.display).toBe("grid");
  expect(geometry!.sameParent).toBe(true);
  expect(geometry!.bodyLeft).toBeGreaterThan(geometry!.iconRight);

  await shot(page, "01-highlight-default-glyph");
});

test("空标题标注块不补默认名，只留空标题槽", async ({ page }) => {
  await openDoc(page);
  await switchToPreview(page);

  const note = page
    .locator('.preview-content .callout[data-callout="note"]')
    .first();
  await expect(note).toBeVisible();
  const title = note.locator(".callout-title").first();
  await expect(title).toBeVisible();
  expect((await title.textContent()) ?? "").toBe("");
  await expect(note).not.toContainText("注释");
  await expect(page.locator(".preview-content")).not.toContainText("注释");
});

const ANNOTATION_TYPES = [
  "note",
  "info",
  "abstract",
  "todo",
  "tip",
  "success",
  "question",
  "warning",
  "failure",
  "danger",
  "bug",
  "example",
  "quote",
] as const;

/** 13 类语义标注，每类一个不同 emoji；另加一个无 emoji= 的 note 与纯高亮。 */
const EMOJI_DOC = [
  ...ANNOTATION_TYPES.map(
    (type, i) => `> [!${type.toUpperCase()}]{emoji=${["📌", "👍", "🔴", "🎯", "🚀", "🧠", "🔥", "📎", "🌟", "😄", "🙌", "🚨", "💬"][i]}} 标题${i}`,
  ),
  "> [!NOTE] 默认块",
  "> [!highlight]",
  "> 高亮正文",
  "",
].join("\n");

async function openEmojiDoc(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_openFile__("/tmp/callout-emoji-preview.md", body, "doc.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
  }, EMOJI_DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

test("13 类标注预览态显示所选 emoji，抑制 per-type glyph", async ({
  page,
}) => {
  await openEmojiDoc(page);
  await switchToPreview(page);

  const chosen = ["📌", "👍", "🔴", "🎯", "🚀", "🧠", "🔥", "📎", "🌟", "😄", "🙌", "🚨", "💬"];

  for (let i = 0; i < ANNOTATION_TYPES.length; i += 1) {
    const type = ANNOTATION_TYPES[i];
    const card = page.locator(`.preview-content .callout[data-callout="${type}"]`).first();
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute("data-callout-custom-emoji", "");

    const emoji = card.locator(".callout-title-emoji");
    await expect(emoji).toHaveText(chosen[i]);

    const before = await card
      .locator(".callout-title")
      .evaluate((el) => getComputedStyle(el, "::before").content);
    expect(before).toBe("none");
  }

  // 无 emoji= 的块：无自定义属性，per-type glyph 保留。
  const defaults = page.locator('.preview-content .callout[data-callout="note"]');
  await expect(defaults).toHaveCount(2);
  const plain = defaults.last();
  await expect(plain).not.toHaveAttribute("data-callout-custom-emoji", "");
  await expect(plain.locator(".callout-title-emoji")).toHaveCount(0);
  const plainBefore = await plain
    .locator(".callout-title")
    .evaluate((el) => getComputedStyle(el, "::before").content);
  expect(plainBefore).toBe('"ⓘ"');

  // 纯高亮不受影响：仍显示默认 emoji、无标题栏。
  const mark = page.locator(".preview-content .callout.callout-mark").first();
  await expect(mark).toBeVisible();
  await expect(mark).not.toHaveAttribute("data-callout-custom-emoji", "");
  await expect(mark.locator(".callout-title")).toHaveCount(0);
  await expect(mark.locator(".callout-mark-icon")).toHaveText("🖍️");

  await shot(page, "02-thirteen-types-custom-emoji");
});

test("编辑态改过的 emoji 在预览态可见，恢复默认后回到 🖍️", async ({
  page,
}) => {
  await openDoc(page);

  const card = page.locator(".cm-callout").first();
  await expect(card).toHaveAttribute("data-callout-emoji", "🖍️");

  await card.locator(".cm-callout-icon").click();
  const options = page.locator('[data-testid="cm-callout-emoji-option"]');
  await expect(options.first()).toBeVisible({ timeout: 2000 });
  const count = await options.count();
  let picked = "";
  for (let i = 0; i < count; i += 1) {
    const emoji = await options.nth(i).getAttribute("data-emoji");
    if (emoji && emoji !== "🖍️") {
      picked = emoji;
      await options.nth(i).click();
      break;
    }
  }
  expect(picked).not.toBe("");
  await expect(card).toHaveAttribute("data-callout-emoji", picked);

  await shot(page, "03-edit-mode-custom-emoji");

  await switchToPreview(page);
  const mark = page.locator(".preview-content .callout-mark").first();
  await expect(mark.locator(".callout-mark-icon")).toHaveText(picked);
  await expect(mark).toHaveAttribute("data-callout-emoji", picked);

  await shot(page, "04-preview-parity-custom-emoji");

  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });

  const cardAgain = page.locator(".cm-callout").first();
  await cardAgain.locator(".cm-callout-icon").click();
  await page
    .locator('[data-testid="cm-callout-emoji-reset"]')
    .click({ timeout: 2000 });

  await switchToPreview(page);
  const markAfter = page.locator(".preview-content .callout-mark").first();
  await expect(markAfter.locator(".callout-mark-icon")).toHaveText("🖍️");
  await expect(
    page.locator(".preview-content .callout-mark .callout-title"),
  ).toHaveCount(0);
});
