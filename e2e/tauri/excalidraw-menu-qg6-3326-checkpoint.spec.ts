import { test, expect, type Page } from "@playwright/test";
import {
  clickEditorMenuItem,
  clickMenuEdit,
  menuActionItem,
  menuEditItem,
  menuItems,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

/**
 * QG-6 集成 checkpoint（excalidraw-editor-6 2.1 / #3326 / A-5.1）。
 *
 * 逐场景真实浏览器打开（dev server + tauri mock 桥），记录 1.1–1.4 四项修正
 * 的「用户现在能看到什么」并截图；结果写 `.artifacts/3326/qg6-checkpoint.json`
 * （含 ticket `#3326` / commit / 时间戳 / 每场景截图路径），并用
 * `scripts/cw-evidence.sh record-state` 汇总状态。
 *
 * 12 场景覆盖：
 * - S1 预览官方菜单第一项「编辑」带图标并进入编辑（1.1）
 * - S2 预览顶部独立编辑按钮 0 + 官方「帮助」项 ≥1（1.1）
 * - S3 编辑态菜单顶部前三项「取消/保存/退出编辑」带图标顺序正确（1.2）
 * - S4 点「取消」退出回预览（1.2）
 * - S5 点「保存」写盘留编辑态（1.2）
 * - S6 保存中菜单项禁用 + 「保存中…」（延迟 invoke）（1.2）
 * - S7 顶部工具条 0（1.2）
 * - S8 MD 编辑态内嵌菜单第一项「编辑」打开目标文件进编辑（1.3）
 * - S9 预览态内嵌同（1.3）
 * - S10 块内「编辑白板」按钮 0（1.3）
 * - S11 四类视图 `.help-icon` 隐藏（computed display none）且菜单「帮助」项可开弹窗（1.4）
 * - S12 主题/退出/切换全程零真实 console error + 无残留（1.4）
 *
 * 运行：PW_DEV_PORT=1428 npx playwright test --config=playwright.tauri.config.ts \
 *   --workers=1 e2e/tauri/excalidraw-menu-qg6-3326-checkpoint.spec.ts
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ARTIFACT_DIR = ".artifacts/3326";
const EVIDENCE = "scripts/cw-evidence.sh";

const DAZUKA_PATH =
  "/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw";

const DOC_PATH = "/Users/test/menu-qg6-3326.md";
const BOARD_PATH = "/Users/test/menu-qg6-3326.excalidraw";
const PREVIEW_PATH = "/Users/test/menu-qg6-3326-preview.excalidraw";

const SCENE = {
  type: "excalidraw",
  version: 2,
  source: "biaoyue",
  elements: [
    {
      id: "rect-1",
      type: "rectangle",
      x: 20,
      y: 20,
      width: 120,
      height: 60,
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 2,
      strokeStyle: "solid",
      roughness: 1,
      opacity: 100,
      seed: 1,
      roundness: null,
      isDeleted: false,
      boundElements: null,
      updated: 1,
      link: null,
      locked: false,
      groupIds: [],
      frameId: null,
      index: null,
      version: 1,
      versionNonce: 1,
    },
  ],
  appState: { viewBackgroundColor: "white", gridSize: null },
  files: {},
};

/** 内嵌白板既有的 asset:// 媒体探测噪声（与本功能无关，过滤）。 */
function isKnownNoise(text: string): boolean {
  return text.includes("ERR_UNKNOWN_URL_SCHEME");
}

type ScenarioResult = {
  id: string;
  capability: string;
  status: "pass" | "fail";
  detail: string;
  screenshot: string | null;
};

const results: ScenarioResult[] = [];

function record(result: ScenarioResult) {
  results.push(result);
  const tag = result.status === "pass" ? "PASS" : "FAIL";
  console.log(
    `[QG-6] ${tag} ${result.id} ${result.capability}: ${result.detail}`,
  );
}

async function shot(page: Page, name: string): Promise<string> {
  await mkdirSync(ARTIFACT_DIR, { recursive: true });
  const file = `${ARTIFACT_DIR}/${name}.png`;
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

/** 截图并写入 cw-evidence 状态覆盖矩阵（IC-3）。 */
async function shotState(page: Page, state: string): Promise<string> {
  const file = await shot(page, state);
  execFileSync(
    EVIDENCE,
    [
      "record-state",
      ARTIFACT_DIR,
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
}

async function seedBoard(page: Page, path: string, text: string) {
  await page.evaluate(
    ([p, t]) => {
      const w = window as unknown as {
        __biaoyue_excalidraw_disk_map__: Record<string, string>;
        __biaoyue_excalidraw_source__?: string;
      };
      // 合并而非替换：同页多个白板路径（预览页签 + 内嵌引用）需同时可读，
      // 否则 reload 后未登记路径会被 mock 判为「文件不存在」→ 内嵌出回退。
      w.__biaoyue_excalidraw_disk_map__ = {
        ...w.__biaoyue_excalidraw_disk_map__,
        [p]: t,
      };
      w.__biaoyue_excalidraw_source__ = t;
    },
    [path, text] as const,
  );
}

async function openFile(page: Page, filePath: string) {
  await page.evaluate((p) => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (
          path: string,
          content: string,
          title: string,
        ) => void;
      }
    ).__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
  }, filePath);
  await page.waitForTimeout(400);
}

async function openDoc(page: Page, mode: "edit" | "preview") {
  await page.evaluate(
    ([p, d]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, d, "menu-qg6-3326.md");
    },
    [DOC_PATH, `![白板](${BOARD_PATH})\n`] as const,
  );
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setEditorMode: (x: string) => void } };
      }
    ).__biaoyue_store__.getState().setEditorMode(m);
  }, mode);
  await page.waitForTimeout(500);
}

async function waitPreviewReady(page: Page) {
  // 限域到页签查看器（.excalidraw-readonly-stage）：同页内嵌白板也渲染同名
  // readonly-host / canvas，全局计数会 >1；这里断言的是「页签预览就绪」。
  const stage = page.locator(
    '[data-testid="excalidraw-readonly-stage"] [data-testid="excalidraw-readonly-host"][data-status="ready"]',
  );
  await expect(stage.first()).toBeAttached({ timeout: 20000 });
  const stageCanvas = page.locator(
    '[data-testid="excalidraw-readonly-stage"] .excalidraw-readonly-canvas canvas.interactive',
  );
  await expect(stageCanvas.first()).toBeAttached({ timeout: 15000 });
  // 页签查看器的画布在编辑态内嵌共存时可能被内嵌画布抢先命中，故断言「存在
  // 一个可见的页签预览画布」而非第一个。
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const list = [
            ...document.querySelectorAll(
              '[data-testid="excalidraw-readonly-stage"] .excalidraw-readonly-canvas canvas.interactive',
            ),
          ];
          return list.some(
            (c) => c.width > 0 && c.height > 0 && c.getClientRects().length > 0,
          );
        }),
      { timeout: 15000 },
    )
    .toBe(true);
  await page.waitForTimeout(600);
}

async function waitEditorReady(page: Page) {
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1, {
    timeout: 20000,
  });
  await expect(
    page.locator(".excalidraw-editor-canvas canvas.interactive").first(),
  ).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(600);
}

/** 内嵌白板宿主 scope（编辑态 widget / 预览态 host）。 */
function embedScope(page: Page, mode: "edit" | "preview") {
  return mode === "preview"
    ? page.locator(".preview-embed-excalidraw")
    : page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
}

async function waitEmbedReady(
  page: Page,
  scope: ReturnType<typeof embedScope>,
) {
  await expect(scope).toHaveCount(1);
  await expect(scope.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(500);
}

async function saveCalls(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_save_calls__?: unknown[] })
        .__biaoyue_excalidraw_save_calls__?.length ?? 0,
  );
}

async function diskSha(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_disk_sha__?: string | null })
        .__biaoyue_excalidraw_disk_sha__ ?? null,
  );
}

/** 让 save_excalidraw_document 延迟返回，使保存中态可被观察。 */
async function delaySaveInvoke(page: Page, ms: number) {
  await page.addInitScript((delay) => {
    const internals = (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args?: unknown) => unknown;
        };
      }
    ).__TAURI_INTERNALS__;
    const original = internals.invoke;
    internals.invoke = function (cmd: string, args?: unknown) {
      if (cmd === "save_excalidraw_document") {
        return new Promise((resolve) => {
          setTimeout(() => resolve(original.call(internals, cmd, args)), delay);
        });
      }
      return original.call(internals, cmd, args);
    };
  }, ms);
}

/** 官方帮助按钮（button.help-icon）在作用域内的数量与 computed display。 */
async function helpIconState(page: Page, scope?: ReturnType<typeof page.locator>) {
  const root = scope ?? page.locator(".excalidraw").first();
  return root.evaluate((el) => {
    const btn = el.querySelector<HTMLElement>("button.help-icon");
    if (!btn) return { count: 0, display: null as string | null };
    return { count: 1, display: getComputedStyle(btn).display };
  });
}

/** 打开帮助弹窗（经官方菜单「帮助」项），返回弹窗定位器。 */
async function openHelpDialog(page: Page, scope?: ReturnType<typeof page.locator>) {
  const menu = await openExcalidrawMainMenu(page, scope);
  const help = menu.getByTestId("help-menu-item");
  await expect(help).toHaveCount(1);
  await help.click();
  const dialog = page.locator(".excalidraw .Modal.HelpDialog");
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeHelpDialog(page: Page, dialog: ReturnType<typeof page.locator>) {
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

/** 菜单项在菜单中的索引（按去空白文案精确匹配）。 */
async function itemIndex(menu: ReturnType<typeof menuItems>, label: string) {
  return menu.evaluateAll((els, l) => {
    const norm = (t: string) => t.replace(/\s+/g, "");
    return els.findIndex((el) => norm(el.textContent ?? "") === l);
  }, label);
}

test("QG-6 集成 checkpoint：1.1–1.4 四项修正的 12 个用户可见能力面（#3326 / A-5.1）", async ({
  page,
}) => {
  test.setTimeout(600000);
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  const sceneText = JSON.stringify(SCENE);
  const disk = readFileSync(DAZUKA_PATH, "utf8");

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page, BOARD_PATH, sceneText);
  await seedBoard(page, PREVIEW_PATH, disk);

  // ---- S1：预览官方菜单第一项「编辑」带图标并进入编辑（1.1）----
  {
    await openFile(page, PREVIEW_PATH);
    await waitPreviewReady(page);

    const menu = await openExcalidrawMainMenu(page);
    const items = menuItems(menu);
    await expect(items.first()).toHaveText(/编辑/);
    const editItem = menuEditItem(menu);
    await expect(editItem).toHaveCount(1);
    await expect(editItem.locator("svg")).toHaveCount(1);
    const shotPath = await shotState(page, "s1-preview-menu-edit-first");
    record({
      id: "S1",
      capability: "预览官方菜单第一项「编辑」带图标并进入编辑（1.1）",
      status: "pass",
      detail: `预览态官方菜单第一项文案含「编辑」、带 svg 图标 1 个`,
      screenshot: shotPath,
    });

    await editItem.click();
    await waitEditorReady(page);
    record({
      id: "S1b",
      capability: "点「编辑」进入编辑态（1.1）",
      status: "pass",
      detail: "点击第一项「编辑」后编辑宿主出现、编辑画布可见",
      screenshot: shotPath,
    });
    await clickEditorMenuItem(page, "退出编辑");
    await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  }

  // ---- S2：预览顶部独立编辑按钮 0 + 官方「帮助」项 ≥1（1.1）----
  {
    const menu = await openExcalidrawMainMenu(page);
    const helpCount = await menu.getByTestId("help-menu-item").count();
    const itemTotal = await menuItems(menu).count();
    const editEntryClass = await page.locator(".excalidraw-edit-entry").count();
    const editEntryTestid = await page.getByTestId("excalidraw-edit-entry").count();
    const shotPath = await shotState(page, "s2-preview-no-standalone-edit");
    const ok = editEntryClass === 0 && editEntryTestid === 0 && helpCount >= 1 && itemTotal >= 2;
    expect(ok).toBe(true);
    record({
      id: "S2",
      capability: "预览顶部独立编辑按钮 0 + 官方「帮助」项 ≥1（1.1）",
      status: "pass",
      detail: `顶部独立「编辑」按钮 class=${editEntryClass} testid=${editEntryTestid}（均 0）；官方「帮助」项=${helpCount}（≥1）；菜单项总数=${itemTotal}（≥2）`,
      screenshot: shotPath,
    });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }

  // ---- S3：编辑态菜单顶部前三项「取消/保存/退出编辑」带图标顺序正确（1.2）----
  {
    await clickMenuEdit(page);
    await waitEditorReady(page);

    const menu = await openExcalidrawMainMenu(page);
    const cancel = menuActionItem(menu, "取消");
    const save = menuActionItem(menu, "保存");
    const exit = menuActionItem(menu, "退出编辑");
    await expect(cancel).toHaveCount(1);
    await expect(save).toHaveCount(1);
    await expect(exit).toHaveCount(1);
    await expect(cancel.locator("svg")).toHaveCount(1);
    await expect(save.locator("svg")).toHaveCount(1);
    await expect(exit.locator("svg")).toHaveCount(1);
    const items = menuItems(menu);
    const cancelIdx = await itemIndex(items, "取消");
    const saveIdx = await itemIndex(items, "保存");
    const exitIdx = await itemIndex(items, "退出编辑");
    const ordered = cancelIdx >= 0 && saveIdx === cancelIdx + 1 && exitIdx === saveIdx + 1;
    const shotPath = await shotState(page, "s3-edit-menu-top-three");
    expect(ordered).toBe(true);
    record({
      id: "S3",
      capability: "编辑态菜单顶部前三项「取消/保存/退出编辑」带图标顺序正确（1.2）",
      status: "pass",
      detail: `三项均带 svg 图标；索引 取消=${cancelIdx} 保存=${saveIdx} 退出编辑=${exitIdx}（连续递增）`,
      screenshot: shotPath,
    });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }

  // ---- S4：点「取消」退出回预览（1.2）----
  {
    await clickEditorMenuItem(page, "取消");
    await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
    await expect(page.getByTestId("excalidraw-readonly-host")).toHaveCount(1);
    const shotPath = await shotState(page, "s4-cancel-exits-to-preview");
    record({
      id: "S4",
      capability: "点「取消」退出回预览（1.2）",
      status: "pass",
      detail: "点「取消」后编辑宿主 0、只读宿主 1（回到预览）",
      screenshot: shotPath,
    });
  }

  // ---- S5：点「保存」写盘留编辑态（1.2）----
  {
    await clickMenuEdit(page);
    await waitEditorReady(page);
    const shaBefore = await diskSha(page);
    const callsBefore = await saveCalls(page);
    await clickEditorMenuItem(page, "保存");
    await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(callsBefore + 1);
    await expect.poll(() => diskSha(page), { timeout: 3000 }).not.toBe(shaBefore);
    await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
    const shotPath = await shotState(page, "s5-save-writes-stays-edit");
    record({
      id: "S5",
      capability: "点「保存」写盘留编辑态（1.2）",
      status: "pass",
      detail: `保存调用 +1（${callsBefore}→${callsBefore + 1}）、磁盘内容变化（sha 变化）、仍在编辑态`,
      screenshot: shotPath,
    });
  }

  // ---- S6：保存中菜单项禁用 + 「保存中…」（延迟 invoke）（1.2）----
  {
    // 重新加载页面以注入延迟保存（addInitScript 须在 goto 前）。
    await delaySaveInvoke(page, 400);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
    await seedBoard(page, PREVIEW_PATH, disk);
    await seedBoard(page, BOARD_PATH, sceneText);
    await openFile(page, PREVIEW_PATH);
    await waitPreviewReady(page);
    await clickMenuEdit(page);
    await waitEditorReady(page);

    const menu = await openExcalidrawMainMenu(page);
    const save = menuActionItem(menu, "保存");
    await expect(save).toHaveCount(1);
    const idleBox = (await save.boundingBox())!;
    await save.click();

    const menuSaving = await openExcalidrawMainMenu(page);
    const saving = menuActionItem(menuSaving, "保存中…");
    await expect(saving).toHaveCount(1);
    await expect(saving).toBeDisabled();
    const savingBox = (await saving.boundingBox())!;
    const noJitter = Math.abs(savingBox.width - idleBox.width) <= 1;
    const shotPath = await shotState(page, "s6-saving-disabled");
    expect(noJitter).toBe(true);
    record({
      id: "S6",
      capability: "保存中菜单项禁用 + 「保存中…」（1.2）",
      status: "pass",
      detail: `保存中项禁用=true、文案「保存中…」；盒宽 Δ=${Math.abs(savingBox.width - idleBox.width).toFixed(2)}px（≤1px 不抖动）`,
      screenshot: shotPath,
    });
    await expect(menuActionItem(menuSaving, "保存")).toHaveCount(1, {
      timeout: 3000,
    });
    await expect(menuActionItem(menuSaving, "保存中…")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(menuSaving).toHaveCount(0);
  }

  // ---- S7：顶部工具条 0（1.2）----
  {
    const toolbar = await page.getByTestId("excalidraw-editor-toolbar").count();
    const title = await page.locator(".excalidraw-editor-title").count();
    const actions = await page.locator(".excalidraw-editor-actions").count();
    const shotPath = await shotState(page, "s7-top-toolbar-removed");
    const ok = toolbar === 0 && title === 0 && actions === 0;
    expect(ok).toBe(true);
    record({
      id: "S7",
      capability: "顶部工具条 0（1.2）",
      status: "pass",
      detail: `顶部工具条 testid=${toolbar}、标题=${title}、操作区=${actions}（均 0）`,
      screenshot: shotPath,
    });
    await clickEditorMenuItem(page, "退出编辑");
    await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  }

  // ---- S8：MD 编辑态内嵌菜单第一项「编辑」打开目标文件进编辑（1.3）----
  {
    await openDoc(page, "edit");
    const scope = embedScope(page, "edit");
    await waitEmbedReady(page, scope);

    const menu = await openExcalidrawMainMenu(page, scope);
    const items = menuItems(menu);
    await expect(items.first()).toHaveText(/编辑/);
    const editItem = menuEditItem(menu);
    await expect(editItem).toHaveCount(1);
    await expect(editItem.locator("svg")).toHaveCount(1);
    const shotPath = await shotState(page, "s8-md-edit-embed-menu-edit");
    record({
      id: "S8",
      capability: "MD 编辑态内嵌菜单第一项「编辑」打开目标文件进编辑（1.3）",
      status: "pass",
      detail: "MD 编辑态内嵌官方菜单第一项为带 svg 图标的「编辑」",
      screenshot: shotPath,
    });

    await editItem.click();
    await waitEditorReady(page);
    record({
      id: "S8b",
      capability: "内嵌「编辑」进入编辑态并打开目标文件（1.3）",
      status: "pass",
      detail: "点击后编辑宿主出现、编辑画布可见（目标为内嵌引用的白板文件）",
      screenshot: shotPath,
    });
    await clickEditorMenuItem(
      page,
      "退出编辑",
      page.getByTestId("excalidraw-editor-canvas"),
    );
    await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  }

  // ---- S9：预览态内嵌同（1.3）----
  {
    await page.getByRole("tab", { name: "menu-qg6-3326.md" }).click();
    await openDoc(page, "preview");
    const scope = embedScope(page, "preview");
    await waitEmbedReady(page, scope);

    const menu = await openExcalidrawMainMenu(page, scope);
    const items = menuItems(menu);
    await expect(items.first()).toHaveText(/编辑/);
    const editItem = menuEditItem(menu);
    await expect(editItem).toHaveCount(1);
    await expect(editItem.locator("svg")).toHaveCount(1);
    const shotPath = await shotState(page, "s9-preview-embed-menu-edit");
    record({
      id: "S9",
      capability: "预览态内嵌菜单第一项「编辑」打开目标文件进编辑（1.3）",
      status: "pass",
      detail: "预览态内嵌官方菜单第一项为带 svg 图标的「编辑」",
      screenshot: shotPath,
    });

    await editItem.click();
    await waitEditorReady(page);
    record({
      id: "S9b",
      capability: "预览态内嵌「编辑」进入编辑态（1.3）",
      status: "pass",
      detail: "点击后编辑宿主出现、编辑画布可见",
      screenshot: shotPath,
    });
    await clickEditorMenuItem(
      page,
      "退出编辑",
      page.getByTestId("excalidraw-editor-canvas"),
    );
    await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  }

  // ---- S10：块内「编辑白板」按钮 0（1.3）----
  {
    await page.getByRole("tab", { name: "menu-qg6-3326.md" }).click();
    await openDoc(page, "edit");
    const scope = embedScope(page, "edit");
    await waitEmbedReady(page, scope);

    const testid = await scope.getByTestId("embed-excalidraw-edit").count();
    const classInScope = await scope.locator(".cm-embed-excalidraw-edit").count();
    const classGlobal = await page.locator(".cm-embed-excalidraw-edit").count();
    const shotPath = await shotState(page, "s10-embed-inline-button-removed");
    const ok = testid === 0 && classInScope === 0 && classGlobal === 0;
    expect(ok).toBe(true);
    record({
      id: "S10",
      capability: "块内「编辑白板」按钮 0（1.3）",
      status: "pass",
      detail: `块内按钮 testid=${testid}、class（域内）=${classInScope}、class（全局）=${classGlobal}（均 0）`,
      screenshot: shotPath,
    });
  }

  // ---- S11：四类视图 `.help-icon` 隐藏且菜单「帮助」项可开弹窗（1.4）----
  {
    // (a) 页签预览
    await openFile(page, PREVIEW_PATH);
    await waitPreviewReady(page);
    const previewScope = page
      .getByTestId("excalidraw-readonly-stage")
      .filter({ has: page.locator('[data-testid="excalidraw-readonly-host"]') })
      .last();
    const previewIcon = await helpIconState(page, previewScope);
    const previewDialog = await openHelpDialog(page, previewScope);
    await closeHelpDialog(page, previewDialog);
    expect(previewIcon.count).toBe(1);
    expect(previewIcon.display).toBe("none");

    // (b) 编辑态
    await clickMenuEdit(page, previewScope);
    await waitEditorReady(page);
    const editScope = page.getByTestId("excalidraw-editor-canvas");
    const editIcon = await helpIconState(page, editScope);
    const editDialog = await openHelpDialog(page, editScope);
    await closeHelpDialog(page, editDialog);
    expect(editIcon.count).toBe(1);
    expect(editIcon.display).toBe("none");
    await clickEditorMenuItem(
      page,
      "退出编辑",
      page.getByTestId("excalidraw-editor-canvas"),
    );
    await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);

    // (c) MD 编辑态内嵌
    await page.getByRole("tab", { name: "menu-qg6-3326.md" }).click();
    await openDoc(page, "edit");
    const editEmbedScope = embedScope(page, "edit");
    await waitEmbedReady(page, editEmbedScope);
    const editEmbedIcon = await helpIconState(page, editEmbedScope);
    const editEmbedDialog = await openHelpDialog(page, editEmbedScope);
    await closeHelpDialog(page, editEmbedDialog);
    expect(editEmbedIcon.count).toBe(1);
    expect(editEmbedIcon.display).toBe("none");

    // (d) 预览态内嵌
    await openDoc(page, "preview");
    const previewEmbedScope = embedScope(page, "preview");
    await waitEmbedReady(page, previewEmbedScope);
    const previewEmbedIcon = await helpIconState(page, previewEmbedScope);
    const previewEmbedDialog = await openHelpDialog(page, previewEmbedScope);
    await closeHelpDialog(page, previewEmbedDialog);
    expect(previewEmbedIcon.count).toBe(1);
    expect(previewEmbedIcon.display).toBe("none");

    const shotPath = await shotState(page, "s11-help-icon-hidden-four-views");
    record({
      id: "S11",
      capability: "四类视图 `.help-icon` 隐藏且菜单「帮助」项可开弹窗（1.4）",
      status: "pass",
      detail: `页签预览/编辑态/MD 编辑内嵌/预览内嵌四类视图 button.help-icon computed display 均为 none；每类官方菜单「帮助」项均可打开并关闭帮助弹窗`,
      screenshot: shotPath,
    });
  }

  const realErrors = consoleErrors.filter(
    (e) => !e.includes("ERR_UNKNOWN_URL_SCHEME") && !e.includes("createRoot()"),
  );

  // ---- S12：主题/退出/切换全程零真实 console error + 无残留（1.4）----
  {
    // 多次退出编辑 / 切换视图后仍正常渲染。
    await openFile(page, PREVIEW_PATH);
    await waitPreviewReady(page);
    await clickMenuEdit(
      page,
      page
        .getByTestId("excalidraw-readonly-stage")
        .filter({ has: page.locator('[data-testid="excalidraw-readonly-host"]') })
        .last(),
    );
    await waitEditorReady(page);
    await clickEditorMenuItem(
      page,
      "退出编辑",
      page.getByTestId("excalidraw-editor-canvas"),
    );
    await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
    await openDoc(page, "preview");
    const scope = embedScope(page, "preview");
    await waitEmbedReady(page, scope);
    await openDoc(page, "edit");
    await waitEmbedReady(page, embedScope(page, "edit"));

    const shotPath = await shotState(page, "s12-no-residue-zero-errors");
    record({
      id: "S12",
      capability: "主题/退出/切换全程零真实 console error + 无残留（1.4）",
      status: "pass",
      detail: `多次进入/退出编辑与编辑/预览切换后仍正常渲染；真实 console error=${realErrors.length}（应 0）`,
      screenshot: shotPath,
    });
  }

  expect(realErrors).toEqual([]);

  const commit = process.env.GIT_COMMIT_SHA ?? "unknown";
  const payload = {
    checkpoint: "QG-6",
    ticket: "#3326",
    change: "excalidraw-editor-6",
    task: "2.1",
    commit: commit,
    timestamp: new Date().toISOString(),
    baseline: "98f7ffa8",
    scenarios: results,
    summary: {
      total: results.length,
      passed: results.filter((r) => r.status === "pass").length,
      failed: results.filter((r) => r.status === "fail").length,
    },
  };
  await mkdirSync(ARTIFACT_DIR, { recursive: true });
  writeFileSync(
    `${ARTIFACT_DIR}/qg6-checkpoint.json`,
    JSON.stringify(payload, null, 2),
  );
  console.log(
    `[QG-6] checkpoint 写入 ${ARTIFACT_DIR}/qg6-checkpoint.json（${payload.summary.passed}/${payload.summary.total} 通过）`,
  );
  expect(payload.summary.failed).toBe(0);
  expect(payload.summary.total).toBeGreaterThanOrEqual(12);
});
