import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DAZUKA_PATH =
  "/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw";

const ELLIPSE_ID = "hidden_start";
const ELLIPSE_TEXT_ID = "kOMXG6gO";
const DIAMOND_ID = "hidden_decision";
const DIAMOND_TEXT_ID = "35FDhyJh";

async function openFile(page: Page, filePath: string) {
  await page.evaluate((p) => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (path: string, content: string, title: string) => void;
      }
    ).__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
  }, filePath);
  await page.waitForTimeout(300);
}

async function diskText(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_disk__?: string | null })
        .__biaoyue_excalidraw_disk__ ?? null,
  );
}

function sceneOf(text: string) {
  return JSON.parse(text) as { elements: Array<Record<string, unknown>> };
}

function readEditorAppState(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector(
      ".excalidraw canvas.interactive",
    ) as HTMLCanvasElement | null;
    if (!canvas) return null;
    const key = Object.keys(canvas).find(
      (k) =>
        k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance"),
    );
    if (!key) return null;
    let fiber = (canvas as unknown as Record<string, unknown>)[key] as
      | Record<string, unknown>
      | undefined;
    for (let i = 0; fiber && i < 80; i++) {
      const stateNode = fiber.stateNode as
        | Record<string, unknown>
        | undefined;
      const state = stateNode?.state as Record<string, unknown> | undefined;
      if (state && typeof state.zoom === "object" && "scrollX" in state) {
        return {
          scrollX: state.scrollX as number,
          scrollY: state.scrollY as number,
          zoom: (state.zoom as { value: number }).value,
        };
      }
      fiber = fiber.return as Record<string, unknown> | undefined;
    }
    return null;
  });
}

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas.first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(900);
  return canvas.first();
}

function toScreen(
  box: { x: number; y: number },
  appState: { scrollX: number; scrollY: number; zoom: number },
  sx: number,
  sy: number,
) {
  return {
    x: box.x + (sx + appState.scrollX) * appState.zoom,
    y: box.y + (sy + appState.scrollY) * appState.zoom,
  };
}

function centerOffset(
  container: Record<string, unknown>,
  text: Record<string, unknown>,
) {
  const cx = Number(container.x) + Number(container.width) / 2;
  const cy = Number(container.y) + Number(container.height) / 2;
  const tx = Number(text.x) + Number(text.width) / 2;
  const ty = Number(text.y) + Number(text.height) / 2;
  return { dx: tx - cx, dy: ty - cy };
}

async function dblclickContainerCenter(
  page: Page,
  box: { x: number; y: number },
  appState: { scrollX: number; scrollY: number; zoom: number },
  container: Record<string, unknown>,
) {
  const p = toScreen(
    box,
    appState,
    Number(container.x) + Number(container.width) / 2,
    Number(container.y) + Number(container.height) / 2,
  );
  await page.mouse.dblclick(p.x, p.y);
  await expect(page.locator(".excalidraw-wysiwyg")).toHaveCount(1);
}

async function wysiwygCenter(page: Page) {
  return page.evaluate(() => {
    const ta = document.querySelector(
      "textarea.excalidraw-wysiwyg",
    ) as HTMLTextAreaElement | null;
    if (!ta) return null;
    const r = ta.getBoundingClientRect();
    return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
  });
}

test("椭圆 / 菱形双击文字居中：偏移 ≤2px、单行、100x50、保存往返保持（A-6.1 A-6.2）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  const disk = readFileSync(DAZUKA_PATH, "utf8");
  const scene = sceneOf(disk);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(disk)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/dazuka.excalidraw");

  const canvas = await enterEdit(page);
  const box = (await canvas.boundingBox())!;
  const appState = (await readEditorAppState(page))!;

  for (const [label, containerId, textId] of [
    ["椭圆", ELLIPSE_ID, ELLIPSE_TEXT_ID],
    ["菱形", DIAMOND_ID, DIAMOND_TEXT_ID],
  ] as const) {
    const container = sceneOf((await diskText(page))!).elements.find(
      (e) => e.id === containerId,
    )!;
    const text = sceneOf((await diskText(page))!).elements.find(
      (e) => e.id === textId,
    )!;
    expect([container.width, container.height]).toEqual([100, 50]);

    await dblclickContainerCenter(page, box, appState, container);

    const wys = await wysiwygCenter(page);
    expect(wys).not.toBeNull();
    const containerScreen = toScreen(
      box,
      appState,
      Number(container.x) + Number(container.width) / 2,
      Number(container.y) + Number(container.height) / 2,
    );
    expect(Math.abs(wys!.cx - containerScreen.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(wys!.cy - containerScreen.y)).toBeLessThanOrEqual(2);

    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    await page.getByTestId("excalidraw-save").click();
    await expect
      .poll(async () => (await diskText(page)) !== disk, { timeout: 5000 })
      .toBe(true);

    const saved = sceneOf((await diskText(page))!);
    const savedContainer = saved.elements.find((e) => e.id === containerId)!;
    const savedText = saved.elements.find((e) => e.id === textId)!;
    expect([savedContainer.width, savedContainer.height]).toEqual([100, 50]);
    expect(String(savedText.text)).not.toContain("\n");
    const offset = centerOffset(savedContainer, savedText);
    expect(Math.abs(offset.dx)).toBeLessThanOrEqual(2);
    expect(Math.abs(offset.dy)).toBeLessThanOrEqual(2);
  }

  expect(consoleErrors).toEqual([]);
});
