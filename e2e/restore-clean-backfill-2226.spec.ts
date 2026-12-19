import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { switchPaneToEdit } from "./helpers/pane-mode";

/**
 * #2226 重启恢复回填干净语义。
 *
 * 走 e2e/mocks/tauri-mock.js：initScript 往 load_config 注入一份含
 * markdown / video / pdf 的 paneLayout（模拟「上次会话保存的布局」），
 * open_file_direct 按路径返回内容。断言重启恢复后：
 *  - 三类页签的蓝点节点数严格为 0（视频 / PDF 永不跑 CM6，蓝点只可能来自恢复回填）；
 *  - 对恢复后的 markdown 页签键入一次，蓝点出现（键入置脏未被误伤）。
 *
 * 蓝点选择器与 TabBar.tsx:784 的渲染条件同源：`tab.dirty` 为真时才渲染
 * `bg-blue-500` 圆点。断言落在「可见的蓝点节点数」上，不停在「页签存在」。
 */

const APP_URL = "/";
const ART = path.resolve(process.cwd(), ".artifacts/2226");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

const PATH_MD = "/tmp/2226/note.md";
const PATH_VIDEO = "/tmp/2226/clip.mp4";
const PATH_PDF = "/tmp/2226/report.pdf";

const DOC_MD = "# 笔记\n\n重启前写下的正文。\n";

/** 单格布局，含 markdown / video / pdf 三类页签；聚焦 markdown。 */
const PANE_LAYOUT = {
  version: 1,
  focusedId: "main",
  root: {
    type: "leaf",
    id: "main",
    tabs: [PATH_MD, PATH_VIDEO, PATH_PDF],
    activePath: PATH_MD,
    editorMode: "preview",
  },
};

/** 蓝点节点：TabBar 在 tab.dirty 时渲染的蓝色圆点。 */
const DOT_SELECTOR = "[data-tab-id] span.bg-blue-500";

async function shot(
  target: Page,
  name: string,
  assertion: "passed" | "failed",
): Promise<void> {
  const file = path.join(ART, `${name}.png`);
  await target.screenshot({ path: file });
  execFileSync(
    EVIDENCE,
    [
      "record-state",
      ART,
      "--state",
      name,
      "--screenshot",
      file,
      "--assertion",
      assertion,
    ],
    { stdio: "ignore" },
  );
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke?: (cmd: string, args?: unknown) => unknown;
      };
    };
    const internals = w.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") return;
    const orig = internals.invoke;
    internals.invoke = (cmd: string, args?: unknown) => {
      if (cmd === "load_config") {
        const res = orig(cmd, args) as Record<string, unknown>;
        return {
          ...res,
          paneLayout: localStorage.getItem("__pane_layout_2226"),
        };
      }
      if (cmd === "open_file_direct") {
        const p = (args as { path?: string } | undefined)?.path;
        const docs: Record<string, string> = {
          "/tmp/2226/note.md": String(
            localStorage.getItem("__doc_md_2226") ?? "",
          ),
          // 视频 / PDF 是二进制：open_file_direct 返回空内容（与真机 is_binary_extension 一致）。
          "/tmp/2226/clip.mp4": "",
          "/tmp/2226/report.pdf": "",
        };
        const content = docs[p ?? ""];
        if (content === undefined) {
          return Promise.reject(new Error("mock ENOENT: " + p));
        }
        return Promise.resolve({ content, path: p, file_size: content.length });
      }
      return orig(cmd, args);
    };
  });
  await page.addInitScript((layout: string) => {
    localStorage.setItem("__pane_layout_2226", layout);
  }, JSON.stringify(PANE_LAYOUT));
  await page.addInitScript((doc: string) => {
    localStorage.setItem("__doc_md_2226", doc);
  }, DOC_MD);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

/** 页签条上的页签数（恢复后应含三类）。 */
function tabCount(page: Page): Promise<number> {
  return page.locator("[data-tab-id]").count();
}

function dotCount(page: Page): Promise<number> {
  return page.locator(DOT_SELECTOR).count();
}

function storeTab(page: Page, tabPath: string) {
  return page.evaluate((p) => {
    const s = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { path: string; dirty: boolean }>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const tab = Object.values(s.tabs).find((t) => t.path === p);
    return tab ? { dirty: tab.dirty } : null;
  }, tabPath);
}

test("重启恢复：三类页签零蓝点，键入后蓝点出现", async ({ page }) => {
  mkdirSync(ART, { recursive: true });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await boot(page);

  // 恢复后的页签全部上屏（内容回填完成）。
  await expect(page.locator("[data-tab-id]")).toHaveCount(3, {
    timeout: 10000,
  });
  await expect(page.locator(".preview-prose").first()).not.toBeEmpty({
    timeout: 10000,
  });

  // 关键断言：恢复出的页签（含视频 / PDF）不带蓝点。
  expect(await dotCount(page)).toBe(0);
  expect(await storeTab(page, PATH_MD)).toMatchObject({ dirty: false });
  expect(await storeTab(page, PATH_VIDEO)).toMatchObject({ dirty: false });
  expect(await storeTab(page, PATH_PDF)).toMatchObject({ dirty: false });

  await shot(page, "01-restored-no-dot", "passed");

  // 对恢复后的 markdown 页签键入一次：蓝点出现（键入置脏未被误伤）。
  const mdTab = page.locator(`[data-tab-id][aria-label="note.md"]`);
  await mdTab.click();
  await switchPaneToEdit(page);
  await expect(
    page.locator('[data-testid="pane-menu-button"]').first(),
  ).toHaveAttribute("data-mode", "edit");

  const cm = page.locator(".cm-content").first();
  await expect(cm).toContainText("重启前写下的正文");
  await cm.click();
  await page.keyboard.press("End");
  await page.keyboard.type("新一行");

  await expect(page.locator(DOT_SELECTOR)).toHaveCount(1, { timeout: 5000 });
  expect(await storeTab(page, PATH_MD)).toMatchObject({ dirty: true });
  await shot(page, "02-after-typing-dot", "passed");

  // 关闭脏页签后重开同一路径：恢复回填再次把它带回干净态（无残留脏标志）。
  const mdTabId = await mdTab.getAttribute("data-tab-id");
  const mdTabNode = page.locator(`[data-tab-id="${mdTabId}"]`);
  await mdTabNode.hover();
  await mdTabNode.locator('button[title="关闭 (Cmd+W)"]').click();
  await expect(page.locator("[data-tab-id]")).toHaveCount(2, { timeout: 5000 });
  await page.evaluate(
    ([p, doc]) => {
      const w = window as unknown as {
        __biaoyue_openFile__: (
          path: string,
          content: string,
          title: string,
        ) => void;
      };
      w.__biaoyue_openFile__(p, doc, "note.md");
    },
    [PATH_MD, DOC_MD],
  );
  await expect(page.locator("[data-tab-id]")).toHaveCount(3, { timeout: 5000 });
  await expect(page.locator(DOT_SELECTOR)).toHaveCount(0, { timeout: 5000 });
  expect(await storeTab(page, PATH_MD)).toMatchObject({ dirty: false });
  await shot(page, "04-reopen-clean-again", "passed");

  expect(pageErrors).toEqual([]);
});

test("重启恢复：视频 / PDF 页签蓝点为零（不依赖 markdown 内容）", async ({
  page,
}) => {
  mkdirSync(ART, { recursive: true });
  await boot(page);

  await expect(page.locator("[data-tab-id]")).toHaveCount(3, {
    timeout: 10000,
  });

  // 逐个切到视频 / PDF，确认它们的蓝点在各自可见时也是 0。
  for (const name of ["clip.mp4", "report.pdf"]) {
    await page.locator(`[data-tab-id][aria-label="${name}"]`).click();
    await expect(page.locator(DOT_SELECTOR)).toHaveCount(0, { timeout: 5000 });
  }
  await shot(page, "03-media-tabs-no-dot", "passed");
});
