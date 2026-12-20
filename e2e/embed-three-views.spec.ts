import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

const OUT = ".artifacts/1512";
mkdirSync(OUT, { recursive: true });

interface BW extends Window {
  __biaoyue_openFile__: (p: string, c: string, t: string) => boolean;
  __biaoyue_store__: { getState: () => { setEditorMode: (m: string) => void } };
}

const MD_PATH = "/tmp/e3v/assets/note.md";
const MD_CONTENT = "# 内嵌标题\n\n正文内容。\n\n" + "占位\n\n".repeat(20);

async function setup(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(
    ({ mdPath, mdContent }) => {
      const internals = (window as unknown as Record<string, any>)
        .__TAURI_INTERNALS__;
      const original = internals.invoke;
      internals.invoke = function (cmd: string, args: Record<string, unknown>) {
        if (cmd === "open_file_direct" && args?.path === mdPath) {
          return Promise.resolve({
            content: mdContent,
            path: mdPath,
            file_size: mdContent.length,
          });
        }
        return original.call(this, cmd, args);
      };
    },
    { mdPath: MD_PATH, mdContent: MD_CONTENT },
  );
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ({ mdPath }) => {
      const w = window as unknown as BW;
      w.__biaoyue_openFile__(
        "/tmp/e3v/doc.md",
        `![note](assets/note.md)\n`,
        "doc.md",
      );
      w.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { mdPath: MD_PATH },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

function tabCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      Object.keys(
        (window as unknown as Record<string, any>).__biaoyue_store__.getState()
          .tabs,
      ).length,
  );
}

test("文本视图单击文件名只选中，双击打开；面板三图标可切换三视图", async ({
  page,
}) => {
  await setup(page);
  const widget = page.locator('.cm-embed-widget[data-embed-kind="md"]');
  await expect(widget).toBeVisible();
  await expect(widget).toHaveAttribute("data-embed-state", "embed");

  await widget.click();
  const before = await tabCount(page);

  // 文本视图：第一个图标（state=card）只显示文件名头，不显示正文。
  await page.locator('[data-testid="embed-panel-state-card"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "card");
  await expect(widget.locator(".cm-embed-name")).toBeVisible();
  await expect(widget.locator(".cm-embed-body")).toBeHidden();
  await page.screenshot({ path: `${OUT}/01-text-selected.png` });

  await page.mouse.click(8, 8);
  await page.waitForTimeout(200);

  await widget.locator(".cm-embed-name-text").click();
  await page.waitForTimeout(400);
  expect(await tabCount(page)).toBe(before);
  await expect(widget).toHaveAttribute("data-embed-state", "card");
  await page.screenshot({ path: `${OUT}/02-click-no-open.png` });

  // 双击文件名才打开文档（单击始终只是选中态）。
  await widget.locator(".cm-embed-name-text").dblclick();
  await expect.poll(() => tabCount(page)).toBe(before + 1);
  await page.screenshot({ path: `${OUT}/03-dblclick-open.png` });
});

test("三视图形态可区分：文本=文件名，卡片=文件卡头，预览=全尺寸正文", async ({
  page,
}) => {
  await setup(page);
  const widget = page.locator('.cm-embed-widget[data-embed-kind="md"]');
  await widget.click();

  // 文本视图：只显示文件名/文件头，隐藏正文。
  await page.locator('[data-testid="embed-panel-state-card"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "card");
  await expect(widget.locator(".cm-embed-name")).toBeVisible();
  await expect(widget.locator(".cm-embed-body")).toBeHidden();
  await page.screenshot({ path: `${OUT}/04-text-view.png` });

  // 卡片视图：只显示文件卡头，不显示预览正文。
  await page.locator('[data-testid="embed-panel-state-preview"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "preview");
  await expect(widget.locator(".cm-embed-name")).toBeVisible();
  await expect(widget.locator(".cm-embed-body")).toBeHidden();
  const bodyH = await widget
    .locator(".cm-embed-body")
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(bodyH).toBe(0);
  await page.screenshot({ path: `${OUT}/05-card-view.png` });

  // 预览视图：全尺寸正文，不显示文件头。
  await page.locator('[data-testid="embed-panel-state-embed"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "embed");
  await expect(widget.locator(".cm-embed-name")).toBeHidden();
  await expect(widget.locator(".cm-embed-body")).toBeVisible();
  await page.screenshot({ path: `${OUT}/06-preview-view.png` });
});
