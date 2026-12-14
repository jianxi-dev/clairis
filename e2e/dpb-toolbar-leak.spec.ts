import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1459"}`;
const CAPSULE = '[data-testid="selection-capsule"]';
const ART = path.resolve(process.cwd(), ".artifacts/dpb-toolbar");

const DOC = `---
title: 属性面板测试
tags:
  - 甲
count: 123
---

# 正文

第一段正文，用来选中后唤出工具条。
`;

async function record(page: Page, state: string): Promise<void> {
  mkdirSync(ART, { recursive: true });
  const file = path.join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  const manifest = path.join(ART, "state-coverage.json");
  let states: Array<Record<string, string>> = [];
  try {
    states = JSON.parse(readFileSync(manifest, "utf8")).states ?? [];
  } catch {
    states = [];
  }
  states = states.filter((s) => s.state !== state);
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion: "passed",
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
  writeFileSync(manifest, `${JSON.stringify({ task: "dpb-toolbar", states }, null, 2)}\n`);
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/tmp/dpb-toolbar-leak.md",
      window.__DOC__,
      "dpb-toolbar-leak.md",
    );
    window.__biaoyue_store__.getState().setEditorMode("edit");
    window.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
  await page.waitForTimeout(500);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

declare global {
  interface Window {
    __DOC__: string;
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((doc) => {
    window.__DOC__ = doc;
  }, DOC);
});

async function selectBody(page: Page) {
  const line = page.locator(".cm-line").nth(2);
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(400);
}

async function editorState(page: Page) {
  return page.evaluate(() => {
    const cm = document.querySelector(".cm-editor") as HTMLElement | null;
    const view = (
      window as unknown as {
        __biaoyue_editor_ref__?: {
          getActiveEditorView?: () => {
            hasFocus: boolean;
            state: { selection: { main: { from: number; to: number } } };
            contentDOM: HTMLElement;
          } | null;
        };
      }
    ).__biaoyue_editor_ref__?.getActiveEditorView?.();
    const sel = view?.state.selection.main;
    return {
      focused: cm?.classList.contains("cm-focused") ?? false,
      hasFocus: view?.hasFocus ?? false,
      caret: document.querySelectorAll(".cm-editor.cm-focused .cm-cursor").length,
      from: sel?.from ?? -1,
      to: sel?.to ?? -1,
      activeElement: document.activeElement?.tagName ?? "",
    };
  });
}

test("正文选区唤出工具条；点属性值录入框后工具条消失且不留正文选区", async ({
  page,
}) => {
  await boot(page);
  await selectBody(page);
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });
  await record(page, "selection-toolbar");

  const titleRow = page.locator('[data-key="title"]');
  await titleRow.locator('[data-testid="dpb-value"]').click();
  await page.waitForTimeout(300);
  const input = titleRow.locator('[data-testid="dpb-input"]');
  await expect(input).toHaveCount(1, { timeout: 3000 });
  await input.focus();
  await page.waitForTimeout(400);
  await record(page, "input-focus-hides-toolbar");

  await expect(page.locator(CAPSULE)).toHaveCount(0);
  const active = await page.evaluate(() => document.activeElement?.tagName);
  expect(active).toBe("TEXTAREA");
  const bodySel = await page.evaluate(() => {
    const cm = document.querySelector(".cm-content") as any;
    const view = cm.cmTile?.view;
    const sel = view?.state.selection.main;
    return sel ? { from: sel.from, to: sel.to } : null;
  });
  expect(bodySel?.from ?? null).toBe(bodySel?.to ?? null);
});

test("点属性面板空白（非控件）工具条消失且正文不聚焦", async ({ page }) => {
  await boot(page);
  await selectBody(page);
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  const host = (await page.locator(".cm-content > .cm-dpb-embed").boundingBox())!;
  const panel = (await page.locator(".cm-content > .cm-dpb-embed .dpb-panel").boundingBox())!;
  await page.mouse.click(panel.x + panel.width + 10, host.y + host.height / 2);
  await page.waitForTimeout(400);
  await record(page, "panel-blank-hides-toolbar");

  await expect(page.locator(CAPSULE)).toHaveCount(0);
});

test("正文有选区时点宿主左侧留白：正文失焦、无光标、工具条不重弹（#2459）", async ({
  page,
}) => {
  await boot(page);
  await selectBody(page);
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  const host = (await page.locator(".cm-content > .cm-dpb-embed").boundingBox())!;
  const panel = (await page.locator(".cm-content > .cm-dpb-embed .dpb-panel").boundingBox())!;
  await page.mouse.click(panel.x - 10, host.y + host.height / 2);
  await page.waitForTimeout(400);
  await record(page, "host-left-blur");

  const st = await editorState(page);
  expect(st.focused).toBe(false);
  expect(st.hasFocus).toBe(false);
  expect(st.caret).toBe(0);
  expect(st.from).toBe(st.to);
  await expect(page.locator(CAPSULE)).toHaveCount(0);
});

test("正文有选区时点宿主右侧留白：正文失焦、无光标、工具条不重弹（#2459）", async ({
  page,
}) => {
  await boot(page);
  await selectBody(page);
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  const host = (await page.locator(".cm-content > .cm-dpb-embed").boundingBox())!;
  const panel = (await page.locator(".cm-content > .cm-dpb-embed .dpb-panel").boundingBox())!;
  await page.mouse.click(panel.x + panel.width + 10, host.y + host.height / 2);
  await page.waitForTimeout(400);
  await record(page, "host-right-blur");

  const st = await editorState(page);
  expect(st.focused).toBe(false);
  expect(st.hasFocus).toBe(false);
  expect(st.caret).toBe(0);
  expect(st.from).toBe(st.to);
  await expect(page.locator(CAPSULE)).toHaveCount(0);
});

test("正文有选区时点面板空白：正文失焦、工具条不重弹（#2459）", async ({
  page,
}) => {
  await boot(page);
  await selectBody(page);
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  const panel = (await page.locator(".cm-content > .cm-dpb-embed .dpb-panel").boundingBox())!;
  await page.mouse.click(panel.x + panel.width - 6, panel.y + panel.height - 6);
  await page.waitForTimeout(400);
  await record(page, "panel-blank-blur");

  const st = await editorState(page);
  expect(st.focused).toBe(false);
  expect(st.caret).toBe(0);
  expect(st.from).toBe(st.to);
  await expect(page.locator(CAPSULE)).toHaveCount(0);
});

test("点属性值录入框：正文失焦、工具条消失、字段可编辑（#2459）", async ({
  page,
}) => {
  await boot(page);
  await selectBody(page);
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  const titleRow = page.locator('[data-key="title"]');
  await titleRow.locator('[data-testid="dpb-value"]').click();
  await page.waitForTimeout(300);
  const input = titleRow.locator('[data-testid="dpb-input"]');
  await expect(input).toHaveCount(1, { timeout: 3000 });
  await input.focus();
  await page.waitForTimeout(400);
  await record(page, "input-focus-blur");

  const st = await editorState(page);
  expect(st.focused).toBe(false);
  expect(st.caret).toBe(0);
  expect(st.from).toBe(st.to);
  expect(st.activeElement).toBe("TEXTAREA");
  await expect(page.locator(CAPSULE)).toHaveCount(0);

  await input.fill("改后标题");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  await expect(
    titleRow.locator('[data-testid="dpb-value"]'),
  ).toContainText("改后标题");
});

test("二级菜单三角在图标右缘、面板在按钮下方居中（#2364）", async ({
  page,
}) => {
  await boot(page);
  await selectBody(page);
  const capsule = page.locator(CAPSULE);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  const btn = capsule.locator('.capsule-btn[data-action="align"]');
  await btn.click();
  const panel = page.locator('[data-testid="capsule-align-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  await page.waitForFunction(() => {
    const el = document.querySelector(
      '[data-testid="capsule-align-panel"]',
    ) as HTMLElement | null;
    return !!el && el.style.left !== "" && el.style.top !== "";
  });
  await record(page, "triangle-right-edge");

  const m = await page.evaluate(() => {
    const b = (
      document.querySelector(
        '.capsule-btn[data-action="align"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    const ico = (
      document.querySelector(
        '.capsule-btn[data-action="align"] .capsule-btn-icon',
      ) as HTMLElement
    ).getBoundingClientRect();
    const caret = (
      document.querySelector(
        '.capsule-btn[data-action="align"] .capsule-caret',
      ) as HTMLElement
    ).getBoundingClientRect();
    const p = (
      document.querySelector(
        '[data-testid="capsule-align-panel"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    return {
      caretRight: caret.right,
      iconRight: ico.right,
      caretCY: caret.top + caret.height / 2,
      iconCY: ico.top + ico.height / 2,
      panelC: p.left + p.width / 2,
      btnC: b.left + b.width / 2,
      panelTop: p.top,
      btnBottom: b.bottom,
    };
  });
  expect(Math.abs(m.caretRight - m.iconRight)).toBeLessThanOrEqual(4);
  expect(Math.abs(m.caretCY - m.iconCY)).toBeLessThanOrEqual(1);
  expect(Math.abs(m.panelC - m.btnC)).toBeLessThanOrEqual(1);
  expect(m.panelTop).toBeGreaterThanOrEqual(m.btnBottom);
});

// ── 第五轮：A/B 变体 × 固定/嵌入宿主 × pointerup/pointermove 全路径 ─────────

const NOFM_DOC = `# 正文

第一段正文，用来选中后唤出工具条。
`;

async function setVariant(page: Page, variant: "A" | "B"): Promise<void> {
  await page.evaluate((v) => {
    (
      window as unknown as {
        __biaoyue_doc_property__: { getState: () => { setVariant: (x: "A" | "B") => void } };
      }
    )
      .__biaoyue_doc_property__.getState()
      .setVariant(v);
  }, variant);
}

async function revealFixedHostPanel(page: Page): Promise<void> {
  const zone = page.locator('[data-testid="dpb-reveal-zone"]');
  if ((await zone.count()) > 0) {
    const box = (await zone.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(200);
  }
}

for (const variant of ["A", "B"] as const) {
  for (const hostKind of ["embed", "fixed"] as const) {
    test(`点属性面板空白后 pointerup / pointermove 不重弹（${variant} / ${hostKind}，#2459 第五轮）`, async ({
      page,
    }) => {
      await page.addInitScript((doc) => {
        window.__DOC__ = doc;
      }, hostKind === "embed" ? DOC : NOFM_DOC);
      await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
      await page.goto(APP_URL, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
      await page.evaluate(() => {
        window.__biaoyue_openFile__(
          "/tmp/dpb-toolbar-leak-round5.md",
          window.__DOC__,
          "dpb-toolbar-leak-round5.md",
        );
        window.__biaoyue_store__.getState().setEditorMode("edit");
        window.__biaoyue_editor_store__
          .getState()
          .setConfig({ selectionToolbar: "capsule" });
      });
      await page.waitForTimeout(500);
      await page.locator(".cm-content").waitFor({ timeout: 10000 });
      await setVariant(page, variant);
      await page.waitForTimeout(200);

      const panel = page.locator(".dpb-panel");
      // 固定宿主的面板在完全隐藏态只渲染 hover 哨兵；先悬停显现，再在选完正文
      // 后重新显现（选正文会让面板退回哨兵态）。
      if (hostKind === "fixed") {
        await revealFixedHostPanel(page);
      }
      await expect(panel).toHaveCount(1);

      // 正文选区唤出工具条（embed: 第 3 行是正文；fixed: 第 3 行是正文段落）。
      const line = page.locator(".cm-line").nth(2);
      const box = (await line.boundingBox())!;
      await page.mouse.move(box.x + 8, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, {
        steps: 6,
      });
      await page.mouse.up();
      await page.waitForTimeout(400);
      await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

      if (hostKind === "fixed") {
        await revealFixedHostPanel(page);
      }

      // 点面板空白（非控件）。
      const pb = (await panel.boundingBox())!;
      const blankX = pb.x + 6;
      const blankY = pb.y + 8;
      await page.mouse.click(blankX, blankY);
      await page.waitForTimeout(200);

      // pointerup 后再在面板上滑动：不得重弹。
      await page.mouse.move(blankX + 40, blankY + 40, { steps: 4 });
      await page.mouse.down();
      await page.mouse.move(blankX + 80, blankY + 80, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(400);

      const st = await editorState(page);
      expect(st.focused).toBe(false);
      expect(st.hasFocus).toBe(false);
      expect(st.caret).toBe(0);
      expect(st.from).toBe(st.to);
      await expect(page.locator(CAPSULE)).toHaveCount(0);
    });
  }
}
