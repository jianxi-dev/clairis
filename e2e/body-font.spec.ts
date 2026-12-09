import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { HEADING_FONT_STACK } from "../src/lib/headingFonts";

/**
 * 正文字体配置（#1848 / C1）。
 *
 * 走 e2e/mocks/tauri-mock.js：list_system_fonts 返回固定已安装列表；
 * 另加一次性持久化 initScript：首次 load_config 合并 localStorage.__config__，
 * save_config 写回，模拟重启往返。
 *
 * 断言一律读计算样式（QG-4）：设置写入 → 重启 → getComputedStyle。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1848");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

const BODY_FONT = "Songti SC";
const HEADING_FONT = "Menlo";

function shot(page: Page, name: string, state: string): Promise<string> {
  const file = path.join(ART, `${name}.png`);
  return page.screenshot({ path: file }).then(() => {
    execFileSync(
      EVIDENCE,
      [
        "record-state",
        ART,
        "--state",
        state,
        "--screenshot",
        file,
        "--assertion",
        "passed",
      ],
      { stdio: "ignore" },
    );
    return file;
  });
}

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

const DOC = ["# 一级标题", "", "正文段落，用于确认正文字体。", ""].join("\n");

async function openDoc(page: Page, name = "bf1848"): Promise<void> {
  await page.evaluate(
    ({ body, name }) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(`/tmp/${name}.md`, body, `${name}.md`);
      win.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { body: DOC, name },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.locator(".cm-heading.cm-h1").first().waitFor({ timeout: 10000 });
}

async function setMode(page: Page, mode: "edit" | "preview"): Promise<void> {
  await page.evaluate((m) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_store__.getState().setEditorMode(m);
  }, mode);
}

async function fontFamily(page: Page, selector: string): Promise<string> {
  return page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el as Element).fontFamily);
}

async function cssVar(
  page: Page,
  selector: string,
  name: string,
): Promise<string> {
  return page
    .locator(selector)
    .first()
    .evaluate(
      (el, n) => getComputedStyle(el as Element).getPropertyValue(n),
      name,
    );
}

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

async function openSettings(page: Page): Promise<void> {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
}

async function openAppearance(page: Page): Promise<void> {
  await page.locator('[data-settings-nav="appearance"]').click();
  await expect(
    page.locator("input[data-testid^='heading-font-h']"),
  ).toHaveCount(6);
}

function storedConfig(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(() => {
    const raw = localStorage.getItem("__config__");
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  });
}

test.beforeEach(async () => {
  mkdirSync(ART, { recursive: true });
});

test("未配置正文字体时正文计算字体等于 --type-font-sans", async ({ page }) => {
  await boot(page);
  await openDoc(page);

  const editorSans = await cssVar(page, ".cm-editor", "--type-font-sans");
  const expectedEditor = await resolvedFamily(page, editorSans);
  expect(norm(await fontFamily(page, ".cm-content > .cm-line"))).toBe(
    norm(expectedEditor),
  );
  await shot(page, "default-edit-sans", "default-edit-sans");

  await setMode(page, "preview");
  await expect(page.locator(".preview-content h1").first()).toBeVisible();
  const previewSans = await cssVar(
    page,
    ".preview-content",
    "--type-font-sans",
  );
  const expectedPreview = await resolvedFamily(page, previewSans);
  expect(norm(await fontFamily(page, ".preview-content p"))).toBe(
    norm(expectedPreview),
  );
  await shot(page, "default-preview-sans", "default-preview-sans");
});

test("设置写入正文字体后重启，正文计算字体等于该原始族名", async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await openSettings(page);
  await openAppearance(page);

  const body = page.locator('[data-testid="body-font-h1"]');
  await body.fill(BODY_FONT);
  await body.press("Enter");
  await page.keyboard.press("Escape");

  await expect
    .poll(async () => (await storedConfig(page))?.bodyFont)
    .toBe(BODY_FONT);

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]');
  await openDoc(page, "bf1848-reload");

  await expect
    .poll(async () => norm(await fontFamily(page, ".cm-content > .cm-line")))
    .toBe(norm(BODY_FONT));
  await shot(page, "reload-edit-body", "reload-edit-body");

  await setMode(page, "preview");
  await expect(page.locator(".preview-content h1").first()).toBeVisible();
  await expect
    .poll(async () => norm(await fontFamily(page, ".preview-content p")))
    .toBe(norm(BODY_FONT));
  await shot(page, "reload-preview-body", "reload-preview-body");
});

test("正文字体不改标题：正文 B、标题 A 时标题计算字体仍为 A", async ({
  page,
}) => {
  await boot(page, {
    bodyFont: BODY_FONT,
    headingFonts: { h1: HEADING_FONT },
  });
  await openDoc(page);

  expect(norm(await fontFamily(page, ".cm-content > .cm-line"))).toBe(
    norm(BODY_FONT),
  );
  expect(norm(await fontFamily(page, ".cm-heading.cm-h1"))).toBe(
    norm(HEADING_FONT),
  );
  await shot(page, "edit-body-b-heading-a", "edit-body-b-heading-a");

  await setMode(page, "preview");
  await expect(page.locator(".preview-content h1").first()).toBeVisible();
  expect(norm(await fontFamily(page, ".preview-content p"))).toBe(
    norm(BODY_FONT),
  );
  expect(norm(await fontFamily(page, ".preview-content h1"))).toBe(
    norm(HEADING_FONT),
  );
  await shot(page, "preview-body-b-heading-a", "preview-body-b-heading-a");
});

test("非法正文字体被拒绝并回落默认，设置页显示回落值", async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await openSettings(page);
  await openAppearance(page);

  const body = page.locator('[data-testid="body-font-h1"]');
  await body.fill("ZzzNoSuchFont909");
  await body.press("Enter");

  await expect(page.locator('[data-testid="body-font-hint"]')).toBeVisible();
  await expect(body).toHaveValue("");

  await page.locator('[data-testid="font-size-17"]').click();
  await expect
    .poll(async () => (await storedConfig(page))?.bodyFont ?? null)
    .toBeNull();

  await page.keyboard.press("Escape");
  const editorSans = await cssVar(page, ".cm-editor", "--type-font-sans");
  const expected = await resolvedFamily(page, editorSans);
  expect(norm(await fontFamily(page, ".cm-content > .cm-line"))).toBe(
    norm(expected),
  );
  await shot(page, "invalid-rejected", "invalid-rejected");
});

test("非法配置值加载时被拒绝，合法值保留", async ({ page }) => {
  await boot(page, {
    bodyFont: "Bad{Font}",
    headingFonts: { h1: HEADING_FONT },
  });
  await openSettings(page);
  await openAppearance(page);

  await expect(page.locator('[data-testid="body-font-h1"]')).toHaveValue("");
  await expect(page.locator('[data-testid="heading-font-h1"]')).toHaveValue(
    HEADING_FONT,
  );

  await page.locator('[data-testid="font-size-17"]').click();
  await expect
    .poll(async () => (await storedConfig(page))?.bodyFont ?? null)
    .toBeNull();
  await expect
    .poll(async () => (await storedConfig(page))?.headingFonts)
    .toEqual({ h1: HEADING_FONT });
  await shot(page, "invalid-loaded-rejected", "invalid-loaded-rejected");
});
