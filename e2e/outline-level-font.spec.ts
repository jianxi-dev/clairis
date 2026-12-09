import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/**
 * #1847 / #1840：大纲项按级别用标题字体 + 正文滚动时当前项跟随视口顶部。
 *
 * 先红（DQ-3）：改动前大纲项 `font: inherit`（计算 font-family 非该级标题字体），
 * 且 `currentIndex` 的 useMemo 依赖不含 viewport，滚动不触发重算。
 *
 * 断言走真实滚动事件与计算样式（QG-4）。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1847");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

test.beforeEach(async () => {
  mkdirSync(ART, { recursive: true });
});

/** 写真实截图并登记到 state-coverage.json（ui-surface 证据面）。 */
async function shot(target: Page, name: string): Promise<void> {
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
      "passed",
    ],
    { stdio: "ignore" },
  );
}

/** 浏览器归一化：去引号、去空白、小写后按逗号连接。 */
function norm(value: string): string {
  return value
    .split(",")
    .map((part) =>
      part
        .trim()
        .replace(/^["']+|["']+$/g, "")
        .toLowerCase(),
    )
    .filter((part) => part.length > 0)
    .join(",");
}

const DOC = [
  "# 第一章",
  "",
  "开场。",
  "",
  "## 第一节",
  "",
  "正文。",
  "",
  "### 小节 A",
  "",
  ...Array.from({ length: 24 }, (_, i) => `填充段落 ${i + 1}。`).flatMap(
    (line) => [line, ""],
  ),
  "## 第二节",
  "",
  ...Array.from({ length: 24 }, (_, i) => `尾段 ${i + 1}。`).flatMap((line) => [
    line,
    "",
  ]),
].join("\n");

async function boot(
  page: Page,
  stored?: Record<string, unknown>,
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (stored) {
    await page.addInitScript((cfg) => {
      try {
        localStorage.setItem("__config__", JSON.stringify(cfg));
      } catch {
        /* localStorage 不可用时按缺省处理 */
      }
    }, stored);
  }
  await page.addInitScript(() => {
    const w = window as unknown as {
      __TAURI_INTERNALS__?: {
        invoke?: (cmd: string, args?: unknown) => unknown;
      };
    };
    const internals = w.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") return;
    const orig = internals.invoke;
    let merged = false;
    internals.invoke = async (cmd: string, args?: unknown) => {
      if (cmd === "load_config" && !merged) {
        merged = true;
        const res = (await orig(cmd, args)) as Record<string, unknown>;
        try {
          const raw = localStorage.getItem("__config__");
          if (raw) return { ...res, ...JSON.parse(raw) };
        } catch {
          /* localStorage 不可用时按缺省处理 */
        }
        return res;
      }
      if (cmd === "save_config") {
        const config = (
          args as { config?: Record<string, unknown> } | undefined
        )?.config;
        if (config) {
          try {
            localStorage.setItem("__config__", JSON.stringify(config));
          } catch {
            /* ignore */
          }
        }
      }
      return orig(cmd, args);
    };
  });
  await page.goto(`http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  mode: "edit" | "preview",
  name = "outline-1847",
): Promise<void> {
  await page.evaluate(
    ({ body, mode, name }) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(`/tmp/${name}.md`, body, `${name}.md`);
      win.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { body: DOC, mode, name },
  );
  if (mode === "preview") {
    await page.locator(".preview-content").waitFor({ timeout: 10000 });
  } else {
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
  }
  await page.waitForTimeout(400);
}

async function openOutline(page: Page): Promise<void> {
  await page.locator('[data-testid="outline-btn"]').click();
  await expect(page.locator('[data-testid="outline-menu"]')).toBeVisible({
    timeout: 3000,
  });
}

/** 把该字体栈挂到真实元素上读计算值，得到与「直接用此栈」同源的归一化结果。 */
async function resolvedFamily(page: Page, stack: string): Promise<string> {
  return page.evaluate((s) => {
    const el = document.createElement("div");
    el.style.fontFamily = s;
    document.body.appendChild(el);
    const value = getComputedStyle(el).fontFamily;
    el.remove();
    return value;
  }, stack);
}

test("#1847 大纲项按级别用标题字体（H2 配置字体 B）", async ({ page }) => {
  await boot(page, { headingFonts: { h2: "Menlo" } });
  await openDoc(page, "edit");
  await openOutline(page);

  const item = page.locator('[data-testid="outline-item-1"]');
  await expect(item).toHaveAttribute("data-level", "2");

  const expected = norm(
    await resolvedFamily(page, "Menlo").then((v) => norm(v)),
  );
  const actual = norm(
    await item
      .locator(".biaoyue-outline-text")
      .evaluate((el) => getComputedStyle(el).fontFamily),
  );

  // 计算值严格等于字体 B 的原始族名（非 inherit）。
  expect(actual).toBe(expected);
  expect(actual).not.toBe("inherit");
  await shot(page, "01-outline-h2-font");
});

test("#1847 未配置级别回落 --type-font-sans", async ({ page }) => {
  await boot(page);
  await openDoc(page, "edit");
  await openOutline(page);

  const sans = await page
    .locator(".cm-editor")
    .evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--type-font-sans"),
    );
  const expected = norm(await resolvedFamily(page, sans));
  const actual = norm(
    await page
      .locator('[data-testid="outline-item-0"] .biaoyue-outline-text')
      .evaluate((el) => getComputedStyle(el).fontFamily),
  );
  expect(actual).toBe(expected);
  await shot(page, "02-outline-default-font");
});

test("#1840 正文滚动时大纲当前项跟随视口顶部标题", async ({ page }) => {
  await boot(page);
  await openDoc(page, "edit");
  await openOutline(page);

  const items = page.locator('[data-testid^="outline-item-"]');
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toHaveAttribute("data-current", "true");

  // 滚到「第二节」（第 4 项）：把该行置于视口顶部。
  await page.evaluate(() => {
    const view = window.__biaoyue_editor_ref__?.getActiveEditorView();
    if (!view) throw new Error("取不到 CM6 视图");
    const line = view.state.doc.line(59);
    view.scrollDOM.scrollTop = view.lineBlockAt(line.from).top;
  });
  await page.waitForTimeout(300);

  await expect(items.nth(3)).toHaveAttribute("data-current", "true");
  await expect(items.nth(0)).toHaveAttribute("data-current", "false");
  await shot(page, "03-outline-scrolled-mid");

  // 滚回顶部：高亮回到第一项，无残留。
  await page.evaluate(() => {
    (document.querySelector(".cm-scroller") as HTMLElement).scrollTop = 0;
  });
  await page.waitForTimeout(300);
  await expect(items.nth(0)).toHaveAttribute("data-current", "true");
  await expect(items.nth(3)).toHaveAttribute("data-current", "false");
});

test("#1840 预览态滚动时大纲当前项跟随视口顶部标题", async ({ page }) => {
  await boot(page);
  await openDoc(page, "preview");
  await openOutline(page);

  const items = page.locator('[data-testid^="outline-item-"]');
  await expect(items).toHaveCount(4);
  await expect(items.nth(0)).toHaveAttribute("data-current", "true");

  await page.evaluate(() => {
    const scroller = document.querySelector(".content-scroll") as HTMLElement;
    const heading = [...document.querySelectorAll(".preview-content h2")].find(
      (el) => (el.textContent ?? "").includes("第二节"),
    ) as HTMLElement | undefined;
    if (!heading) throw new Error("找不到第二节");
    scroller.scrollTop = heading.offsetTop - 8;
  });
  await page.waitForTimeout(300);

  await expect(items.nth(3)).toHaveAttribute("data-current", "true");
  await shot(page, "04-outline-preview-scrolled");
});

test("#1840 空文档不渲染大纲入口与 data-current", async ({ page }) => {
  await boot(page);
  await openDoc(page, "edit", "outline-empty-1847");
  // 覆盖为无标题文档。
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(
      "/tmp/outline-empty-1847.md",
      "没有标题的正文。\n\n只有段落。\n",
      "outline-empty-1847.md",
    );
  });
  await page.waitForTimeout(400);

  // 无标题 → 大纲入口不渲染。
  await expect(page.locator('[data-testid="outline-btn"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="outline-item-"]')).toHaveCount(0);
  await shot(page, "06-outline-empty");
});

test("#1840 滚到底部时最后一项为当前项", async ({ page }) => {
  await boot(page);
  await openDoc(page, "edit");
  await openOutline(page);

  const items = page.locator('[data-testid^="outline-item-"]');
  await page.evaluate(() => {
    const scroller = document.querySelector(".cm-scroller") as HTMLElement;
    scroller.scrollTop = scroller.scrollHeight;
  });
  await page.waitForTimeout(300);

  await expect(items.nth(3)).toHaveAttribute("data-current", "true");
  await shot(page, "05-outline-bottom");
});
