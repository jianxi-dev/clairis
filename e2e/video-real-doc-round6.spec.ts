import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * 真机文档回归（round-6 用户报告文件）。
 *
 * 文档在 /Users/mason/Desktop/中汽系统搭建情况对称1110.repaired.md，第 50 行是
 * 一个 `{width=738}` 的 mp4（中文 + 破折号 + 空格文件名，56MB）。mock 下用
 * tiny.mp4 替换 media:// 源，只验证交互，不验证真实解码。
 *
 * 仅在文件存在时运行；缺失则跳过（CI 无此文件）。
 */

const REAL_DOC = "/Users/mason/Desktop/中汽系统搭建情况对称1110.repaired.md";
const HAS_DOC = (() => {
  try {
    readFileSync(REAL_DOC);
    return true;
  } catch {
    return false;
  }
})();

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((b64) => {
    const DATA = `data:video/mp4;base64,${b64}`;
    const proto = HTMLMediaElement.prototype as unknown as Record<
      string,
      unknown
    >;
    const desc = Object.getOwnPropertyDescriptor(proto, "src");
    if (!desc?.get || !desc.set) return;
    Object.defineProperty(proto, "src", {
      configurable: true,
      get: desc.get,
      set(this: HTMLMediaElement, value: string) {
        const next =
          typeof value === "string" &&
          (value.startsWith("media://") || value.startsWith("asset:"))
            ? DATA
            : value;
        desc.set?.call(this, next);
      },
    });
    const origSet = proto.setAttribute as (
      this: Element,
      name: string,
      value: string,
    ) => void;
    proto.setAttribute = function (name: string, value: string) {
      if (
        name === "src" &&
        typeof value === "string" &&
        (value.startsWith("media://") || value.startsWith("asset:"))
      ) {
        value = DATA;
      }
      origSet.call(this, name, value);
    } as typeof proto.setAttribute;
  }, TINY_MP4);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

test.skip(!HAS_DOC, "真机文档不存在（CI 环境）");

test("[round6][real-doc] 真机文档：滚动同步 + 选中 + 右侧命中", async ({
  page,
}) => {
  await boot(page);
  const content = readFileSync(REAL_DOC, "utf8");
  await page.evaluate(
    ({ docPath, c }) => {
      const st = (window as unknown as Record<string, any>).__biaoyue_store__.getState();
      st.openFile(docPath, c, "中汽系统搭建情况对称1110.repaired.md");
      st.setEditorMode("edit");
    },
    { docPath: REAL_DOC, c: content },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });

  // 滚到视频行（CM6 虚拟化：目标行初始不在 DOM，用 view API 定位）。
  const videoLine = await page.evaluate(() => {
    const view = (
      document.querySelector(".cm-content") as unknown as {
        cmTile: {
          view: {
            state: {
              doc: { toString(): string; lineAt(f: number): { from: number } };
            };
            lineBlockAt(f: number): { top: number };
            scrollDOM: HTMLElement;
          };
        };
      }
    ).cmTile.view;
    const text = view.state.doc.toString();
    const idx = text.indexOf(".mp4");
    if (idx < 0) return null;
    const from = view.state.doc.lineAt(idx).from;
    const top = view.lineBlockAt(from).top;
    view.scrollDOM.scrollTop = Math.max(
      0,
      top - view.scrollDOM.clientHeight / 2,
    );
    return { idx, from };
  });
  expect(videoLine).not.toBeNull();
  await page.waitForTimeout(900);

  const slot = page.locator('.cm-media-widget[data-media-kind="video"]');
  await expect(slot).toHaveCount(1);
  await expect(slot).toHaveAttribute("data-width", "738");
  const box = (await slot.boundingBox())!;
  expect(box.width).toBeGreaterThan(700);

  // 滚动同步：连续滚动逐帧 |Δ| ≤ 1px。
  const scroller = page.locator(".cm-scroller");
  const sb = (await scroller.boundingBox())!;
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  const deltas: number[] = [];
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(20);
    const d = await page.evaluate(() => {
      const s = document.querySelector<HTMLElement>(
        '.cm-media-widget[data-media-kind="video"]',
      );
      const h = document.querySelector<HTMLElement>("[data-media-pane]");
      if (!s || !h || h.style.left === "-99999px") return null;
      const sr = s.getBoundingClientRect();
      const hr = h.getBoundingClientRect();
      if (sr.width === 0 || hr.width === 0) return null;
      return Math.max(Math.abs(hr.left - sr.left), Math.abs(hr.top - sr.top));
    });
    if (d !== null) deltas.push(d);
  }
  console.log("[round6 real-doc scroll]", JSON.stringify(deltas));
  expect(deltas.length).toBeGreaterThan(3);
  for (const d of deltas) expect(d).toBeLessThanOrEqual(1);

  // 滚回视频行再交互（滚动采样已把块带出视口）。
  await page.evaluate(
    ({ from }) => {
      const view = (
        document.querySelector(".cm-content") as unknown as {
          cmTile: {
            view: {
              lineBlockAt(f: number): { top: number };
              scrollDOM: HTMLElement;
            };
          };
        }
      ).cmTile.view;
      view.scrollDOM.scrollTop = Math.max(
        0,
        view.lineBlockAt(from).top - view.scrollDOM.clientHeight / 2,
      );
    },
    { from: videoLine.from },
  );
  await page.waitForTimeout(700);
  const boxAfter = (await slot.boundingBox())!;

  // 选中。
  await page.mouse.click(boxAfter.x + boxAfter.width / 2, boxAfter.y + boxAfter.height / 2);
  await page.waitForTimeout(300);
  await expect(slot).toHaveAttribute("data-selected", "true");
  await expect(page.locator(".cm-media-resize-layer .cm-image-handle")).toHaveCount(
    8,
  );

  // 右侧命中。
  await page.mouse.click(boxAfter.x + boxAfter.width + 12, boxAfter.y + 20);
  await page.waitForTimeout(250);
  await expect(slot).toHaveAttribute("data-selected", "true");
});
