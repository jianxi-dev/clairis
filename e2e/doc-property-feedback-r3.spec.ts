import { mkdirSync } from "node:fs";
import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * 文档属性三项反馈（2026-12-13 第三轮）：
 *  1. 新建文档光标落在属性块下方正文起点（可见插入点），可直接输入。
 *  2. 托管日期前的锁图标去除，日期仍只读。
 *  3. 「更多 / 从模版复制」菜单指针滑走消失；二级菜单不与父菜单重叠。
 *
 * 断言落到真实渲染的 DOM 几何、选区与文档内容，不停留在「元素存在」。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const SHOT_DIR = ".artifacts/docprop-r3";

const DOC = `---
title: 当前文档
note: 旧备注
created: 2026-11-14
updated: 2026-11-15T10:00:00
---

# 正文
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  content = DOC,
  path = "/Users/test/docprop-r3.md",
): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "docprop-r3.md");
    },
    { path, content },
  );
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

function panel(page: Page): Locator {
  return page.locator('[data-testid="dpb-b"]');
}

function shot(page: Page, name: string): string {
  mkdirSync(SHOT_DIR, { recursive: true });
  return `${SHOT_DIR}/${name}.png`;
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("新建文档：光标落在属性块下方正文起点，可直接输入", async ({ page }) => {
  await page.keyboard.press("Meta+n");
  await page.waitForTimeout(500);
  await setMode(page, "edit");
  await expect(page.locator(".cm-content > .cm-dpb-embed")).toHaveCount(1);

  // 选区锚点 = frontmatter 闭合后的正文起点（bodyStart）。
  const bodyStart = await page.evaluate(() => {
    const view = (
      window as unknown as {
        __biaoyue_editor_ref__: {
          getActiveEditorView: () => {
            state: { selection: { main: { anchor: number } }; doc: { length: number } };
          };
        };
      }
    ).__biaoyue_editor_ref__.getActiveEditorView();
    return view.state.selection.main.anchor;
  });
  const doc = await page.evaluate(() => {
    const s = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string | null;
            tabs: Record<string, { content: string }>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const id = s.activeTabId;
    return id ? s.tabs[id].content : "";
  });
  // bodyStart = 闭合 `---` 行末（其 `\n` 之前）再跳过该 `\n`，即块后空行的行首。
  const closeIdx = doc.indexOf("\n---\n");
  const expected = closeIdx + "\n---\n".length;
  expect(bodyStart).toBe(expected);
  // 光标不在文首（frontmatter 内）。
  expect(bodyStart).toBeGreaterThan(0);

  // 焦点在编辑器内：直接键入落入正文（空行之后，即正文首行）。
  await page.keyboard.type("正文首字");
  // 内容同步有 300ms 防抖：等 store 快照出现新文本。
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const s = (
          window as unknown as {
            __biaoyue_store__: {
              getState: () => {
                activeTabId: string | null;
                tabs: Record<string, { content: string }>;
              };
            };
          }
        ).__biaoyue_store__.getState();
        const id = s.activeTabId;
        return id ? s.tabs[id].content : "";
      });
    }, { timeout: 3000 })
    .toContain("正文首字");
  const after = await page.evaluate(() => {
    const s = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string | null;
            tabs: Record<string, { content: string }>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const id = s.activeTabId;
    return id ? s.tabs[id].content : "";
  });
  // 新文本落在空行之后（正文首行），不插进 frontmatter。
  expect(after.indexOf("正文首字")).toBe(expected + 1);
  expect(after.startsWith("---\ncreated:")).toBe(true);
  await page.screenshot({ path: shot(page, "01-new-doc-cursor") });
});

test("托管日期：锁图标去除，日期仍只读展示", async ({ page }) => {
  await openDoc(page);
  await setMode(page, "edit");
  const b = panel(page);
  await expect(b).toBeVisible();

  const foot = b.locator('[data-testid="dpb-foot"]');
  await expect(foot.locator('[data-testid="dpb-managed-dates"]')).toBeVisible();
  await expect(foot.locator(".dpb-lock")).toHaveCount(0);
  await expect(foot.locator('[data-icon="lock"]')).toHaveCount(0);
  await expect(foot.locator("input, textarea, button")).toHaveCount(0);
  await expect(
    foot.locator('[data-testid="dpb-managed-date"][data-key="created"]'),
  ).toContainText("2026-11-14");
  await expect(
    foot.locator('[data-testid="dpb-managed-date"][data-key="updated"]'),
  ).toContainText("2026-11-15");
  await page.screenshot({ path: shot(page, "02-no-lock") });
});

test("更多菜单：指针滑走消失；二级菜单不与父菜单重叠", async ({ page }) => {
  await openDoc(page);
  await setMode(page, "edit");
  const b = panel(page);
  await expect(b).toBeVisible();

  const more = b.locator('[data-testid="dpb-more"]');
  await more.hover();
  const menu = page.locator('[data-testid="dpb-more-menu"]');
  await expect(menu).toBeVisible();

  // 悬入「从模版复制」展开二级。
  await page.locator('[data-testid="dpb-menu-from-template"]').hover();
  const submenu = page.locator('[data-testid="dpb-template-menu"]');
  await expect(submenu).toBeVisible();

  // 二级与父菜单矩形不重叠。
  const boxes = await page.evaluate(() => {
    const p = document.querySelector('[data-testid="dpb-more-menu"]');
    const s = document.querySelector('[data-testid="dpb-template-menu"]');
    if (!p || !s) return null;
    const pr = p.getBoundingClientRect();
    const sr = s.getBoundingClientRect();
    return {
      p: { left: pr.left, right: pr.right, top: pr.top, bottom: pr.bottom },
      s: { left: sr.left, right: sr.right, top: sr.top, bottom: sr.bottom },
    };
  });
  expect(boxes).not.toBeNull();
  const overlapX =
    boxes!.s.left < boxes!.p.right && boxes!.s.right > boxes!.p.left;
  const overlapY =
    boxes!.s.top < boxes!.p.bottom && boxes!.s.bottom > boxes!.p.top;
  expect(overlapX && overlapY).toBe(false);
  await page.screenshot({ path: shot(page, "03-submenu-no-overlap") });

  // 指针滑到面板外（正文空白）→ 父菜单与二级都消失。
  await page.mouse.move(4, 4);
  await expect(menu).toHaveCount(0);
  await expect(submenu).toHaveCount(0);
  await page.screenshot({ path: shot(page, "04-menu-dismissed") });
});

test("更多菜单：指针从触发钮移入菜单不误关（宽限）", async ({ page }) => {
  await openDoc(page);
  await setMode(page, "edit");
  const b = panel(page);
  const more = b.locator('[data-testid="dpb-more"]');
  await more.hover();
  const menu = page.locator('[data-testid="dpb-more-menu"]');
  await expect(menu).toBeVisible();

  // 移到菜单项上（跨过触发钮与面板之间的间隙）→ 菜单仍在。
  await page.locator('[data-testid="dpb-menu-add-field"]').hover();
  await expect(menu).toBeVisible();
});
