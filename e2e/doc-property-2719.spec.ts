import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * #2719 仅托管日期默认折叠复核 + 自动隐藏（滑入滑出）+ 新建后光标默认下一行。
 *
 * 复核 #2360 在「新建未命名文档」场景的落地：新建文档仅托管创建/修改日期，
 * 属性面板应默认折叠；鼠标滑入面板区域显现、滑出隐藏；新建后光标落在属性
 * 面板下一行行首。有用户字段的文档不折叠、不隐藏。
 *
 * 关键回归：折叠/显隐状态按文档记忆——在「有字段文档」上手动折叠过（写标记）
 * 不得让之后新建的「仅托管日期」文档跟着展开。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DATES_DOC = `---
created: 2026-11-14
updated: 2026-11-15T10:30:00
---

# 正文
`;

const USER_DOC = `---
title: 有字段
note: 备注
---

# 正文
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content: string, path: string): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, args.path.split("/").pop());
    },
    { path, content },
  );
}

async function newDoc(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { newTab: () => void } };
      }
    ).__biaoyue_store__
      .getState()
      .newTab();
  });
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
  return page.locator(".dpb-panel").first();
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("#2719 新建未命名文档：属性面板默认折叠 + 自动隐藏", async ({
  page,
}) => {
  await newDoc(page);
  await setMode(page, "edit");

  // 自动隐藏：面板不渲染，只留滑入哨兵。
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('[data-testid="dpb-reveal-zone"]')).toHaveCount(1);

  // 滑入面板区域：面板显现，折叠标题行可见、字段体不渲染。
  await page.locator('[data-testid="dpb-reveal-zone"]').hover();
  const p = panel(page);
  await expect(p).toHaveCount(1);
  await expect(p).toBeVisible();
  await expect(p.locator(".dpb-b-body")).toHaveCount(0);
  await expect(
    p.locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "false");
});

test("#2719 新建文档光标落在属性面板下一行行首", async ({ page }) => {
  await newDoc(page);
  await setMode(page, "edit");

  const anchor = await page.evaluate(() => {
    const view = (
      window as unknown as {
        __biaoyue_editor_ref__: {
          getActiveEditorView: () => {
            state: { selection: { main: { anchor: number } } };
          } | null;
        };
      }
    ).__biaoyue_editor_ref__.getActiveEditorView();
    return view?.state.selection.main.anchor ?? -1;
  });
  const bodyStart = await page.evaluate(() => {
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
    const text = id ? s.tabs[id].content : "";
    const m = /^---\n[\s\S]*?\n---\n/.exec(text);
    return m ? m[0].length : -1;
  });
  expect(bodyStart).toBeGreaterThan(0);
  // #2719：光标落「属性面板下一行行首」——跳过块后连续空行，落正文第一行行首。
  // 新建文档块后是空行，bodyStart 贴面板 widget 右缘（视觉上像「面板右侧」），
  // 修复后落点为 bodyStart 之后第一个非空行行首（正文为空时即文档末尾）。
  const expected = await page.evaluate((start) => {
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
    const text = id ? s.tabs[id].content : "";
    let i = start;
    while (i < text.length) {
      const nl = text.indexOf("\n", i);
      const lineEnd = nl === -1 ? text.length : nl;
      if (text.slice(i, lineEnd).trim() !== "") return i;
      if (nl === -1) return text.length;
      i = nl + 1;
    }
    return text.length;
  }, bodyStart);
  expect(anchor).toBe(expected);
});

test("#2719 有字段文档手动折叠后，新建仅日期文档仍默认折叠（按文档记忆）", async ({
  page,
}) => {
  await openDoc(page, USER_DOC, "/Users/test/2719-user.md");
  await setMode(page, "edit");
  const user = panel(page);
  await expect(user.locator(".dpb-b-body")).toHaveCount(1);

  // 手动折叠有字段文档 → 写全局手动标记。
  await user.locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(user.locator(".dpb-b-body")).toHaveCount(0);

  // 新建仅托管日期文档：不得被上一文档的手动标记带成展开。
  await newDoc(page);
  await setMode(page, "edit");
  const p = panel(page);
  await expect(p).toHaveCount(1);
  await expect(p.locator(".dpb-b-body")).toHaveCount(0);
  await expect(
    p.locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "false");
});

test("#2719 仅托管日期既有文档：默认折叠 + 滑入显现 + 滑出隐藏", async ({
  page,
}) => {
  await openDoc(page, DATES_DOC, "/Users/test/2719-dates.md");
  await setMode(page, "edit");

  // 默认自动隐藏：面板不渲染，哨兵占位。
  await expect(panel(page)).toHaveCount(0);
  const zone = page.locator('[data-testid="dpb-reveal-zone"]');
  await expect(zone).toHaveCount(1);

  // 滑入面板区域：面板显现，折叠标题行可见、字段体不渲染。
  await zone.hover();
  const p = panel(page);
  await expect(p).toHaveCount(1);
  await expect(p).toBeVisible();
  await expect(p.locator(".dpb-b-body")).toHaveCount(0);

  // 滑出面板区域：面板隐藏回哨兵。
  await page.mouse.move(4, 4);
  await expect(panel(page)).toHaveCount(0);
  await expect(zone).toHaveCount(1);
});

test("#2719 有用户字段文档：不折叠、不隐藏", async ({ page }) => {
  await openDoc(page, USER_DOC, "/Users/test/2719-user-2.md");
  await setMode(page, "edit");

  const p = panel(page);
  await expect(p).toBeVisible();
  await expect(p.locator(".dpb-b-body")).toHaveCount(1);
  await expect(p.locator('[data-testid="dpb-row"]')).toHaveCount(2);
  await expect(
    p.locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "true");
});
