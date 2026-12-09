import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * #2078 启动渐进恢复：分栏树 + 页签骨架先上屏，文件内容异步逐格填充。
 *
 * 走 e2e/mocks/tauri-mock.js：initScript 把一份三格 paneLayout 注入
 * load_config 的返回（模拟「上次会话保存的布局」），open_file_direct 按路径
 * 返回三篇真实文档。断言启动后：三格可见、全部页签存在、每格预览最终有正文、
 * 无 pageerror。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC_A = readFileSync(
  "docs/research/competitors/quiet-md/home-theme-menu.md",
  "utf8",
);
const DOC_B = readFileSync(
  "docs/research/competitors/quiet-md/editor-core.md",
  "utf8",
);
const DOC_C = readFileSync(
  "docs/research/competitors/quiet-md/00-overview.md",
  "utf8",
);

const PATH_A = "/tmp/2078/a.md";
const PATH_B = "/tmp/2078/b.md";
const PATH_C = "/tmp/2078/c.md";

/** 三格布局：main(左) | branch(row) → pane-a / pane-b；聚焦 pane-b。 */
const PANE_LAYOUT = {
  version: 1,
  focusedId: "pane-b",
  root: {
    type: "node",
    id: "branch-root",
    dir: "row",
    ratio: 0.5,
    children: [
      {
        type: "leaf",
        id: "main",
        tabs: [PATH_A],
        activePath: PATH_A,
        editorMode: "preview",
      },
      {
        type: "node",
        id: "branch-inner",
        dir: "col",
        ratio: 0.5,
        children: [
          {
            type: "leaf",
            id: "pane-a",
            tabs: [PATH_B],
            activePath: PATH_B,
            editorMode: "preview",
          },
          {
            type: "leaf",
            id: "pane-b",
            tabs: [PATH_C],
            activePath: PATH_C,
            editorMode: "preview",
          },
        ],
      },
    ],
  },
};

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
          paneLayout: localStorage.getItem("__pane_layout_2078"),
        };
      }
      if (cmd === "open_file_direct") {
        const path = (args as { path?: string } | undefined)?.path;
        const docs: Record<string, string> = {
          "/tmp/2078/a.md": String(localStorage.getItem("__doc_a_2078") ?? ""),
          "/tmp/2078/b.md": String(localStorage.getItem("__doc_b_2078") ?? ""),
          "/tmp/2078/c.md": String(localStorage.getItem("__doc_c_2078") ?? ""),
        };
        const content = docs[path ?? ""];
        if (content === undefined || content === null) {
          return Promise.reject(new Error("mock ENOENT: " + path));
        }
        return Promise.resolve({ content, path, file_size: content.length });
      }
      return orig(cmd, args);
    };
  });
  await page.addInitScript((layout: string) => {
    localStorage.setItem("__pane_layout_2078", layout);
  }, JSON.stringify(PANE_LAYOUT));
  await page.addInitScript(
    ([a, b, c]: [string, string, string]) => {
      localStorage.setItem("__doc_a_2078", a);
      localStorage.setItem("__doc_b_2078", b);
      localStorage.setItem("__doc_c_2078", c);
    },
    [DOC_A, DOC_B, DOC_C],
  );
  await page.goto(APP_URL, { waitUntil: "networkidle" });
}

function paneIds(page: Page): Promise<string[]> {
  return page
    .locator("[data-pane-id]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-pane-id") ?? ""));
}

test("启动恢复：三格 + 全部页签上屏，内容逐格填充，无 pageerror", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  await boot(page);

  await expect(page.locator('[data-testid="pane-header"]')).toHaveCount(3, {
    timeout: 10000,
  });
  expect(await paneIds(page)).toEqual(["main", "pane-a", "pane-b"]);

  const tabs = page.locator("[role='tab']");
  await expect(tabs).toHaveCount(3, { timeout: 10000 });
  // 页签名 = frontmatter title + 原扩展名（#2302 四路同步，PR #2325）：恢复回填是
  // 外部内容灌入，DocPropertyBar 的 title 同步 effect 会把页签名改成文档标题。
  // 三篇 mock 文档的 frontmatter title 分别是 home-theme-menu / editor-core /
  // 00-overview，路径 a/b/c.md 只是 mock 的磁盘占位，不再决定页签名。
  await expect(tabs.nth(0)).toHaveAttribute("aria-label", "home-theme-menu.md");
  await expect(tabs.nth(1)).toHaveAttribute("aria-label", "editor-core.md");
  await expect(tabs.nth(2)).toHaveAttribute("aria-label", "00-overview.md");

  const prose = page.locator(".preview-prose");
  await expect(prose).toHaveCount(3, { timeout: 10000 });
  await expect(prose.nth(0)).not.toBeEmpty({ timeout: 10000 });
  await expect(prose.nth(1)).not.toBeEmpty({ timeout: 10000 });
  await expect(prose.nth(2)).not.toBeEmpty({ timeout: 10000 });

  expect(pageErrors).toEqual([]);
});
