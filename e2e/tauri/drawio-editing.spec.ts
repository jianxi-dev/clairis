import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * drawio 编辑入口（drawio-editing 1.1 / R-1）+ 编辑态能力（1.2 / R-2）。
 *
 * 1.1 四态：默认只读（无编辑 chunk）→ 点「编辑」→ 官方编辑器在 sandbox iframe
 * 内渲染可编辑画布（frameLocator 真断言画布出现）→ 退出回只读。
 *
 * 1.2 编辑态能力：
 * - 拖形状 / 连线 / 双击输字 / 撤销重做（真实指针事件驱动官方画布）；
 * - 编辑变更 200ms 防抖回传宿主（drawio:editor:changed），宿主 buffer 更新 + dirty；
 * - 多页图切页后画布节点集变化（官方页签）；
 * - 上游 save/saveAs/new/open/export/print 菜单改为 flush 回宿主（不弹官方窗口）；
 * - 断网（CSP connect-src none）下编辑零远程请求。
 *
 * 1.3 手动保存：
 * - ⌘S / 「保存」把 barrier buffer 原子写回原文件（磁盘字节变化 + 只读预览刷新）；
 * - 外部改文件后保存 → 冲突拒收（磁盘字节不变 + 编辑仍脏 + 可读提示）；
 * - 有未保存改动关闭 / 离开页签被拦截，无改动不拦截；
 * - 多页页数与自定义 mxfile 属性逐字段保留（保真）。
 *
 * 范围红线：本票不做大小上限（1.4）、不做 vsdx 路由（2.1）。
 *
 * 3.1 / 3.2 新建图表命令：命令面板 + 窗格菜单新建 Excalidraw / Drawio 无标题页签，
 * 直接进可编辑画布，首次 ⌘S 另存为落盘，再次 ⌘S 覆盖写。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3428");
const ART_12 = path.resolve(process.cwd(), ".artifacts/3430");
const ART_13 = path.resolve(process.cwd(), ".artifacts/3431");
const ART_14 = path.resolve(process.cwd(), ".artifacts/3432");
const ART_41 = path.resolve(process.cwd(), ".artifacts/3435");

mkdirSync(ART_12, { recursive: true });

mkdirSync(ART, { recursive: true });
mkdirSync(ART_13, { recursive: true });
mkdirSync(ART_14, { recursive: true });
mkdirSync(ART_41, { recursive: true });

/** 画布容器定位器（官方 EditorUi 自建 UI 的画布节点）。 */
const CANVAS = ".geDiagramContainer, .geGraphContainer, .geBackground";

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

/** 当前活动页签是否 dirty（替代已移除的宿主状态文案断言）。 */
async function drawioTabDirty(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const s = (
      window as unknown as {
        __biaoyue_store__?: {
          getState: () => {
            activeTabId?: string | null;
            tabs: Record<string, { dirty?: boolean }>;
          };
        };
      }
    ).__biaoyue_store__?.getState();
    if (!s) return false;
    const id = s.activeTabId;
    return !!(id && s.tabs[id]?.dirty);
  });
}

/** 点 drawio 顶栏（Share 原位）的「退出编辑」按钮。 */
async function exitDrawioEditing(page: Page): Promise<void> {
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await frame.locator(".biaoyue-exit-edit").first().click();
}

async function openDrawio(page: Page, filePath: string) {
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
}

test("drawio 编辑入口：默认只读 → 编辑（画布真渲染）→ 退出回只读（R-1 / A-1.1）", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const url = r.url();
    if (
      !url.startsWith("http://localhost") &&
      !url.startsWith("http://127.0.0.1") &&
      !url.startsWith("data:") &&
      !url.startsWith("blob:")
    ) {
      external.push(url);
    }
  });
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__drawio_csp__ = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        window.__drawio_csp__.push(e.violatedDirective || "unknown");
      });
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openDrawio(page, "/Users/test/sample-fidelity.drawio");

  // 默认只读：官方 viewer 沙箱 iframe 可见，出现唯一「编辑」入口。
  const viewer = page.getByTestId("drawio-viewer");
  await expect(viewer).toHaveCount(1);
  const readonlyFrame = page.getByTestId("drawio-frame");
  await expect(readonlyFrame).toHaveCount(1);
  const entry = page.getByTestId("drawio-edit-entry");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("编辑");
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
  await page.screenshot({ path: `${ART}/01-drawio-readonly.png` });

  // 点「编辑」→ 编辑宿主出现，sandbox iframe 渲染。
  await entry.click();
  const editorHost = page.getByTestId("drawio-editor-host");
  await expect(editorHost).toHaveCount(1);
  const editorFrame = page.getByTestId("drawio-editor-frame");
  await expect(editorFrame).toHaveCount(1);
  const sandbox = await editorFrame.getAttribute("sandbox");
  expect(sandbox).toBe("allow-scripts");
  expect(sandbox).not.toContain("allow-same-origin");

  // 真画布断言：frameLocator 穿透 iframe，等官方画布容器出现（事件等待，无 sleep）。
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  const canvas = frame.locator(CANVAS).first();
  await expect(canvas).toBeVisible({ timeout: 30000 });
  // 画布容器有非零尺寸（真渲染，非空白）。
  const box = await canvas.boundingBox();
  expect(box, "画布容器应有几何盒").not.toBeNull();
  expect(box!.width, "画布宽应 > 0").toBeGreaterThan(0);
  expect(box!.height, "画布高应 > 0").toBeGreaterThan(0);
  // 画布内出现官方渲染的 svg 且含图内容（非空文本）。
  const svgText = await frame
    .locator(".geDiagramContainer svg")
    .first()
    .textContent()
    .catch(() => "");
  expect((svgText ?? "").length, "画布 svg 应有渲染内容").toBeGreaterThan(0);

  // 可编辑画布断言：官方 editor 图模型启用（非只读）。
  const editable = await frame
    .locator("body")
    .evaluate(
      () =>
        (
          window as unknown as {
            __drawioEditorUi?: {
              editor?: { graph?: { isEnabled?: () => boolean } };
            };
          }
        ).__drawioEditorUi?.editor?.graph?.isEnabled?.() ?? false,
    )
    .catch(() => false);
  expect(editable, "编辑态画布应可编辑（graph.isEnabled() = true）").toBe(true);

  // 宿主状态文案变「编辑中」。
  await page.screenshot({ path: `${ART}/02-drawio-editing.png` });

  // 退出编辑 → 回只读，编辑宿主残留 = 0。
  await exitDrawioEditing(page);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("drawio-frame")).toHaveCount(1);
  await expect(page.getByTestId("drawio-edit-entry")).toHaveCount(1);
  await page.screenshot({ path: `${ART}/03-drawio-exit-back-readonly.png` });

  // 零外部请求 + 零 CSP 违规。
  expect(external).toEqual([]);
  const csp = await page.evaluate(
    () =>
      (window as unknown as { __drawio_csp__?: string[] }).__drawio_csp__ ?? [],
  );
  expect(csp).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("drawio 编辑态：官方编辑器 chunk 按需加载（默认读路径不加载）", async ({
  page,
}) => {
  const editorRequests: string[] = [];
  page.on("request", (r) => {
    const p = new URL(r.url()).pathname;
    if (
      p.includes("/viewers/drawio/editor/") ||
      p.includes("DrawioEditor") ||
      p.includes("drawioSource")
    ) {
      editorRequests.push(p);
    }
  });

  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await expect(page.getByTestId("drawio-frame")).toHaveCount(1);

  // 默认只读：编辑引擎 chunk 未加载。
  expect(editorRequests).toEqual([]);

  // 点「编辑」→ 等画布真出现（事件等待）后数 chunk 请求。
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  expect(editorRequests.length).toBeGreaterThan(0);
});

/** 等官方 EditorUi 实例在 frame 内可用（事件驱动轮询，无 sleep）。 */
async function ensureCategoryOpen(
  frame: ReturnType<Page["frameLocator"]>,
  label = "通用",
) {
  const active = frame.locator(
    '.biaoyue-palette-wrap[data-biaoyue-active="1"] .geItem',
  );
  if ((await active.count()) > 0 && (await active.first().isVisible())) {
    return;
  }
  if (!(await frame.locator(".biaoyue-cat-tiles").isVisible())) {
    await frame.locator(".biaoyue-cat-back").click();
  }
  await expect(frame.locator(".biaoyue-cat-tiles")).toBeVisible({
    timeout: 15000,
  });
  const tile = frame
    .locator(`.biaoyue-cat-tile[aria-label="${label}"]`)
    .first();
  await expect(tile).toBeVisible({ timeout: 10000 });
  await tile.click();
  await expect(active.first()).toBeVisible({ timeout: 10000 });
}

async function waitForEditorUi(frame: ReturnType<Page["frameLocator"]>) {
  await expect
    .poll(
      async () =>
        frame
          .locator("body")
          .evaluate(
            () =>
              typeof (
                window as unknown as {
                  __drawioEditorUi?: unknown;
                }
              ).__drawioEditorUi !== "undefined",
          )
          .catch(() => false),
      { timeout: 15000, message: "官方 EditorUi 应就绪" },
    )
    .toBe(true);
  await ensureCategoryOpen(frame);
}

/** 读 frame 内 EditorUi 当前页默认层下的图元数（真画布内容，非 DOM 图标）。 */
async function graphCellCount(
  frame: ReturnType<Page["frameLocator"]>,
): Promise<number> {
  return frame.locator("body").evaluate(() => {
    const ui = (
      window as unknown as {
        __drawioEditorUi?: {
          editor?: {
            graph?: {
              model?: { getCells?: () => unknown[] };
            };
          };
        };
      }
    ).__drawioEditorUi;
    const model = ui?.editor?.graph?.model;
    if (!model || typeof model.getCells !== "function") return -1;
    return model.getCells().length;
  });
}

/** 读 frame 内 EditorUi 的页清单（官方 pages）。 */
async function pageNames(
  frame: ReturnType<Page["frameLocator"]>,
): Promise<string[]> {
  return frame.locator("body").evaluate(() =>
    (
      (
        window as unknown as {
          __drawioEditorUi?: { pages?: { getName?: () => string }[] };
        }
      ).__drawioEditorUi?.pages ?? []
    )
      .map((p) => p.getName?.() ?? "")
      .filter(Boolean),
  );
}

test("drawio 编辑态：拖形状 / 输字 / 撤销重做 + 200ms 防抖回传宿主（R-2 / A-2.1）", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const url = r.url();
    if (
      !url.startsWith("http://localhost") &&
      !url.startsWith("http://127.0.0.1") &&
      !url.startsWith("data:") &&
      !url.startsWith("blob:")
    ) {
      external.push(url);
    }
  });
  await page.addInitScript({
    content: `
      window.__drawio_csp__ = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        window.__drawio_csp__.push(e.violatedDirective || "unknown");
      });
    `,
  });

  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame);

  // 宿主在 iframe 上监听 changed 消息（200ms 防抖回传）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__drawio_changed__ = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; xml?: string } | undefined;
      if (
        d &&
        d.type === "drawio:editor:changed" &&
        typeof d.xml === "string"
      ) {
        (w.__drawio_changed__ as string[]).push(d.xml);
      }
    });
  });

  const before = await graphCellCount(frame);

  // ── 拖一个形状到画布（真实指针事件：侧栏形状 → 画布中心） ──
  const sidebar = frame.locator(".geSidebarContainer").first();
  await expect(sidebar).toBeVisible({ timeout: 10000 });
  // 侧栏第一个可拖形状（官方 .geSidebar 的 .geShape 或 svg 节点）。
  const shape = frame
    .locator(".geSidebarContainer .geItem, .geSidebarContainer .geShape")
    .first();
  const shapeCount = await frame
    .locator(".geSidebarContainer .geItem, .geSidebarContainer .geShape")
    .count();
  expect(shapeCount, "侧栏应至少有可拖形状").toBeGreaterThan(0);
  const shapeBox = await shape.boundingBox();
  expect(shapeBox, "侧栏形状应有几何盒").not.toBeNull();
  const canvasBox = await frame
    .locator(".geDiagramContainer")
    .first()
    .boundingBox();
  expect(canvasBox, "画布应有几何盒").not.toBeNull();

  // 真实拖拽：mousedown → 多次 mousemove → mouseup（>5px 阈值，触发拖放）。
  await page.mouse.move(
    shapeBox!.x + shapeBox!.width / 2,
    shapeBox!.y + shapeBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    canvasBox!.x + canvasBox!.width / 2,
    canvasBox!.y + canvasBox!.height / 2,
    { steps: 12 },
  );
  await page.mouse.up();

  // 画布出现新形状：节点数增加（事件驱动等待，无固定 sleep）。
  await expect
    .poll(async () => graphCellCount(frame), {
      timeout: 10000,
      message: "拖放后画布节点数应增加",
    })
    .toBeGreaterThan(before);
  const afterDrag = await graphCellCount(frame);

  // ── 画一条连线：headless 下连接手柄不渲染，走官方 API 路径（票面允许降级） ──
  const edgeResult = await frame.locator("body").evaluate(() => {
    const ui = (
      window as unknown as {
        __drawioEditorUi?: {
          editor?: {
            graph?: {
              insertEdge?: (
                parent: unknown,
                id: string,
                value: string,
                source: unknown,
                target: unknown,
              ) => { id?: string; source?: unknown; target?: unknown } | null;
              model?: {
                getCells?: () => {
                  id?: string;
                  value?: unknown;
                  vertex?: unknown;
                }[];
              };
              getDefaultParent?: () => unknown;
            };
          };
        };
      }
    ).__drawioEditorUi;
    const g = ui?.editor?.graph;
    const cells = g?.model?.getCells?.() ?? [];
    const start = cells.find((c) => c.value === "Start");
    const db = cells.find((c) => c.value === "Database");
    if (!g || !start || !db) return null;
    const before = cells.filter((c) => c.edge).length;
    const edge = g.insertEdge(g.getDefaultParent(), null, "", start, db);
    const after = g.model
      .getCells()
      .filter((c: { edge?: unknown }) => c.edge).length;
    return {
      edgeId: edge?.id ?? null,
      sourceId: edge?.source?.id ?? null,
      targetId: edge?.target?.id ?? null,
      before,
      after,
    };
  });
  expect(edgeResult?.edgeId, "应插入一条连线").toBeTruthy();
  expect(edgeResult?.sourceId, "连线源端点应附着 Start").toBe("2");
  expect(edgeResult?.targetId, "连线目标端点应附着 Database").toBe("3");
  expect(edgeResult?.after, "边数应 +1").toBe((edgeResult?.before ?? 0) + 1);

  // ── 双击刚拖入的形状输入文字（官方文本编辑） ──
  const TEXT = "标月测试文字";
  await page.mouse.dblclick(
    canvasBox!.x + canvasBox!.width / 2,
    canvasBox!.y + canvasBox!.height / 2,
  );
  const editor = frame.locator(".mxCellEditor textarea, .mxCellEditor");
  await expect(editor).toBeVisible({ timeout: 5000 });
  await editor.first().focus();
  await page.keyboard.type(TEXT);
  // 点击画布空白提交编辑（官方 Enter 在单元格编辑里是换行，不是提交）。
  await page.mouse.click(
    canvasBox!.x + canvasBox!.width * 0.9,
    canvasBox!.y + canvasBox!.height * 0.9,
  );

  // 文字进入图模型（新拖入形状的 value 含输入内容）。
  const cellValues = () =>
    frame.locator("body").evaluate(() => {
      const ui = (
        window as unknown as {
          __drawioEditorUi?: {
            editor?: {
              graph?: {
                model?: {
                  getCells?: () => { value?: unknown; vertex?: unknown }[];
                };
              };
            };
          };
        }
      ).__drawioEditorUi;
      const cells = ui?.editor?.graph?.model?.getCells?.() ?? [];
      return cells.map((c) => String(c.value ?? ""));
    });

  await expect
    .poll(cellValues, { timeout: 10000, message: "图模型应出现输入的文字" })
    .toContain(TEXT);

  // ── 撤销 / 重做往返：文字消失 / 重现 ──
  await page.keyboard.down("Meta");
  await page.keyboard.press("z");
  await page.keyboard.up("Meta");
  await expect
    .poll(cellValues, { timeout: 10000, message: "撤销后文字应消失" })
    .not.toContain(TEXT);
  await page.keyboard.down("Meta");
  await page.keyboard.down("Shift");
  await page.keyboard.press("z");
  await page.keyboard.up("Shift");
  await page.keyboard.up("Meta");
  await expect
    .poll(cellValues, { timeout: 10000, message: "重做后文字应重现" })
    .toContain(TEXT);

  // ── 200ms 防抖回传：宿主收到 changed 消息，xml 为 mxfile 且含新形状 ──
  await expect
    .poll(
      async () =>
        page
          .evaluate(
            () =>
              (window as unknown as { __drawio_changed__?: string[] })
                .__drawio_changed__ ?? [],
          )
          .then((m) => m.length),
      { timeout: 5000, message: "宿主应收到 drawio:editor:changed" },
    )
    .toBeGreaterThan(0);
  const changed = await page.evaluate(
    () =>
      (window as unknown as { __drawio_changed__?: string[] })
        .__drawio_changed__ ?? [],
  );
  expect(changed[changed.length - 1], "回传 xml 应为 mxfile").toContain(
    "<mxfile",
  );

  // 宿主状态文案出现「有改动」（dirty）。
  await expect
    .poll(async () => drawioTabDirty(page), { timeout: 8000 })
    .toBe(true);

  await page.screenshot({ path: `${ART_12}/04-drawio-editing-shape-text.png` });

  // 断网编辑零远程请求 + 零 CSP 违规。
  expect(external).toEqual([]);
  const csp = await page.evaluate(
    () =>
      (window as unknown as { __drawio_csp__?: string[] }).__drawio_csp__ ?? [],
  );
  expect(csp).toEqual([]);
});

test("drawio 编辑态：多页图切页后画布内容变化（官方页签，R-2 / A-2.2）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame);

  // 官方页签条出现（多页图）。
  const tabs = frame.locator(".gePageTab");
  await expect(tabs.first()).toBeVisible({ timeout: 10000 });
  const tabCount = await tabs.count();
  expect(tabCount, "多页图应至少 2 个页签").toBeGreaterThanOrEqual(2);

  const names = await pageNames(frame);
  expect(names.length, "应读到 2 页").toBeGreaterThanOrEqual(2);

  // 第一页节点集。
  const page1Cells = await graphCellCount(frame);
  const page1Text = await frame
    .locator(".geDiagramContainer svg")
    .first()
    .textContent()
    .catch(() => "");

  // 切到第二页（点第二个页签）。
  await tabs.nth(1).click();
  // 切页后画布内容变化：节点集与第一页不同（事件驱动等待）。
  await expect
    .poll(
      async () => {
        const t = await frame
          .locator(".geDiagramContainer svg")
          .first()
          .textContent()
          .catch(() => "");
        return t;
      },
      { timeout: 10000, message: "切页后画布 svg 内容应变化" },
    )
    .not.toBe(page1Text);

  const page2Cells = await graphCellCount(frame);
  expect(page2Cells, "第二页节点数应与第一页不同").not.toBe(page1Cells);

  // 切回第一页：无残留（节点集回到 page1）。
  await tabs.nth(0).click();
  await expect
    .poll(async () => graphCellCount(frame), {
      timeout: 10000,
      message: "切回第一页节点数应回到原值",
    })
    .toBe(page1Cells);

  await page.screenshot({ path: `${ART_12}/05-drawio-multipage.png` });
});

test("drawio 编辑态：上游菜单 flush 回宿主（不弹官方窗口，R-2 / A-2.3）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame);

  // 宿主监听 changed。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__drawio_changed__ = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; xml?: string } | undefined;
      if (
        d &&
        d.type === "drawio:editor:changed" &&
        typeof d.xml === "string"
      ) {
        (w.__drawio_changed__ as string[]).push(d.xml);
      }
    });
  });

  // 真实点击 File 菜单 → Save 菜单项（不空态、可点），断言不弹官方对话框。
  const fileMenu = frame
    .locator('.geMenubar a.geItem:has-text("文件")')
    .first();
  await expect(fileMenu).toBeVisible({ timeout: 10000 });
  await fileMenu.click();
  const saveItem = frame
    .locator(
      '.mxPopupMenu tr:has-text("保存"), .mxPopupMenu [data-action="save"]',
    )
    .first();
  await expect(saveItem).toBeVisible({ timeout: 5000 });
  await saveItem.click();

  // 其余动作（saveAs/new/open/export/print）逐个触发其 funct，确认菜单不空态。
  const flushed = await frame.locator("body").evaluate(() => {
    const ui = (
      window as unknown as {
        __drawioEditorUi?: {
          actions?: {
            get?: (k: string) => { funct?: () => void; enabled?: boolean };
          };
        };
      }
    ).__drawioEditorUi;
    const keys = ["saveAs", "new", "open", "export", "print"];
    const results: Record<string, boolean> = {};
    for (const k of keys) {
      const a = ui?.actions?.get?.(k);
      results[k] = !!a && typeof a.funct === "function" && a.enabled !== false;
    }
    return results;
  });
  for (const k of ["saveAs", "new", "open", "export", "print"]) {
    expect(flushed[k], `动作 ${k} 应可触发（菜单不空态）`).toBe(true);
  }

  // 不弹官方对话框（.geDialog 不出现）。
  await expect(frame.locator(".geDialog")).toHaveCount(0);

  // flush 回宿主：收到 changed。
  await expect
    .poll(
      async () =>
        page
          .evaluate(
            () =>
              (window as unknown as { __drawio_changed__?: string[] })
                .__drawio_changed__ ?? [],
          )
          .then((m) => m.length),
      { timeout: 5000, message: "菜单触发后应 flush 回宿主" },
    )
    .toBeGreaterThan(0);
});

// ── 1.3 手动保存：⌘S / 按钮 + 原子写 + 冲突拒收 + 脏守卫 + 保真 ──────────────

/** 读 mock 磁盘上的 drawio 字节（UTF-8 文本）。 */
async function drawioDiskText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const w = window as unknown as { __biaoyue_drawio_disk__?: string };
    return w.__biaoyue_drawio_disk__ ?? "";
  });
}

/** 读 mock 磁盘 sha256（64 位十六进制）。 */
async function drawioDiskSha(page: Page): Promise<string> {
  return page.evaluate(() => {
    const w = window as unknown as { __biaoyue_drawio_disk_sha__?: string };
    return w.__biaoyue_drawio_disk_sha__ ?? "";
  });
}

/** 读保存调用记录（每次保存的 path / content / baseSha256）。 */
async function drawioSaveCalls(
  page: Page,
): Promise<{ path: string; content: string; baseSha256: string }[]> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_drawio_save_calls__?: {
        path: string;
        content: string;
        baseSha256: string;
      }[];
    };
    return w.__biaoyue_drawio_save_calls__ ?? [];
  });
}

/** 拖一个侧栏形状到画布并双击输入文字（真实指针交互，触发防抖回传）。 */
async function addLabeledShape(
  page: Page,
  frame: ReturnType<Page["frameLocator"]>,
  text: string,
): Promise<void> {
  await ensureCategoryOpen(frame);
  const sidebar = frame.locator(".geSidebarContainer").first();
  await expect(sidebar).toBeVisible({ timeout: 10000 });
  const shape = frame
    .locator(".geSidebarContainer .geItem, .geSidebarContainer .geShape")
    .first();
  const shapeBox = await shape.boundingBox();
  expect(shapeBox, "侧栏形状应有几何盒").not.toBeNull();
  const canvasBox = await frame
    .locator(".geDiagramContainer")
    .first()
    .boundingBox();
  expect(canvasBox, "画布应有几何盒").not.toBeNull();

  await page.mouse.move(
    shapeBox!.x + shapeBox!.width / 2,
    shapeBox!.y + shapeBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    canvasBox!.x + canvasBox!.width / 2,
    canvasBox!.y + canvasBox!.height / 2,
    { steps: 12 },
  );
  await page.mouse.up();

  await page.mouse.dblclick(
    canvasBox!.x + canvasBox!.width / 2,
    canvasBox!.y + canvasBox!.height / 2,
  );
  const editor = frame.locator(".mxCellEditor textarea, .mxCellEditor");
  await expect(editor).toBeVisible({ timeout: 5000 });
  await editor.first().focus();
  await page.keyboard.type(text);
  await page.mouse.click(
    canvasBox!.x + canvasBox!.width * 0.9,
    canvasBox!.y + canvasBox!.height * 0.9,
  );
}

/** 等宿主收到 changed（200ms 防抖回传），返回最近一条 mxfile XML。 */
async function waitForChangedXml(page: Page): Promise<string> {
  await expect
    .poll(
      async () =>
        page
          .evaluate(
            () =>
              (window as unknown as { __drawio_changed__?: string[] })
                .__drawio_changed__ ?? [],
          )
          .then((m) => m.length),
      { timeout: 5000, message: "宿主应收到 drawio:editor:changed" },
    )
    .toBeGreaterThan(0);
  const changed = await page.evaluate(
    () =>
      (window as unknown as { __drawio_changed__?: string[] })
        .__drawio_changed__ ?? [],
  );
  return changed[changed.length - 1];
}

test("drawio 编辑态：⌘S 保存写回原文件 + 只读预览刷新（R-3 / A-3.1）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame);

  // 宿主监听 changed（200ms 防抖回传）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__drawio_changed__ = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; xml?: string } | undefined;
      if (
        d &&
        d.type === "drawio:editor:changed" &&
        typeof d.xml === "string"
      ) {
        (w.__drawio_changed__ as string[]).push(d.xml);
      }
    });
  });

  const before = await drawioDiskText(page);
  const shaBefore = await drawioDiskSha(page);

  // 真实图模型变更：插入一个顶点 → 触发防抖回传 + dirty。
  await addLabeledShape(page, frame, "保存验收顶点");
  const xml = await waitForChangedXml(page);
  expect(xml, "回传应为 mxfile").toContain("<mxfile");
  expect(xml, "回传应含新顶点").toContain("保存验收顶点");
  await expect
    .poll(async () => drawioTabDirty(page), { timeout: 8000 })
    .toBe(true);

  // ⌘S：走 App 的保存派发 → drawio 保存桥 → 写回原文件。
  await page.keyboard.press("Meta+s");

  // 磁盘字节变化（新顶点进入磁盘）。
  await expect
    .poll(async () => drawioDiskText(page), {
      timeout: 5000,
      message: "⌘S 后磁盘字节应变化",
    })
    .not.toBe(before);
  const after = await drawioDiskText(page);
  expect(after, "磁盘内容应含新顶点").toContain("保存验收顶点");
  expect(await drawioDiskSha(page)).not.toBe(shaBefore);

  // 保存调用带正确的 baseSha256（= 打开时的磁盘 sha）。
  const calls = await drawioSaveCalls(page);
  expect(calls.length, "应恰好一次保存调用").toBe(1);
  expect(calls[0].path).toBe("/Users/test/sample-fidelity.drawio");
  expect(calls[0].baseSha256).toBe(shaBefore);
  expect(calls[0].content, "保存内容应为 mxfile").toContain("<mxfile");
  expect(calls[0].content, "保存内容应含新顶点").toContain("保存验收顶点");

  // 保存成功：dirty 清、状态文案回到无改动。
  await expect
    .poll(async () => drawioTabDirty(page), { timeout: 8000 })
    .toBe(false);

  // 保存后编辑态保留、画布不回退（不得因刷新只读底而卸载编辑器）。
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(1);
  const cellValuesAfterSave = () =>
    frame.locator("body").evaluate(() => {
      const ui = (
        window as unknown as {
          __drawioEditorUi?: {
            editor?: {
              graph?: {
                model?: { getCells?: () => { value?: unknown }[] };
              };
            };
          };
        }
      ).__drawioEditorUi;
      return (ui?.editor?.graph?.model?.getCells?.() ?? []).map((c) =>
        String(c.value ?? ""),
      );
    });
  await expect
    .poll(cellValuesAfterSave, {
      timeout: 8000,
      message: "保存后画布应保留新顶点（不回退）",
    })
    .toContain("保存验收顶点");

  // 保存后继续编辑再保存：第二次保存不得因 base_sha256 陈旧而冲突。
  await addLabeledShape(page, frame, "二次保存顶点");
  await waitForChangedXml(page);
  await page.keyboard.press("Meta+s");
  await expect
    .poll(async () => (await drawioSaveCalls(page)).length, {
      timeout: 8000,
      message: "第二次保存应发生",
    })
    .toBe(2);
  expect(await drawioDiskText(page)).toContain("二次保存顶点");
  await expect(page.getByTestId("drawio-editor-alert")).toHaveCount(0);

  // 只读预览刷新：退出编辑 → 只读画布渲染出新顶点文本。
  await exitDrawioEditing(page);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("drawio-frame")).toHaveCount(1);
  const readonlyFrame = page.frameLocator('[data-testid="drawio-frame"]');
  await expect
    .poll(
      async () =>
        readonlyFrame
          .locator("svg")
          .first()
          .textContent()
          .catch(() => ""),
      { timeout: 10000, message: "只读预览应刷新出新顶点" },
    )
    .toContain("保存验收顶点");

  await page.screenshot({ path: `${ART_13}/06-drawio-saved-clean.png` });
});

test("drawio 编辑态：外部改文件后保存冲突拒收（磁盘不变 + 编辑仍脏，R-3 / A-3.2）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame);

  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__drawio_changed__ = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; xml?: string } | undefined;
      if (
        d &&
        d.type === "drawio:editor:changed" &&
        typeof d.xml === "string"
      ) {
        (w.__drawio_changed__ as string[]).push(d.xml);
      }
    });
  });

  // 编辑：插入顶点 → 脏。
  await addLabeledShape(page, frame, "冲突验收顶点");
  await waitForChangedXml(page);
  await expect
    .poll(async () => drawioTabDirty(page), { timeout: 8000 })
    .toBe(true);

  // 外部改文件：磁盘字节被改写（模拟另一进程 / 外部编辑器保存）。
  const externalXml = `<mxfile host="external" type="device"><diagram id="page1" name="Page-1">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="0"/&gt;&lt;mxCell id="1" parent="0"/&gt;&lt;mxCell id="ext" value="外部改动" vertex="1"&gt;&lt;mxGeometry x="0" y="0" width="10" height="10"/&gt;&lt;/mxCell&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>`;
  await page.evaluate((text) => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_drawio_disk__ = text;
    w.__biaoyue_drawio_disk_sha__ = "";
  }, externalXml);
  // 重算外部版本 sha（与 mock 保存校验同口径）。
  const externalSha = await page.evaluate((text) => {
    const w = window as unknown as {
      __biaoyue_drawio_disk__?: string;
      __biaoyue_drawio_disk_sha__?: string;
    };
    // mock 的 sha256Hex 在闭包内，这里用磁盘文本重算：直接调用保存会由 mock
    // 校验；为断言「磁盘字节严格等于外部版本」，先记录外部文本本身。
    void w;
    return text;
  }, externalXml);

  const callsBefore = (await drawioSaveCalls(page)).length;

  // ⌘S：base_sha256 仍是打开时的旧值 → mock 校验失败 → 冲突拒收。
  await page.keyboard.press("Meta+s");

  // 可读冲突提示出现。
  await expect(page.getByTestId("drawio-editor-alert")).toBeVisible({
    timeout: 5000,
  });
  await expect(page.getByTestId("drawio-editor-alert")).toContainText("外部");

  // 磁盘字节严格等于外部版本（未覆盖）。
  expect(await drawioDiskText(page)).toBe(externalSha);
  // 冲突在写盘前拒收：调用被记录但磁盘未变（调用数 +1，内容仍是外部版本）。
  expect((await drawioSaveCalls(page)).length).toBe(callsBefore + 1);

  // 编辑仍脏：状态文案仍「有改动」。
  await expect
    .poll(async () => drawioTabDirty(page), { timeout: 8000 })
    .toBe(true);

  // 冲突提示形态留证（真画布 + 可读中文提示）。
  await page.screenshot({ path: `${ART_13}/07-drawio-conflict-error.png` });

  // 取消后无残留：提示可关闭（点提示的关闭按钮或再次保存成功后清）。
  const dismiss = page.getByTestId("drawio-editor-alert-dismiss");
  if (await dismiss.count()) {
    await dismiss.click();
    await expect(page.getByTestId("drawio-editor-alert")).toHaveCount(0);
  }
});

test("drawio 编辑态：脏关闭守卫（有改动拦截 / 无改动不拦截，R-3 / A-3.3）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame);

  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__drawio_changed__ = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; xml?: string } | undefined;
      if (
        d &&
        d.type === "drawio:editor:changed" &&
        typeof d.xml === "string"
      ) {
        (w.__drawio_changed__ as string[]).push(d.xml);
      }
    });
  });

  // 无改动关闭：不拦截（空态不出现拦截浮层）。
  const tab = page.locator("[data-tab-id]", {
    hasText: "sample-fidelity.drawio",
  });
  const closeBtn = tab.first().locator('button[title="关闭 (Cmd+W)"]');
  await tab.first().hover();
  await closeBtn.click();
  await expect(page.getByTestId("drawio-unsaved-close")).toHaveCount(0);
  await expect(
    page.locator("[data-tab-id]", { hasText: "sample-fidelity.drawio" }),
  ).toHaveCount(0);

  // 重新打开 → 编辑 → 造改动。
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await addLabeledShape(page, frame, "脏守卫顶点");
  await waitForChangedXml(page);
  await expect
    .poll(async () => drawioTabDirty(page), { timeout: 8000 })
    .toBe(true);

  // 有改动关闭：被拦截（页签不关闭）。
  const tab2 = page.locator("[data-tab-id]", {
    hasText: "sample-fidelity.drawio",
  });
  const closeBtn2 = tab2.first().locator('button[title="关闭 (Cmd+W)"]');
  await tab2.first().hover();
  await closeBtn2.click();
  const dialog = page.getByTestId("drawio-unsaved-close");
  await expect(dialog).toBeVisible({ timeout: 3000 });
  await expect(
    page.locator("[data-tab-id]", { hasText: "sample-fidelity.drawio" }),
  ).toHaveCount(1);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(1);
  // 拦截浮层形态留证（真画布 + 模态浮层）。
  await page.screenshot({ path: `${ART_13}/08-drawio-dirty-close-guard.png` });

  // 取消：浮层消失，编辑态与改动保留。
  await page.getByTestId("drawio-unsaved-close-cancel").click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => drawioTabDirty(page), { timeout: 8000 })
    .toBe(true);

  // 保存后关闭：不再拦截。
  await page.keyboard.press("Meta+s");
  await expect
    .poll(async () => drawioTabDirty(page), {
      timeout: 8000,
      message: "保存后状态应回到已保存",
    })
    .toBe(false);
  await tab2.first().hover();
  await closeBtn2.click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.locator("[data-tab-id]", { hasText: "sample-fidelity.drawio" }),
  ).toHaveCount(0);
});

test("drawio 编辑态：保存保真（多页页数 + 自定义 mxfile 属性逐字段保留，R-3 / A-3.4）", async ({
  page,
}) => {
  // 自定义 mxfile 属性夹具：host / type / 自定义 attr（agent / custom-key）。
  const customXml = `<mxfile host="app.diagrams.net" type="device" agent="biaoyue-test" custom-key="custom-value"><diagram id="page1" name="Page-1">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="0"/&gt;&lt;mxCell id="1" parent="0"/&gt;&lt;mxCell id="2" value="Start" vertex="1"&gt;&lt;mxGeometry x="100" y="100" width="120" height="60"/&gt;&lt;/mxCell&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram><diagram id="page2" name="Second">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="0"/&gt;&lt;mxCell id="1" parent="0"/&gt;&lt;mxCell id="3" value="Other" vertex="1"&gt;&lt;mxGeometry x="10" y="10" width="80" height="40"/&gt;&lt;/mxCell&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>`;
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_drawio_source__ = ${JSON.stringify(customXml)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openDrawio(page, "/Users/test/custom-attrs.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame);

  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__drawio_changed__ = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; xml?: string } | undefined;
      if (
        d &&
        d.type === "drawio:editor:changed" &&
        typeof d.xml === "string"
      ) {
        (w.__drawio_changed__ as string[]).push(d.xml);
      }
    });
  });

  // 编辑：插入顶点 → 触发保存。
  await addLabeledShape(page, frame, "保真顶点");
  await waitForChangedXml(page);

  await page.keyboard.press("Meta+s");
  await expect
    .poll(async () => (await drawioSaveCalls(page)).length, {
      timeout: 5000,
      message: "应产生一次保存调用",
    })
    .toBe(1);

  const saved = (await drawioSaveCalls(page))[0].content;
  // 解析保存产物，逐字段断言。
  const parsed = await page.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const root = doc.documentElement;
    const diagrams = Array.from(root.getElementsByTagName("diagram"));
    return {
      host: root.getAttribute("host"),
      type: root.getAttribute("type"),
      agent: root.getAttribute("agent"),
      customKey: root.getAttribute("custom-key"),
      pageCount: diagrams.length,
      pageNames: diagrams.map((d) => d.getAttribute("name")),
      hasNewVertex: xml.includes("保真顶点"),
    };
  }, saved);

  expect(parsed.host, "host 属性应保留").toBe("app.diagrams.net");
  expect(parsed.type, "type 属性应保留").toBe("device");
  expect(parsed.agent, "自定义 agent 属性应保留").toBe("biaoyue-test");
  expect(parsed.customKey, "自定义 custom-key 属性应保留").toBe("custom-value");
  expect(parsed.pageCount, "多页页数应严格等于原页数 2").toBe(2);
  expect(parsed.pageNames).toEqual(["Page-1", "Second"]);
  expect(parsed.hasNewVertex, "保存产物应含编辑新增顶点").toBe(true);

  await page.screenshot({ path: `${ART_13}/09-drawio-fidelity-saved.png` });
});

// ── 1.4 安全上限 + 无效文件错误态（R-4 / A-4.1）──────────────

/** 构造超 16MB 的 drawio 文本（大 value 撑爆单文件上限）。 */
function oversizeFileXml(): string {
  const pad = "x".repeat(16 * 1024 * 1024);
  return `<mxfile><diagram id="p1" name="P">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="a" value="${pad}" vertex="1"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>`;
}

/** 构造压缩数据超 8MB 的 drawio 文本（大 base64 串）。 */
function oversizeCompressedXml(): string {
  const pad = "A".repeat(8 * 1024 * 1024 + 1024);
  return `<mxfile><diagram id="p1" name="P" compressed="true">${pad}</diagram></mxfile>`;
}

/** 构造超 100 页的 drawio 文本（101 个 diagram）。 */
function oversizePagesXml(): string {
  let xml = "<mxfile>";
  for (let i = 0; i < 101; i += 1) {
    xml += `<diagram id="p${i}" name="P${i}">&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id="a" vertex="1"/&gt;&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram>`;
  }
  return xml + "</mxfile>";
}

/** 构造超 100,000 元素的 drawio 文本（100,001 个 mxCell，未压缩页转义形态）。 */
function oversizeElementsXml(): string {
  let xml = '<mxfile><diagram id="p1" name="P">';
  xml += "&lt;mxGraphModel&gt;&lt;root&gt;";
  for (let i = 0; i < 100001; i += 1) {
    xml += "&lt;mxCell vertex=&quot;1&quot;/&gt;";
  }
  return xml + "&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>";
}

/** 打开一个 drawio 并尝试进入编辑，返回编辑入口错误文案。 */
async function editErrorText(page: Page): Promise<string> {
  await page.getByTestId("drawio-edit-entry").click();
  const err = page.getByTestId("drawio-edit-error");
  await expect(err).toBeVisible({ timeout: 10000 });
  return (await err.textContent()) ?? "";
}

/** 单个上限用例：打开即整体失败 → 可读错误态，无编辑入口（无半开编辑态）。 */
async function assertOpenLimitFails(
  page: Page,
  name: string,
  xml: string,
  filePath: string,
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_drawio_source__ = ${JSON.stringify(xml)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openDrawio(page, filePath);
  // 整体失败：显示可读中文错误态，不出现编辑入口（无半开编辑态）。
  await expect(page.getByTestId("drawio-error")).toContainText("Draw.io");
  await expect(page.getByTestId("drawio-edit-entry")).toHaveCount(0);
  // 页签已建（openFile 不校验大小），但错误态不再产生额外页签 / 编辑宿主。
  const after = await page.locator("[data-tab-id]").count();
  expect(after, `${name}：页签已建`).toBeGreaterThan(0);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
  await page.screenshot({ path: `${ART_14}/10-drawio-limit-${name}.png` });
}

test("drawio 打开路径：16MB 单文件上限整体失败（R-4 / A-4.1）", async ({
  page,
}) => {
  await assertOpenLimitFails(
    page,
    "16mb",
    oversizeFileXml(),
    "/Users/test/oversize-16mb.drawio",
  );
});

test("drawio 打开路径：8MB 压缩数据上限整体失败（R-4 / A-4.1）", async ({
  page,
}) => {
  await assertOpenLimitFails(
    page,
    "8mb",
    oversizeCompressedXml(),
    "/Users/test/oversize-8mb.drawio",
  );
});

test("drawio 打开路径：100 页上限整体失败（R-4 / A-4.1）", async ({ page }) => {
  await assertOpenLimitFails(
    page,
    "pages",
    oversizePagesXml(),
    "/Users/test/oversize-pages.drawio",
  );
});

test("drawio 打开路径：10 万元素上限整体失败（R-4 / A-4.1）", async ({
  page,
}) => {
  await assertOpenLimitFails(
    page,
    "elements",
    oversizeElementsXml(),
    "/Users/test/oversize-elements.drawio",
  );
});

test("drawio 编辑态：无效文件错误态 + 源文严格不变（R-4 / A-4.2）", async ({
  page,
}) => {
  const malformed = '<mxfile><diagram id="p1" name="P">';
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_drawio_source__ = ${JSON.stringify(malformed)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openDrawio(page, "/Users/test/malformed.drawio");
  await expect(page.getByTestId("drawio-edit-entry")).toBeVisible();

  const message = await editErrorText(page);
  expect(message).toContain("不是有效的 Draw.io 图");
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);

  // 源文严格不变：磁盘模型仍是畸形原文（未被空图覆盖），且错误态不产生保存。
  expect(await drawioDiskText(page), "磁盘模型应为畸形原文").toBe(malformed);
  expect(await drawioSaveCalls(page), "错误态不产生保存调用").toHaveLength(0);

  await page.screenshot({ path: `${ART_14}/11-drawio-malformed-error.png` });
});

test("drawio 编辑态：断网编辑零远程请求 + CSP 零违规（R-4 / A-4.3）", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const url = r.url();
    if (
      !url.startsWith("http://localhost") &&
      !url.startsWith("http://127.0.0.1") &&
      !url.startsWith("data:") &&
      !url.startsWith("blob:")
    ) {
      external.push(url);
    }
  });
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__drawio_csp__ = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        window.__drawio_csp__.push(e.violatedDirective || "unknown");
      });
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await expect(page.getByTestId("drawio-edit-entry")).toBeVisible();

  // 监听宿主收到的编辑回传（须在进入编辑前挂载，否则漏掉首批 changed）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__drawio_changed__ = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; xml?: string } | undefined;
      if (
        d &&
        d.type === "drawio:editor:changed" &&
        typeof d.xml === "string"
      ) {
        (w.__drawio_changed__ as string[]).push(d.xml);
      }
    });
  });

  await page.getByTestId("drawio-edit-entry").click();

  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame);

  // 编辑 → 保存 → 退出，全程零远程。
  await addLabeledShape(page, frame, "断网顶点");
  await waitForChangedXml(page);
  await page.keyboard.press("Meta+s");
  await expect
    .poll(async () => drawioTabDirty(page), {
      timeout: 8000,
      message: "保存后状态应回到已保存",
    })
    .toBe(false);
  await exitDrawioEditing(page);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);

  expect(external, "编辑态远程请求数应为 0").toEqual([]);
  const csp = await page.evaluate(
    () =>
      (window as unknown as { __drawio_csp__?: string[] }).__drawio_csp__ ?? [],
  );
  expect(csp, "CSP 违规数应为 0").toEqual([]);
  expect(consoleErrors, "console error 应为 0").toEqual([]);

  await page.screenshot({ path: `${ART_14}/12-drawio-offline-edit.png` });
});

// ── 2.1 Visio：.vsdx 登记 + 路由编辑表面 + .vsd 可读提示（R-5 / A-5.x）──────────

const ART_21 = path.resolve(process.cwd(), ".artifacts/3433");

mkdirSync(ART_21, { recursive: true });

test("Visio：.vsdx 默认只读预览 → 编辑 → 退出回预览 + 原文件字节不变（R-5 / A-5.1 / 第三轮 #2）", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const url = r.url();
    if (
      !url.startsWith("http://localhost") &&
      !url.startsWith("http://127.0.0.1") &&
      !url.startsWith("data:") &&
      !url.startsWith("blob:")
    ) {
      external.push(url);
    }
  });
  await boot(page);
  await openDrawio(page, "/Users/test/diagram.vsdx");

  // 默认只读预览：无编辑宿主，出现「编辑」入口，只读 viewer 渲染出图内容。
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("drawio-edit-entry")).toBeVisible({
    timeout: 15000,
  });
  const preview = page.frameLocator('[data-testid="drawio-frame"]');
  await expect(page.getByTestId("drawio-frame")).toHaveCount(1);
  await expect(preview.locator("svg").first()).toBeVisible({
    timeout: 20000,
  });

  // 点「编辑」→ 进入可编辑画布。
  await page.getByTestId("drawio-edit-entry").click();
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(1);
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  const canvas = frame.locator(CANVAS).first();
  await expect(canvas).toBeVisible({ timeout: 30000 });
  await ensureCategoryOpen(frame);
  const box = await canvas.boundingBox();
  expect(box, "vsdx 导入后画布应有几何盒").not.toBeNull();
  expect(box!.width, "画布宽应 > 0").toBeGreaterThan(0);
  expect(box!.height, "画布高应 > 0").toBeGreaterThan(0);

  const editable = await frame
    .locator("body")
    .evaluate(
      () =>
        (
          window as unknown as {
            __drawioEditorUi?: {
              editor?: { graph?: { isEnabled?: () => boolean } };
            };
          }
        ).__drawioEditorUi?.editor?.graph?.isEnabled?.() ?? false,
    )
    .catch(() => false);
  expect(editable, "vsdx 导入后画布应可编辑").toBe(true);

  // 退出编辑 → 回到只读预览（不是空白/关闭）。
  await exitDrawioEditing(page);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("drawio-edit-entry")).toBeVisible({
    timeout: 15000,
  });
  await expect(preview.locator("svg").first()).toBeVisible({
    timeout: 15000,
  });

  // 原始 .vsdx 字节严格不变：磁盘 base64 仍是最小夹具。
  const diskB64 = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_vsdx_disk_b64__?: string })
        .__biaoyue_vsdx_disk_b64__ ?? "",
  );
  expect(diskB64.length, "vsdx 磁盘字节应可读").toBeGreaterThan(0);
  const diskBytes = await page.evaluate((b64) => {
    const bin = atob(b64);
    return bin.length;
  }, diskB64);
  expect(diskBytes, "vsdx 磁盘字节长度应保持 2484").toBe(2484);

  await page.screenshot({ path: `${ART_21}/13-vsdx-editing.png` });

  // 断网导入：零远程请求。
  expect(external, "vsdx 导入远程请求数应为 0").toEqual([]);
});

test("Visio：.vsdx 保存产出 .drawio，原 .vsdx 字节不变（R-5 / A-5.4）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/diagram.vsdx");
  await expect(page.getByTestId("drawio-edit-entry")).toBeVisible({
    timeout: 15000,
  });
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame);

  // 宿主监听 changed（200ms 防抖回传）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__drawio_changed__ = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; xml?: string } | undefined;
      if (
        d &&
        d.type === "drawio:editor:changed" &&
        typeof d.xml === "string"
      ) {
        (w.__drawio_changed__ as string[]).push(d.xml);
      }
    });
  });

  // 记录打开时的原始 .vsdx 字节。
  const beforeB64 = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_vsdx_disk_b64__?: string })
        .__biaoyue_vsdx_disk_b64__ ?? "",
  );
  expect(beforeB64.length).toBeGreaterThan(0);

  // 编辑：插入一个顶点 → 触发防抖回传 + dirty。
  await addLabeledShape(page, frame, "vsdx 保存顶点");
  await waitForChangedXml(page);
  await expect
    .poll(async () => drawioTabDirty(page), { timeout: 8000 })
    .toBe(true);

  // ⌘S：vsdx 走另存为，产出 .drawio（mxfile），原 .vsdx 字节严格不变。
  await page.keyboard.press("Meta+s");
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (window as unknown as { __lastSaveAs?: { defaultName?: string } })
              .__lastSaveAs?.defaultName ?? "",
        ),
      { timeout: 8000, message: "应触发另存为" },
    )
    .toContain(".drawio");
  const savedName = await page.evaluate(
    () =>
      (window as unknown as { __lastSaveAs?: { defaultName?: string } })
        .__lastSaveAs?.defaultName ?? "",
  );
  expect(savedName, "另存为文件名应为 .drawio").toMatch(/\.drawio$/);

  // 原 .vsdx 字节严格不变（未被改写为 mxfile）。
  const afterB64 = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_vsdx_disk_b64__?: string })
        .__biaoyue_vsdx_disk_b64__ ?? "",
  );
  expect(afterB64, "原 .vsdx 字节应保持不变").toBe(beforeB64);

  await page.screenshot({ path: `${ART_21}/16-vsdx-saved-drawio.png` });
});

test("Visio：打开 .vsd 显示可读提示，不进入编辑表面（R-5 / A-5.2）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/legacy-diagram.vsd");

  // 可读中文提示出现，编辑表面与画布均不挂载。
  const notice = page.getByTestId("drawio-vsd-unsupported");
  await expect(notice).toBeVisible({ timeout: 10000 });
  await expect(notice).toContainText("离线不支持老式二进制");
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("drawio-editor-frame")).toHaveCount(0);
  await expect(page.getByTestId("drawio-frame")).toHaveCount(0);

  await page.screenshot({ path: `${ART_21}/14-vsd-unsupported.png` });

  // 取消后无残留：关掉页签不产生编辑宿主 / 画布 / 提示。
  const tab = page.locator("[data-tab-id]", {
    hasText: "legacy-diagram.vsd",
  });
  const closeBtn = tab.first().locator('button[title="关闭 (Cmd+W)"]');
  await tab.first().hover();
  await closeBtn.click();
  await expect(
    page.locator("[data-tab-id]", { hasText: "legacy-diagram.vsd" }),
  ).toHaveCount(0);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("drawio-vsd-unsupported")).toHaveCount(0);
});

test("Visio：最近扫描出现 .vsdx（R-5 / A-5.3）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_recent_documents__ = [
        { path: "/Users/test/Documents/架构图.vsdx", title: "架构图.vsdx", openedAt: new Date().toISOString(), excerpt: "" },
        { path: "/Users/test/Documents/笔记.md", title: "笔记.md", openedAt: new Date().toISOString(), excerpt: "" },
      ];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  // 最近扫描出现 .vsdx：门户最近文件卡可见（类型色 / 图标按 design-system:§6）。
  const portalCard = page.locator(
    '[data-recent-path="/Users/test/Documents/架构图.vsdx"]',
  );
  await expect(portalCard.first()).toBeVisible({ timeout: 10000 });

  await page.screenshot({ path: `${ART_21}/15-vsdx-recent.png` });
});

// ── 3.1 新建 Excalidraw 白板命令（命令面板 + 窗格菜单 + 无标题页签 + 首次另存为）──

const ART_31 = path.resolve(process.cwd(), ".artifacts/3429");

mkdirSync(ART_31, { recursive: true });

const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function openPalette(page: Page) {
  await page.keyboard.press(`${MOD}+p`);
  await expect(page.locator('[data-testid="quick-open"]')).toBeVisible();
}

test("新建 Excalidraw 白板：命令面板 → 无标题页签 + 可编辑画布（R-6 / A-6.1）", async ({
  page,
}) => {
  await boot(page);
  const tabsBefore = await page.locator("[data-tab-id]").count();

  await openPalette(page);
  const row = page.locator(
    '[data-quick-group="command"] [data-quick-id="new-excalidraw-file"]',
  );
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(page.locator('[data-testid="quick-open"]')).toHaveCount(0);

  // 无标题页签出现（标题为「未命名」，不含 .excalidraw 后缀）。
  await expect(page.locator("[data-tab-id]")).toHaveCount(tabsBefore + 1);
  const newTab = page.locator("[data-tab-id]").last();
  await expect(newTab.getByTestId("tab-title")).toHaveText("未命名");

  // 直接进入可编辑画布（官方引擎 canvas.interactive 真渲染）。
  const canvas = page.locator(
    ".excalidraw-editor-canvas .excalidraw canvas.interactive",
  );
  await expect(canvas).toHaveCount(1);
  await expect(canvas.first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);

  await page.screenshot({ path: `${ART_31}/01-palette-new-canvas.png` });
});

test("新建 Excalidraw 白板：首次 ⌘S 另存为落盘 .excalidraw，再次 ⌘S 直接覆盖（R-6 / A-6.2）", async ({
  page,
}) => {
  await boot(page);
  await openPalette(page);
  await page
    .locator(
      '[data-quick-group="command"] [data-quick-id="new-excalidraw-file"]',
    )
    .click();

  const canvas = page.locator(
    ".excalidraw-editor-canvas .excalidraw canvas.interactive",
  );
  await expect(canvas.first()).toBeVisible({ timeout: 20000 });

  // 首次 ⌘S：走另存为，落盘 .excalidraw，页签标题变文件名。
  await page.keyboard.press(`${MOD}+s`);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __lastSaveAs?: { defaultName?: string } })
            .__lastSaveAs?.defaultName ?? null,
      ),
    )
    .toBe("未命名.excalidraw");
  const title = page.locator("[data-tab-id]").last().getByTestId("tab-title");
  await expect(title).toHaveText("未命名.excalidraw");

  await page.screenshot({ path: `${ART_31}/02-save-as.png` });

  // 画布可画：拖一个矩形到画布（真实指针事件），元素数增加。
  const box = (await canvas.first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press("r");
  await page.mouse.move(
    box.x + box.width / 2 - 60,
    box.y + box.height / 2 - 40,
  );
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 60,
    box.y + box.height / 2 + 40,
    {
      steps: 8,
    },
  );
  await page.mouse.up();

  // 再次 ⌘S：直接覆盖写（不再走另存为；save_excalidraw_document 被调用）。
  const saveAsBefore = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_saved_files__?: unknown[] })
        .__biaoyue_saved_files__?.length ?? 0,
  );
  const overwriteBefore = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_save_calls__?: unknown[] })
        .__biaoyue_excalidraw_save_calls__?.length ?? 0,
  );
  await page.keyboard.press(`${MOD}+s`);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __biaoyue_saved_files__?: unknown[] })
            .__biaoyue_saved_files__?.length ?? 0,
      ),
    )
    .toBe(saveAsBefore);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_excalidraw_save_calls__?: unknown[];
            }
          ).__biaoyue_excalidraw_save_calls__?.length ?? 0,
      ),
    )
    .toBe(overwriteBefore + 1);

  await page.screenshot({ path: `${ART_31}/03-saved-again.png` });
});

test("新建 Excalidraw 白板：窗格菜单同入口，取消/关闭后无残留（R-6 / A-6.3）", async ({
  page,
}) => {
  await boot(page);
  const tabsBefore = await page.locator("[data-tab-id]").count();

  await page.locator('[data-testid="pane-menu-button"]').first().click();
  const item = page.locator('[data-menu-item="new-excalidraw-file"]');
  await expect(item).toHaveCount(1);
  await item.click();

  await expect(page.locator("[data-tab-id]")).toHaveCount(tabsBefore + 1);
  // 指针移出菜单后按宽限关闭（悬停契约）。
  await page.mouse.move(5, 5);
  await expect(page.locator('[data-testid="pane-menu"]')).toHaveCount(0);
  const canvas = page.locator(
    ".excalidraw-editor-canvas .excalidraw canvas.interactive",
  );
  await expect(canvas.first()).toBeVisible({ timeout: 20000 });

  await page.screenshot({ path: `${ART_31}/04-pane-menu-new-canvas.png` });

  // 关闭页签后无残留（编辑宿主 / 画布卸载）。
  const newTab = page.locator("[data-tab-id]").last();
  const closeBtn = newTab.locator('button[title="关闭 (Cmd+W)"]');
  await newTab.hover();
  await closeBtn.click();
  await expect(page.locator("[data-tab-id]")).toHaveCount(tabsBefore);
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await expect(canvas).toHaveCount(0);
});

test("新建 Excalidraw 白板：⌘N 行为不变（仍新建 Markdown），新命令不占快捷键（R-6 / A-6.4）", async ({
  page,
}) => {
  await boot(page);
  const tabsBefore = await page.locator("[data-tab-id]").count();

  await page.keyboard.press(`${MOD}+n`);
  await expect(page.locator("[data-tab-id]")).toHaveCount(tabsBefore + 1);
  const state = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => {
          tabs: Record<string, { fileKind: string; title: string }>;
        };
      };
    };
    const tabs = Object.values(w.__biaoyue_store__.getState().tabs);
    return tabs[tabs.length - 1];
  });
  expect(state.fileKind).toBe("markdown");
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
});

// ── 3.2 新建 Drawio 图命令（命令面板 + 窗格菜单 + 无标题页签 + 首次另存为）──

const ART_32 = path.resolve(process.cwd(), ".artifacts/3434");

mkdirSync(ART_32, { recursive: true });

async function openDrawioPalette(page: Page) {
  await page.keyboard.press(`${MOD}+p`);
  await expect(page.locator('[data-testid="quick-open"]')).toBeVisible();
}

test("新建 Drawio 图：命令面板 → 无标题页签 + 可编辑画布（R-6 / A-6.1）", async ({
  page,
}) => {
  await boot(page);
  const tabsBefore = await page.locator("[data-tab-id]").count();

  await openDrawioPalette(page);
  const row = page.locator(
    '[data-quick-group="command"] [data-quick-id="new-drawio-file"]',
  );
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(page.locator('[data-testid="quick-open"]')).toHaveCount(0);

  await expect(page.locator("[data-tab-id]")).toHaveCount(tabsBefore + 1);
  const newTab = page.locator("[data-tab-id]").last();
  await expect(newTab.getByTestId("tab-title")).toHaveText("未命名");

  // 直接进入可编辑画布（官方引擎真渲染，非只读）。
  const editorHost = page.getByTestId("drawio-editor-host");
  await expect(editorHost).toHaveCount(1);
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  const canvas = frame.locator(CANVAS).first();
  await expect(canvas).toBeVisible({ timeout: 30000 });
  await ensureCategoryOpen(frame);
  const box = await canvas.boundingBox();
  expect(box, "画布容器应有几何盒").not.toBeNull();
  expect(box!.width, "画布宽应 > 0").toBeGreaterThan(0);
  expect(box!.height, "画布高应 > 0").toBeGreaterThan(0);
  const editable = await frame
    .locator("body")
    .evaluate(
      () =>
        (
          window as unknown as {
            __drawioEditorUi?: {
              editor?: { graph?: { isEnabled?: () => boolean } };
            };
          }
        ).__drawioEditorUi?.editor?.graph?.isEnabled?.() ?? false,
    )
    .catch(() => false);
  expect(editable, "编辑态画布应可编辑（graph.isEnabled() = true）").toBe(true);

  // 真画布可画：从侧栏拖一个形状到画布，元素数增加（空白种子画布无既有图形）。
  const before = await graphCellCount(frame);
  const shape = frame
    .locator(".geSidebarContainer .geItem, .geSidebarContainer .geShape")
    .first();
  await expect(shape).toBeVisible({ timeout: 10000 });
  const shapeBox = await shape.boundingBox();
  const canvasBox = await frame
    .locator(".geDiagramContainer")
    .first()
    .boundingBox();
  await page.mouse.move(
    shapeBox!.x + shapeBox!.width / 2,
    shapeBox!.y + shapeBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    canvasBox!.x + canvasBox!.width / 2,
    canvasBox!.y + canvasBox!.height / 2,
    { steps: 12 },
  );
  await page.mouse.up();
  await expect
    .poll(() => graphCellCount(frame), {
      timeout: 10000,
      message: "拖放后画布节点数应增加",
    })
    .toBeGreaterThan(before);

  await page.screenshot({ path: `${ART_32}/01-palette-new-canvas.png` });
});

test("新建 Drawio 图：首次 ⌘S 另存为落盘 .drawio，再次 ⌘S 直接覆盖（R-6 / A-6.2）", async ({
  page,
}) => {
  await boot(page);
  await openDrawioPalette(page);
  await page
    .locator('[data-quick-group="command"] [data-quick-id="new-drawio-file"]')
    .click();

  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });

  // 首次 ⌘S：走另存为，落盘 .drawio，页签标题变文件名。
  await page.keyboard.press(`${MOD}+s`);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __lastSaveAs?: { defaultName?: string } })
            .__lastSaveAs?.defaultName ?? null,
      ),
    )
    .toBe("未命名.drawio");
  const title = page.locator("[data-tab-id]").last().getByTestId("tab-title");
  await expect(title).toHaveText("未命名.drawio");

  await page.screenshot({ path: `${ART_32}/02-save-as.png` });

  // 画布可画：从侧栏拖一个形状到画布（真实指针事件），元素数增加。
  await ensureCategoryOpen(frame);
  const before = await graphCellCount(frame);
  const shape = frame
    .locator(".geSidebarContainer .geItem, .geSidebarContainer .geShape")
    .first();
  await expect(shape).toBeVisible({ timeout: 10000 });
  const shapeBox = await shape.boundingBox();
  const canvasBox = await frame
    .locator(".geDiagramContainer")
    .first()
    .boundingBox();
  await page.mouse.move(
    shapeBox!.x + shapeBox!.width / 2,
    shapeBox!.y + shapeBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    canvasBox!.x + canvasBox!.width / 2,
    canvasBox!.y + canvasBox!.height / 2,
    { steps: 12 },
  );
  await page.mouse.up();
  await expect
    .poll(() => graphCellCount(frame), {
      timeout: 10000,
      message: "拖放后画布节点数应增加",
    })
    .toBeGreaterThan(before);

  // 再次 ⌘S：直接覆盖写（不再走另存为；save_drawio_document 被调用）。
  const saveAsBefore = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_saved_files__?: unknown[] })
        .__biaoyue_saved_files__?.length ?? 0,
  );
  const overwriteBefore = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_drawio_save_calls__?: unknown[] })
        .__biaoyue_drawio_save_calls__?.length ?? 0,
  );
  await page.keyboard.press(`${MOD}+s`);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __biaoyue_saved_files__?: unknown[] })
            .__biaoyue_saved_files__?.length ?? 0,
      ),
    )
    .toBe(saveAsBefore);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_drawio_save_calls__?: unknown[];
            }
          ).__biaoyue_drawio_save_calls__?.length ?? 0,
      ),
    )
    .toBe(overwriteBefore + 1);

  await page.screenshot({ path: `${ART_32}/03-saved-again.png` });
});

test("新建 Drawio 图：窗格菜单同入口，取消/关闭后无残留（R-6 / A-6.3）", async ({
  page,
}) => {
  await boot(page);
  const tabsBefore = await page.locator("[data-tab-id]").count();

  await page.locator('[data-testid="pane-menu-button"]').first().click();
  const item = page.locator('[data-menu-item="new-drawio-file"]');
  await expect(item).toHaveCount(1);
  await item.click();

  await expect(page.locator("[data-tab-id]")).toHaveCount(tabsBefore + 1);
  // 指针移出菜单触发∪面板并集，按宽限关闭（悬停契约 R3）。
  await page.mouse.move(5, 5);
  await expect(page.locator('[data-testid="pane-menu"]')).toHaveCount(0, {
    timeout: 8000,
  });
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(1);
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });

  await page.screenshot({ path: `${ART_32}/04-pane-menu-new-canvas.png` });

  // 关闭页签后无残留（编辑宿主 / 画布卸载）。
  const newTab = page.locator("[data-tab-id]").last();
  const closeBtn = newTab.locator('button[title="关闭 (Cmd+W)"]');
  await newTab.hover();
  await closeBtn.click();
  await expect(page.locator("[data-tab-id]")).toHaveCount(tabsBefore);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
});

test("新建 Drawio 图：退出编辑真正退出（不自动重挂、不丢改动）（R-6 / A-6.3）", async ({
  page,
}) => {
  await boot(page);
  await openDrawioPalette(page);
  await page
    .locator('[data-quick-group="command"] [data-quick-id="new-drawio-file"]')
    .click();

  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });

  // 拖一个形状，制造未保存改动。
  await ensureCategoryOpen(frame);
  const before = await graphCellCount(frame);
  const shape = frame
    .locator(".geSidebarContainer .geItem, .geSidebarContainer .geShape")
    .first();
  const shapeBox = await shape.boundingBox();
  const canvasBox = await frame
    .locator(".geDiagramContainer")
    .first()
    .boundingBox();
  await page.mouse.move(
    shapeBox!.x + shapeBox!.width / 2,
    shapeBox!.y + shapeBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    canvasBox!.x + canvasBox!.width / 2,
    canvasBox!.y + canvasBox!.height / 2,
    { steps: 12 },
  );
  await page.mouse.up();
  await expect
    .poll(() => graphCellCount(frame), { timeout: 10000 })
    .toBeGreaterThan(before);

  // 退出编辑：应离开编辑态（编辑宿主卸载），且不再自动重挂。
  await exitDrawioEditing(page);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("drawio-editor-frame")).toHaveCount(0);
  await page.waitForTimeout(800);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
});

// ── 4.1 全链重开（QG-6 集成 checkpoint）：保存 → 关闭 → 重开 → 内容为新值 ──────

test("drawio 全链：保存 → 关闭页签 → 重新打开同一路径 → 内容与画布均为新值（4.1）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  const filePath = "/Users/test/reopen-fidelity.drawio";
  await boot(page);
  await openDrawio(page, filePath);
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame);

  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__drawio_changed__ = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; xml?: string } | undefined;
      if (
        d &&
        d.type === "drawio:editor:changed" &&
        typeof d.xml === "string"
      ) {
        (w.__drawio_changed__ as string[]).push(d.xml);
      }
    });
  });

  // 编辑：插入带唯一标记的顶点 → 防抖回传 → ⌘S 落盘。
  await addLabeledShape(page, frame, "重开验收顶点");
  await waitForChangedXml(page);
  const before = await drawioDiskText(page);
  await page.keyboard.press("Meta+s");
  await expect
    .poll(async () => drawioDiskText(page), {
      timeout: 5000,
      message: "⌘S 后磁盘字节应变化",
    })
    .not.toBe(before);
  const savedText = await drawioDiskText(page);
  expect(savedText, "磁盘应含新顶点").toContain("重开验收顶点");
  await expect
    .poll(async () => drawioTabDirty(page), { timeout: 8000 })
    .toBe(false);

  // 关闭页签（已保存 → 不触发脏拦截）。
  const tab = page.locator("[data-tab-id]", {
    hasText: "reopen-fidelity.drawio",
  });
  const closeBtn = tab.first().locator('button[title="关闭 (Cmd+W)"]');
  await tab.first().hover();
  await closeBtn.click();
  await expect(
    page.locator("[data-tab-id]", { hasText: "reopen-fidelity.drawio" }),
  ).toHaveCount(0);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);

  // 重新打开同一路径：默认只读视图应渲染出新顶点（磁盘内容 = 新值）。
  await openDrawio(page, filePath);
  await expect(page.getByTestId("drawio-edit-entry")).toHaveCount(1);
  const readonlyFrame = page.frameLocator('[data-testid="drawio-frame"]');
  await expect
    .poll(
      async () =>
        readonlyFrame
          .locator("svg")
          .first()
          .textContent()
          .catch(() => ""),
      { timeout: 10000, message: "重开后只读画布应渲染新顶点" },
    )
    .toContain("重开验收顶点");

  // 再进编辑态：官方画布同样应含新顶点（编辑源取自磁盘新值）。
  await page.getByTestId("drawio-edit-entry").click();
  const frame2 = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame2.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await waitForEditorUi(frame2);
  await expect
    .poll(
      async () =>
        frame2
          .locator(".geDiagramContainer svg")
          .first()
          .textContent()
          .catch(() => ""),
      { timeout: 10000, message: "重开后编辑画布应含新顶点" },
    )
    .toContain("重开验收顶点");

  // 退出 / 关闭全链零 console error（票面 AC：退出/关闭全链零 console error）。
  expect(consoleErrors, "全链 console error 应为 0").toEqual([]);

  await page.screenshot({ path: `${ART_41}/01-drawio-reopen-newvalue.png` });
});

// ── drawio-editing-feedback（真机反馈修复）验收 ─────────────────────────────
test("drawio 编辑态：默认中文 + 主题跟随 + 全幅画布 + 无页宽边界 + 隐藏文件名 + 无宿主顶栏（R-1 / R-2 / 对账 #1-#6）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });

  // 1) 中文界面：菜单含「文件/编辑」、侧栏含「通用」，不含英文 General。
  const zh = await frame.locator("body").evaluate(() => {
    const w = window as unknown as {
      mxLanguage?: string;
      mxResources?: { get?: (k: string) => string | null };
    };
    return {
      lang: w.mxLanguage,
      menubar: document.querySelector(".geMenubar")?.textContent ?? "",
      resourcesGeneral: w.mxResources?.get?.("general") ?? "",
      resourcesScratchpad: w.mxResources?.get?.("scratchpad") ?? "",
      bodyText: document.body.textContent ?? "",
      pageVisible: (
        window as unknown as {
          __drawioEditorUi?: { editor?: { graph?: { pageVisible?: boolean } } };
        }
      ).__drawioEditorUi?.editor?.graph?.pageVisible,
      fnameDisplay: (
        window as unknown as {
          __drawioEditorUi?: { fnameWrapper?: HTMLElement };
        }
      ).__drawioEditorUi?.fnameWrapper?.style?.display,
      shareDisplay: (
        window as unknown as {
          __drawioEditorUi?: { shareButton?: HTMLElement };
        }
      ).__drawioEditorUi?.shareButton?.style?.display,
      hasExitBtn: !!document.querySelector(".biaoyue-exit-edit"),
    };
  });
  expect(zh.lang, "界面语言应为中文").toBe("zh");
  expect(zh.menubar).toContain("文件");
  expect(zh.resourcesGeneral, "通用形状库名应为中文").toBe("通用");
  expect(zh.resourcesScratchpad, "便笺本名应为中文").toBe("便笺本");
  expect(zh.pageVisible, "页面视图应关闭").toBe(false);
  expect(zh.fnameDisplay, "drawio 顶栏文件名应隐藏").toBe("none");
  expect(zh.shareDisplay, "Share 按钮应隐藏").toBe("none");
  expect(zh.hasExitBtn, "drawio 顶栏应有退出编辑按钮").toBe(true);

  // 2) 宿主顶栏移除（三个 testid 节点数 = 0）。
  expect(await page.getByTestId("drawio-editor-status").count()).toBe(0);
  expect(await page.getByTestId("drawio-editor-save").count()).toBe(0);
  expect(await page.getByTestId("drawio-editor-exit").count()).toBe(0);

  // 3) 编辑态全幅：宿主容器 max-width = none。
  const hostMaxWidth = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="drawio-editor-host"]',
    ) as HTMLElement | null;
    return el ? getComputedStyle(el).maxWidth : "";
  });
  expect(hostMaxWidth).toBe("none");

  // 4) 主题跟随：应用切暗色 → drawio geDarkMode + color-scheme dark；切回亮色恢复。
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expect
    .poll(
      async () =>
        frame.locator(".geEditor").evaluate((el) => ({
          dark: el.classList.contains("geDarkMode"),
          cs: (el as HTMLElement).style.colorScheme,
        })),
      { timeout: 5000 },
    )
    .toEqual({ dark: true, cs: "dark" });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await expect
    .poll(
      async () =>
        frame
          .locator(".geEditor")
          .evaluate((el) => el.classList.contains("geDarkMode")),
      { timeout: 5000 },
    )
    .toBe(false);

  // 5) drawio 顶栏「退出编辑」可用 → 回只读，无残留。
  await exitDrawioEditing(page);
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("drawio-frame")).toHaveCount(1);
});

test("drawio 编辑态：第二轮反馈（标题栏折叠 + 形状名中文 + 主题色/本地字体 + 菜单限高 + 拖入便笺本）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await ensureCategoryOpen(frame);
  await expect
    .poll(
      async () =>
        frame.locator("body").evaluate(
          () =>
            ((
              window as unknown as {
                Menus?: { prototype?: { defaultFonts?: string[] } };
              }
            ).Menus?.prototype?.defaultFonts?.length ?? 0) > 9,
        ),
      { timeout: 8000 },
    )
    .toBe(true);

  const info = await frame.locator("body").evaluate(() => {
    const w = window as unknown as {
      __drawioEditorUi?: { scratchpad?: unknown };
      Menus?: { prototype?: { defaultFonts?: string[] } };
    };
    const labels = Array.from(
      document.querySelectorAll(".geSidebar .geItem[aria-label]"),
    ).map((el) => el.getAttribute("aria-label") ?? "");
    const cs = getComputedStyle(document.documentElement);
    const probe = document.createElement("div");
    probe.className = "mxPopupMenu";
    document.body.appendChild(probe);
    const pop = getComputedStyle(probe);
    const menuRule = { maxHeight: pop.maxHeight, overflowY: pop.overflowY };
    probe.remove();
    const btn = document.querySelector(
      ".geMenubar .geButtonContainer",
    ) as HTMLElement | null;
    const bar = document.querySelector(
      ".geMenubarContainer",
    ) as HTMLElement | null;
    const menubar = document.querySelector(".geMenubar") as HTMLElement | null;
    const exit = document.querySelector(
      ".geMenubar .biaoyue-exit-edit",
    ) as HTMLElement | null;
    return {
      labelsZh: [
        "矩形",
        "圆角矩形",
        "文本框",
        "椭圆形",
        "正方形",
        "流程",
        "文本",
      ].every((x) => labels.includes(x)),
      btnDisplay: btn ? getComputedStyle(btn).display : "missing",
      barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,
      menubarTop: menubar
        ? Math.round(menubar.getBoundingClientRect().top)
        : 99,
      exitInMenubar: !!exit,
      exitTop: exit ? Math.round(exit.getBoundingClientRect().top) : 999,
      primary: cs.getPropertyValue("--primary-color").trim(),
      accent: cs.getPropertyValue("--accent-color").trim(),
      fonts: w.Menus?.prototype?.defaultFonts ?? [],
      scratchpad: !!w.__drawioEditorUi?.scratchpad,
      menuRule,
    };
  });
  const appVars = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const el = document.querySelector(
      '[data-testid="drawio-editor-host"]',
    ) as HTMLElement | null;
    const hs = el ? getComputedStyle(el) : null;
    return {
      accentFill: cs.getPropertyValue("--app-accent-fill").trim(),
      accentSoft: cs.getPropertyValue("--app-accent-soft").trim(),
      padLeft: hs?.paddingLeft ?? "",
      padRight: hs?.paddingRight ?? "",
      padBottom: hs?.paddingBottom ?? "",
    };
  });

  expect(info.labelsZh, "侧栏形状条目名应默认中文").toBe(true);
  expect(info.btnDisplay, "菜单行 Share 按钮容器应隐藏").toBe("none");
  expect(info.barHeight, "标题栏应折叠到菜单行高度").toBeLessThanOrEqual(32);
  expect(info.exitInMenubar, "退出编辑按钮应在菜单行内").toBe(true);
  expect(info.exitTop, "退出编辑按钮应与菜单行同高对齐").toBeLessThanOrEqual(
    info.menubarTop + 4,
  );
  expect(info.primary, "drawio 主色应映射应用 accent fill").toBe(
    appVars.accentFill,
  );
  expect(info.accent, "drawio accent 应映射应用 accent-soft").toBe(
    appVars.accentSoft,
  );
  expect(info.fonts.length, "本地字体应注入字体列表").toBeGreaterThan(9);
  expect(info.fonts).toContain("PingFang SC");
  expect(info.scratchpad, "便笺本应加载").toBe(true);
  expect(info.menuRule.maxHeight, "长菜单应限制在视口高度内").not.toBe("none");
  expect(info.menuRule.overflowY).toBe("auto");
  expect(appVars, "编辑态画布横向/纵向全幅（无宿主 padding）").toMatchObject({
    padLeft: "0px",
    padRight: "0px",
    padBottom: "0px",
  });

  // 拖一个图形到便笺本 → 便笺本数据增加。
  await frame.locator(".biaoyue-cat-back").click();
  await page.waitForTimeout(200);
  await frame.locator('.biaoyue-cat-tile[aria-label="便笺本"]').click();
  await page.waitForTimeout(500);
  const dragPts = await frame.locator("body").evaluate(() => {
    const svg = document.querySelector(".geDiagramContainer svg");
    const dt = document.querySelector(".geDropTarget") as HTMLElement | null;
    if (!svg || !dt) return null;
    const shape = Array.from(svg.querySelectorAll("rect"))
      .map((el) => (el as Element).getBoundingClientRect())
      .find(
        (r) =>
          r.width > 40 &&
          r.width < 400 &&
          r.height > 20 &&
          r.height < 300 &&
          r.x > 240 &&
          r.x < 900 &&
          r.y > 70 &&
          r.y < 700,
      );
    const dr = dt.getBoundingClientRect();
    if (!shape) return null;
    return {
      sx: Math.round(shape.x + shape.width / 2),
      sy: Math.round(shape.y + shape.height / 2),
      tx: Math.round(dr.x + dr.width / 2),
      ty: Math.round(dr.y + dr.height / 2),
    };
  });
  expect(dragPts, "应能定位可见图形与便笺本放置区").not.toBeNull();
  const off = await page.evaluate(() => {
    const f = document.querySelector(
      '[data-testid="drawio-editor-frame"]',
    ) as HTMLElement;
    const r = f.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y) };
  });
  const before = await frame.locator("body").evaluate(
    () =>
      (
        window as unknown as {
          __drawioEditorUi?: {
            scratchpad?: { getData?: () => string };
          };
        }
      ).__drawioEditorUi?.scratchpad?.getData?.()?.length ?? 0,
  );
  const sx = off.x + dragPts!.sx;
  const sy = off.y + dragPts!.sy;
  const tx = off.x + dragPts!.tx;
  const ty = off.y + dragPts!.ty;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 6, sy + 6, { steps: 3 });
  await page.mouse.move(tx, ty, { steps: 25 });
  await page.mouse.up();
  await expect
    .poll(
      async () =>
        frame.locator("body").evaluate(
          () =>
            (
              window as unknown as {
                __drawioEditorUi?: {
                  scratchpad?: { getData?: () => string };
                };
              }
            ).__drawioEditorUi?.scratchpad?.getData?.()?.length ?? 0,
        ),
      { timeout: 5000, message: "拖入图形后便笺本数据应增长" },
    )
    .toBeGreaterThan(before);
});

test("drawio 编辑态：drawio 保存动作联动宿主保存 + 存储持久化重启恢复（R-2 / R-4 / 对账 #5 #8 #12）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__drawio_changed__ = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; xml?: string } | undefined;
      if (
        d &&
        d.type === "drawio:editor:changed" &&
        typeof d.xml === "string"
      ) {
        (w.__drawio_changed__ as string[]).push(d.xml);
      }
    });
  });

  // 1) 在 iframe 写 localStorage → 同步到宿主快照。
  await frame.locator("body").evaluate(() => {
    localStorage.setItem("probeKey", "probeValue");
  });
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const raw = window.localStorage.getItem("biaoyue.drawio-storage.v1");
          try {
            return (
              (JSON.parse(raw ?? "{}") as Record<string, string>).probeKey ?? ""
            );
          } catch {
            return "";
          }
        }),
      { timeout: 5000 },
    )
    .toBe("probeValue");

  // 2) drawio 自身 save 动作（File→Save）→ 宿主保存 + 清未保存状态。
  await addLabeledShape(page, frame, "联动保存顶点");
  await waitForChangedXml(page);
  const callsBefore = (await drawioSaveCalls(page)).length;
  await frame.locator("body").evaluate(() => {
    const ui = (
      window as unknown as {
        __drawioEditorUi?: {
          actions?: { get?: (k: string) => { funct?: () => void } };
        };
      }
    ).__drawioEditorUi;
    ui?.actions?.get?.("save")?.funct?.();
  });
  await expect
    .poll(async () => (await drawioSaveCalls(page)).length, {
      timeout: 8000,
      message: "drawio save 动作应调用宿主保存",
    })
    .toBe(callsBefore + 1);
  await expect
    .poll(
      async () =>
        frame.locator("body").evaluate(() => {
          const w = window as unknown as {
            __drawioEditorUi?: { editor?: { modified?: boolean } };
          };
          return {
            modified: !!w.__drawioEditorUi?.editor?.modified,
            alerts: document.querySelectorAll(".geStatusAlert").length,
          };
        }),
      { timeout: 5000, message: "保存后应清未保存提示" },
    )
    .toEqual({ modified: false, alerts: 0 });

  // 2.5) 把选中图形加入便笺本（官方入口）→ .scratchpad 写入宿主快照。
  await frame.locator("body").evaluate(() => {
    const ui = (
      window as unknown as {
        __drawioEditorUi?: {
          editor?: {
            graph?: {
              model?: {
                getRoot?: () => unknown;
                getChildCount?: (c: unknown) => number;
                getChildAt?: (c: unknown, i: number) => unknown;
                isVertex?: (c: unknown) => boolean;
              };
              setSelectionCell?: (c: unknown) => void;
            };
          };
          addSelectionToScratchpad?: (evt: {
            stopPropagation: () => void;
            preventDefault: () => void;
          }) => void;
        };
      }
    ).__drawioEditorUi;
    const g = ui?.editor?.graph;
    const m = g?.model;
    if (!g || !m?.getRoot || !m.getChildCount || !m.getChildAt) return;
    const root = m.getRoot();
    const layer = m.getChildCount(root) > 0 ? m.getChildAt(root, 0) : null;
    if (!layer) return;
    for (let i = 0; i < m.getChildCount(layer); i += 1) {
      const c = m.getChildAt(layer, i);
      if (m.isVertex?.(c)) {
        g.setSelectionCell?.(c);
        ui?.addSelectionToScratchpad?.({
          stopPropagation: () => undefined,
          preventDefault: () => undefined,
        });
        break;
      }
    }
  });
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          try {
            const raw = JSON.parse(
              window.localStorage.getItem("biaoyue.drawio-storage.v1") ?? "{}",
            ) as Record<string, string>;
            return raw[".scratchpad"] ?? "";
          } catch {
            return "";
          }
        }),
      { timeout: 5000, message: "便笺本内容应持久化到宿主快照" },
    )
    .toContain("mxGraphModel");

  // 3) 重启（页面 reload）后 boot 注入快照：probeKey 仍在、便笺本内容与启用状态恢复。
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame2 = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame2.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  const restored = await frame2.locator("body").evaluate(() => {
    const w = window as unknown as {
      __drawioEditorUi?: {
        isScratchpadEnabled?: () => boolean;
        scratchpad?: { getData?: () => string };
      };
    };
    return {
      probe: localStorage.getItem("probeKey"),
      scratch: !!w.__drawioEditorUi?.isScratchpadEnabled?.(),
      scratchpadLoaded: !!w.__drawioEditorUi?.scratchpad,
      scratchData: w.__drawioEditorUi?.scratchpad?.getData?.() ?? "",
    };
  });
  expect(restored.probe, "重启后 localStorage 快照应恢复").toBe("probeValue");
  expect(restored.scratch, "便笺本应启用").toBe(true);
  expect(restored.scratchpadLoaded, "重启后便笺本应加载").toBe(true);
  expect(restored.scratchData, "重启后便笺本内容应保留").toContain(
    "mxGraphModel",
  );
});

test("drawio 编辑态：切页签回来画布不空白 + 打开另一 drawio 编辑正常（R-5 / 对账 #7）", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_openFile__?: (p: string, c: string, t?: string) => void;
      }
    ).__biaoyue_openFile__?.(
      "/Users/test/sample-fidelity.drawio",
      "",
      "sample-fidelity.drawio",
    );
    (
      window as unknown as {
        __biaoyue_openFile__?: (p: string, c: string, t?: string) => void;
      }
    ).__biaoyue_openFile__?.("/Users/test/other.md", "# hi", "other.md");
  });
  const switchTo = (ext: string) =>
    page.evaluate((e) => {
      const s = (
        window as unknown as {
          __biaoyue_store__?: {
            getState: () => {
              tabs: Record<string, { path?: string }>;
              switchTab: (id: string) => void;
            };
          };
        }
      ).__biaoyue_store__!.getState();
      const id = Object.keys(s.tabs).find((k) => s.tabs[k].path?.endsWith(e));
      if (id) s.switchTab(id);
    }, ext);
  await switchTo(".drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await frame.locator("body").evaluate(() => {
    (window as unknown as { __probeMarker?: string }).__probeMarker = "M1";
  });
  const viewBefore = await frame
    .locator("body")
    .evaluate(
      () =>
        document.querySelector(".geDiagramContainer svg")?.textContent
          ?.length ?? 0,
    );
  expect(viewBefore).toBeGreaterThan(0);

  await switchTo(".md");
  await page.waitForTimeout(400);
  await switchTo(".drawio");
  await page.waitForTimeout(500);
  const afterBack = await frame.locator("body").evaluate(() => ({
    marker: (window as unknown as { __probeMarker?: string }).__probeMarker,
    svgLen:
      document.querySelector(".geDiagramContainer svg")?.textContent?.length ??
      0,
  }));
  expect(afterBack.marker, "切回后 iframe 不应重载").toBe("M1");
  expect(afterBack.svgLen, "切回后画布不应空白").toBeGreaterThan(0);

  // 另一个 drawio 文件编辑也正常（打开新页签并进编辑）。
  await openDrawio(page, "/Users/test/sample-2.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame2 = page.frameLocator(
    '[data-keep-alive-active="true"] [data-testid="drawio-editor-frame"]',
  );
  await expect(frame2.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  const len2 = await frame2
    .locator("body")
    .evaluate(
      () =>
        document.querySelector(".geDiagramContainer svg")?.textContent
          ?.length ?? 0,
    );
  expect(len2).toBeGreaterThan(0);
});

test("drawio 打印：页签右键与 drawio print 动作输出 SVG 而非 XML 源码（R-3 / 对账 #9 #10）", async ({
  page,
}) => {
  await page.addInitScript({
    content: `
      window.__printCalls = 0;
      window.print = () => { window.__printCalls = (window.__printCalls || 0) + 1; };
    `,
  });
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });

  // 1) 页签右键「打印」→ 打印根含 SVG，不含 mxfile 源码，window.print 调用。
  await page.locator('[role="tab"]').first().click({ button: "right" });
  await page.locator('[data-menu-item="print"]').click();
  await expect
    .poll(async () => page.locator("#biaoyue-print-root").count(), {
      timeout: 5000,
    })
    .toBeGreaterThan(0);
  const printHtml = await page
    .locator("#biaoyue-print-root")
    .evaluate((el) => el.innerHTML);
  expect(printHtml).toContain("<svg");
  expect(printHtml).toContain("drawio-print-page");
  expect(printHtml).toContain("viewBox=");
  expect(printHtml).not.toContain("<mxfile");
  expect(
    await page.evaluate(
      () => (window as unknown as { __printCalls?: number }).__printCalls ?? 0,
    ),
  ).toBeGreaterThanOrEqual(1);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("#biaoyue-print-root")).toHaveCount(0);

  // 2) drawio 自身 print 动作 → 同一打印通道。
  await frame.locator("body").evaluate(() => {
    const ui = (
      window as unknown as {
        __drawioEditorUi?: {
          actions?: { get?: (k: string) => { funct?: () => void } };
        };
      }
    ).__drawioEditorUi;
    ui?.actions?.get?.("print")?.funct?.();
  });
  await expect
    .poll(async () => page.locator("#biaoyue-print-root").count(), {
      timeout: 5000,
    })
    .toBeGreaterThan(0);
  const printHtml2 = await page
    .locator("#biaoyue-print-root")
    .evaluate((el) => el.innerHTML);
  expect(printHtml2).toContain("<svg");
  expect(printHtml2).toContain("drawio-print-page");
  expect(printHtml2).toContain("viewBox=");
  expect(printHtml2).not.toContain("<mxfile");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("#biaoyue-print-root")).toHaveCount(0);
});

test("drawio 编辑态：第三轮反馈（便笺本轻提示+拖入、折叠按钮隐藏、字体中文名、图形/分类名中文）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(800);
  const categoryLabels = await frame
    .locator(".biaoyue-cat-tile")
    .evaluateAll((nodes) =>
      nodes.map((n) => n.getAttribute("aria-label") ?? ""),
    );
  for (const label of categoryLabels) {
    await frame.locator(`.biaoyue-cat-tile[aria-label="${label}"]`).click();
    await page.waitForTimeout(250);
    await frame.locator(".biaoyue-cat-back").click();
    await page.waitForTimeout(120);
  }
  await frame.locator('.biaoyue-cat-tile[aria-label="便笺本"]').click();
  await page.waitForTimeout(500);

  const info = await frame.locator("body").evaluate(() => {
    const w = window as unknown as {
      __BI_FONT_LABELS__?: Record<string, string>;
      Menus?: {
        prototype?: {
          defaultFonts?: string[];
          styleChange?: { __biaoyueLabel?: boolean };
        };
      };
      __drawioEditorUi?: { scratchpad?: unknown };
    };
    const labelSet = new Set<string>();
    for (const el of Array.from(document.querySelectorAll("[aria-label]"))) {
      const v = el.getAttribute("aria-label");
      if (v) labelSet.add(v);
    }
    const labels = Array.from(labelSet);
    const cats = Array.from(
      new Set(
        Array.from(document.querySelectorAll(".geTitle")).map((el) =>
          (el.textContent ?? "").trim(),
        ),
      ),
    ).filter(Boolean);
    const collapse = Array.from(
      document.querySelectorAll(".geToolbarContainer .geButton"),
    ).find((b) => (b.getAttribute("title") ?? "").includes("折叠")) as
      HTMLElement | undefined;
    const fullscreen = Array.from(
      document.querySelectorAll(".geToolbarContainer .geButton"),
    ).find((b) => (b.getAttribute("title") ?? "") === "全屏") as
      HTMLElement | undefined;
    return {
      labels,
      cats,
      collapseDisplay: collapse
        ? getComputedStyle(collapse).display
        : "missing",
      fullscreenDisplay: fullscreen
        ? getComputedStyle(fullscreen).display
        : "missing",
      fontLabel: w.__BI_FONT_LABELS__?.["PingFang SC"] ?? "",
      hasFontFamily:
        !!w.Menus?.prototype?.defaultFonts?.includes("PingFang SC"),
      stylePatch: !!w.Menus?.prototype?.styleChange?.__biaoyueLabel,
    };
  });
  for (const zh of [
    "内部存储",
    "数据存储",
    "水平容器",
    "列表项",
    "曲线",
    "双向箭头",
    "虚线",
    "点线",
    "双向连接线",
    "单向连接线",
    "带标签连接线",
    "带符号连接线",
    "文本框",
    "圆角矩形",
  ]) {
    expect(info.labels, `形状条目应有中文名：${zh}`).toContain(zh);
  }
  const untranslated = info.labels.filter(
    (x) =>
      /^[\x20-\x7e]+$/.test(x) &&
      /[A-Za-z]/.test(x) &&
      !/^(draw\.io|UML|BPMN|ER|ES)$/i.test(x),
  );
  expect(untranslated, "默认库形状名不应残留英文").toEqual([]);
  expect(info.cats).toContain("剪贴画 / 计算机");
  expect(info.cats).toContain("数据流图");
  expect(info.cats).not.toContain("Clipart / Computer");
  expect(info.cats).not.toContain("Data Flow Diagram");
  expect(info.collapseDisplay, "折叠 / 展开按钮应隐藏").toBe("none");
  expect(info.fullscreenDisplay, "全屏按钮保留").not.toBe("none");
  expect(info.fontLabel, "中文字体显示中文名").toBe("苹方-简");
  expect(info.hasFontFamily, "字体仍按 family 写入").toBe(true);
  expect(info.stylePatch).toBe(true);

  // 未选中点「添加」→ 轻提示，不出现官方错误弹窗。
  await frame.locator(".geLibraryButton[title='添加']").first().click();
  const addRes = await frame.locator("body").evaluate(() => ({
    toast:
      (document.querySelector(".biaoyue-toast") as HTMLElement | null)
        ?.textContent ?? "",
    errDialog: (document.body.textContent ?? "").includes("未选择任何内容"),
  }));
  expect(addRes.toast).toContain("请先在画布中选中元素");
  expect(addRes.errDialog, "不应出现官方错误弹窗").toBe(false);

  // 拖一个图形到便笺本 → 只新增 1 个条目（无重复）。
  const off = await page.evaluate(() => {
    const r = document
      .querySelector('[data-testid="drawio-editor-frame"]')!
      .getBoundingClientRect();
    return { x: r.x, y: r.y };
  });
  const pts = await frame.locator("body").evaluate(() => {
    const svg = document.querySelector(".geDiagramContainer svg");
    const dt = document.querySelector(".geDropTarget") as HTMLElement | null;
    if (!svg || !dt) return null;
    const shape = Array.from(svg.querySelectorAll("rect"))
      .map((e) => (e as Element).getBoundingClientRect())
      .find(
        (r) =>
          r.width > 40 &&
          r.width < 400 &&
          r.height > 20 &&
          r.height < 300 &&
          r.x > 240 &&
          r.x < 900 &&
          r.y > 70 &&
          r.y < 700,
      );
    if (!shape) return null;
    const dr = dt.getBoundingClientRect();
    return {
      sx: Math.round(shape.x + shape.width / 2),
      sy: Math.round(shape.y + shape.height / 2),
      tx: Math.round(dr.x + dr.width / 2),
      ty: Math.round(dr.y + dr.height / 2),
    };
  });
  expect(pts, "应定位可见图形与便笺本放置区").not.toBeNull();
  const sx = off.x + pts!.sx;
  const sy = off.y + pts!.sy;
  const tx = off.x + pts!.tx;
  const ty = off.y + pts!.ty;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 6, sy + 6, { steps: 3 });
  await page.mouse.move(tx, ty, { steps: 25 });
  await page.mouse.up();
  await expect
    .poll(
      async () =>
        frame.locator("body").evaluate(() => {
          const data = String(
            (
              window as unknown as {
                __drawioEditorUi?: {
                  scratchpad?: { getData?: () => string };
                };
              }
            ).__drawioEditorUi?.scratchpad?.getData?.() ?? "",
          );
          return data.split('"xml"').length - 1;
        }),
      { timeout: 5000, message: "拖入后便笺本应新增且仅新增 1 个条目" },
    )
    .toBe(1);

  // iframe 无 title 悬浮提示（保留 aria-label 可访问名）。
  const frameTitle = await page
    .getByTestId("drawio-editor-frame")
    .getAttribute("title");
  expect(frameTitle ?? "").toBe("");
});

test("drawio 编辑态：第四轮反馈（字体选中框中文名 + 图形中文前置与补词）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(800);

  // 选中一个形状 → 右侧「文本」页签出现字体选择框。
  await frame.locator("body").evaluate(() => {
    const ui = (
      window as unknown as {
        __drawioEditorUi?: {
          editor?: {
            graph?: {
              model?: {
                getRoot: () => unknown;
                getChildCount: (c: unknown) => number;
                getChildAt: (c: unknown, i: number) => unknown;
                isVertex: (c: unknown) => boolean;
              };
              setSelectionCell: (c: unknown) => void;
            };
          };
        };
      }
    ).__drawioEditorUi;
    const g = ui?.editor?.graph;
    const m = g?.model;
    if (!g || !m) return;
    const root = m.getRoot();
    const layer = m.getChildCount(root) > 0 ? m.getChildAt(root, 0) : null;
    if (!layer) return;
    for (let i = 0; i < m.getChildCount(layer); i += 1) {
      const c = m.getChildAt(layer, i);
      if (m.isVertex(c)) {
        g.setSelectionCell(c);
        break;
      }
    }
  });
  await page.waitForTimeout(500);
  await frame.locator("body").evaluate(() => {
    const tab = Array.from(document.querySelectorAll(".geFormatTitle")).find(
      (e) => (e.textContent ?? "").trim() === "文本",
    ) as HTMLElement | undefined;
    tab?.click();
  });
  await page.waitForTimeout(400);
  await frame.locator("body").evaluate(() => {
    const g = (
      window as unknown as {
        __drawioEditorUi?: {
          editor?: {
            graph?: {
              setCellStyles: (k: string, v: string, cells: unknown[]) => void;
              getSelectionCells: () => unknown[];
            };
          };
        };
      }
    ).__drawioEditorUi?.editor?.graph;
    if (g) g.setCellStyles("fontFamily", "PingFang SC", g.getSelectionCells());
  });
  await expect
    .poll(
      async () =>
        frame.locator("body").evaluate(() => {
          const btn = document.querySelector(
            'a.geStyleBtn[title="字体"]',
          ) as HTMLElement | null;
          return (btn?.textContent ?? "").trim();
        }),
      { timeout: 5000, message: "选中字体后字体框应显示中文名" },
    )
    .toBe("苹方-简");
  const modelFont = await frame.locator("body").evaluate(() => {
    const g = (
      window as unknown as {
        __drawioEditorUi?: {
          editor?: {
            graph?: {
              getSelectionCells: () => {
                style?: string;
              }[];
            };
          };
        };
      }
    ).__drawioEditorUi?.editor?.graph;
    const c = g?.getSelectionCells()[0];
    const m = /fontFamily=([^;]+)/.exec(c?.style ?? "");
    return m ? m[1] : "";
  });
  expect(modelFont, "写入模型仍是原 family").toBe("PingFang SC");

  const zh = await frame.locator("body").evaluate(() => {
    const f = (
      window as unknown as { __biaoyueZhTitle?: (s: string) => string }
    ).__biaoyueZhTitle;
    const catTexts = Array.from(document.querySelectorAll(".geTitle")).map(
      (e) => (e.textContent ?? "").trim(),
    );
    return {
      samples: [
        "Drop",
        "Donut",
        "Sad Smiley",
        "Smiley",
        "Neutral Smiley",
        "Flash",
        "iOS Icons",
        "AWS17 / Analytics",
        "Atlassian / Apps",
      ].map((x) => f?.(x) ?? ""),
      cats: catTexts,
    };
  });
  expect(zh.samples).toEqual([
    "水滴",
    "甜甜圈",
    "悲伤笑脸",
    "笑脸",
    "中性笑脸",
    "闪电",
    "图标 iOS",
    "分析 / AWS17",
    "艾特莱森 / 应用",
  ]);
  expect(zh.cats).toContain("图标 iOS");
  expect(zh.cats).toContain("分析 / AWS17");
});

test("drawio 只读预览：⌘+/-/0 缩放画布而非界面字号（第四轮 #2）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await expect(page.getByTestId("drawio-frame")).toHaveCount(1);
  const preview = page.frameLocator('[data-testid="drawio-frame"]');
  await expect(preview.locator("svg").first()).toBeVisible({ timeout: 20000 });
  await page.evaluate(() => {
    const w = window as unknown as { __scales?: number[] };
    w.__scales = [];
    window.addEventListener("message", (ev) => {
      const d = ev.data as { type?: string; scale?: number } | undefined;
      if (d && d.type === "drawio:scale" && typeof d.scale === "number") {
        (w.__scales as number[]).push(d.scale);
      }
    });
  });
  const fontSizeBefore = await page.evaluate(() =>
    document.documentElement.style.getPropertyValue("--editor-font-size"),
  );

  await page.keyboard.press("Meta+=");
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (window as unknown as { __scales?: number[] }).__scales?.length ??
            0,
        ),
      { timeout: 5000 },
    )
    .toBeGreaterThanOrEqual(1);
  const scalePlus = await page.evaluate(() => {
    const a = (window as unknown as { __scales?: number[] }).__scales ?? [];
    return a[a.length - 1];
  });

  await page.keyboard.press("Meta+-");
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (window as unknown as { __scales?: number[] }).__scales?.length ??
            0,
        ),
      { timeout: 5000 },
    )
    .toBeGreaterThanOrEqual(2);
  const scaleMinus = await page.evaluate(() => {
    const a = (window as unknown as { __scales?: number[] }).__scales ?? [];
    return a[a.length - 1];
  });
  expect(scalePlus, "⌘+ 应放大画布").toBeGreaterThan(scaleMinus);

  await page.keyboard.press("Meta+=");
  await page.waitForTimeout(150);
  await page.keyboard.press("Meta+0");
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (window as unknown as { __scales?: number[] }).__scales?.length ??
            0,
        ),
      { timeout: 5000 },
    )
    .toBeGreaterThanOrEqual(4);
  const scaleReset = await page.evaluate(() => {
    const a = (window as unknown as { __scales?: number[] }).__scales ?? [];
    return a[a.length - 1];
  });
  expect(scaleReset, "⌘0 复位到实际大小（100%）").toBeCloseTo(1, 3);

  const fontSizeAfter = await page.evaluate(() =>
    document.documentElement.style.getPropertyValue("--editor-font-size"),
  );
  expect(fontSizeAfter, "不应改全局字号（界面按钮不放大）").toBe(
    fontSizeBefore,
  );
});

test("drawio 编辑态：第五轮反馈（BPMN / ER / Mockup 等图形名汉化补全）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  const samples = await frame.locator("body").evaluate(() => {
    const f = (
      window as unknown as { __biaoyueZhTitle?: (s: string) => string }
    ).__biaoyueZhTitle;
    const titles = [
      "Initiating Message Flow with Decorator",
      "Non-Initiating Message Flow with Decorator",
      "Participant, Initiating, Top with Decorator",
      "Bi-Directional Association",
      "Radiobutton",
      "Checkboxes",
      "Rating",
      "Multi-Instance, Sequential",
      "Multi-Instance, Parallel",
      "Arc",
      "Terminate",
      "Sort/find",
      "URL",
      "VPN",
      "WiFi",
      "Transfer",
      "Compensation-Event Sub-Process, Interrupting, Collapsed",
      "Join/Fork Node",
      "Prev/next button",
      "Provided/Required Interface",
      "Call Sub-Conversation",
    ];
    return titles.map((t) => [t, f?.(t) ?? ""]);
  });
  expect(Object.fromEntries(samples)).toEqual({
    "Initiating Message Flow with Decorator": "带装饰器的发起消息流程",
    "Non-Initiating Message Flow with Decorator": "带装饰器的非发起消息流程",
    "Participant, Initiating, Top with Decorator":
      "带装饰器的参与者，发起，顶部",
    "Bi-Directional Association": "双向关联",
    Radiobutton: "单选按钮",
    Checkboxes: "复选框",
    Rating: "评分",
    "Multi-Instance, Sequential": "多实例，顺序",
    "Multi-Instance, Parallel": "多实例，并行",
    Arc: "圆弧",
    Terminate: "终止",
    "Sort/find": "排序/查找",
    URL: "网址",
    VPN: "虚拟专用网络",
    WiFi: "无线网络",
    Transfer: "传输",
    "Compensation-Event Sub-Process, Interrupting, Collapsed":
      "补偿事件子流程，中断，已折叠",
    "Join/Fork Node": "汇合/分叉节点",
    "Prev/next button": "上一个/下一个按钮",
    "Provided/Required Interface": "提供/必填接口",
    "Call Sub-Conversation": "呼叫子会话",
  });
});

test("drawio 编辑态：图形选择框悬停保护（第三轮 #2）", async ({ page }) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(600);
  const res = await frame.locator("body").evaluate(async () => {
    const w = window as unknown as {
      __drawioEditorUi?: {
        editor: {
          graph: {
            model: {
              getRoot: () => unknown;
              getChildCount: (c: unknown) => number;
              getChildAt: (c: unknown, i: number) => unknown;
              isVertex: (c: unknown) => boolean;
            };
          };
        };
        showShapePicker: (
          x: number,
          y: number,
          cell: unknown,
          cb: () => void,
          horizontal?: boolean,
        ) => unknown;
        hideShapePicker: (force?: boolean) => void;
      };
    };
    const ui = w.__drawioEditorUi;
    if (!ui) return null;
    const m = ui.editor.graph.model;
    const root = m.getRoot();
    const layer = m.getChildCount(root) > 0 ? m.getChildAt(root, 0) : null;
    let cell: unknown = null;
    if (layer) {
      for (let i = 0; i < m.getChildCount(layer); i += 1) {
        const c = m.getChildAt(layer, i);
        if (m.isVertex(c)) {
          cell = c;
          break;
        }
      }
    }
    ui.showShapePicker(300, 200, cell, () => undefined, true);
    const appeared = !!document.querySelector(".geShapePicker");
    // 模拟 hoverIcons reset 触发的立即隐藏：应延迟，不立刻消失。
    ui.hideShapePicker(true);
    const stillAfterImmediate = !!document.querySelector(".geShapePicker");
    const el = document.querySelector(".geShapePicker") as HTMLElement | null;
    el?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 350));
    const stillAfterHover = !!document.querySelector(".geShapePicker");
    el?.dispatchEvent(
      new MouseEvent("mouseout", {
        bubbles: true,
        relatedTarget: document.body,
      }),
    );
    await new Promise((r) => setTimeout(r, 80));
    const goneAfterOut = !document.querySelector(".geShapePicker");
    return { appeared, stillAfterImmediate, stillAfterHover, goneAfterOut };
  });
  expect(res, "编辑器应已就绪").not.toBeNull();
  expect(res!.appeared, "图形选择框应能显示").toBe(true);
  expect(res!.stillAfterImmediate, "触发隐藏时应延迟而非立即消失").toBe(true);
  expect(res!.stillAfterHover, "鼠标进入选择框后应保持可见").toBe(true);
  expect(res!.goneAfterOut, "鼠标离开选择框后应正常关闭").toBe(true);
});

test("drawio 编辑态：第八轮反馈（pako 恢复 stencil/搜索、图片/logo 资产、箭头/电路/徽标名称）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(600);
  const res = await frame.locator("body").evaluate(async () => {
    const w = window as unknown as {
      __biaoyueZhTitle?: (s: string) => string;
      mxStencilRegistry?: {
        stencils: Record<string, unknown>;
        packages: Record<string, unknown>;
        loadStencilSet: (a: string, b: null, c: boolean) => void;
      };
      pako?: unknown;
    };
    const zh = w.__biaoyueZhTitle;
    const samples = [
      "Tailed Arrow with Notch",
      "Notched Arrow",
      "Compensation-Event Sub-Process, Interrupting, Collapsed",
      "PN Diode",
      "Schottky Diode",
      "Field Effect Diode",
      "Four Layer Diode",
      "Garden",
      "N-channel JFET 1",
      "Facebook",
      "Google",
      "Amazon",
      "Box",
      "iOS",
      "JSON",
      "RSS",
    ].map((x) => [x, zh?.(x) ?? ""]);
    let stencilCount = 0;
    try {
      w.mxStencilRegistry?.loadStencilSet(
        "stencils/electrical/diodes.xml",
        null,
        true,
      );
      stencilCount = Object.keys(w.mxStencilRegistry?.stencils ?? {}).length;
    } catch {
      stencilCount = -1;
    }
    const imgLoaded = await new Promise<number>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth);
      img.onerror = () => resolve(0);
      img.src = "img/lib/atlassian/Jira_Logo.svg";
    });
    return { samples, stencilCount, imgLoaded, pako: typeof w.pako };
  });
  expect(res.pako).toBe("object");
  expect(res.stencilCount, "stencil 应可解码加载（pako 恢复）").toBeGreaterThan(
    10,
  );
  expect(res.imgLoaded, "Atlassian logo 图像资产应可加载").toBeGreaterThan(0);
  expect(Object.fromEntries(res.samples)).toMatchObject({
    "Tailed Arrow with Notch": "带缺口带尾箭头",
    "Notched Arrow": "带缺口箭头",
    "Compensation-Event Sub-Process, Interrupting, Collapsed":
      "补偿事件子流程，中断，已折叠",
    "PN Diode": "PN 二极管",
    "Schottky Diode": "肖特基二极管",
    "Field Effect Diode": "场效应二极管",
    "Four Layer Diode": "四层二极管",
    "N-channel JFET 1": "N沟道结型场效应管 1",
    Facebook: "脸书",
    Google: "谷歌",
    Amazon: "亚马逊",
    Box: "盒子",
    iOS: "苹果系统",
    JSON: "轻量数据",
    RSS: "订阅源",
  });

  // 搜索触发搜索索引（pako 解压）不应再报 JSON Parse error。
  const input = frame.locator(".geSidebarContainer input").first();
  await input.fill("图像");
  await page.waitForTimeout(1500);
  const search = await frame.locator("body").evaluate(() => ({
    dialog:
      (document.querySelector(".geDialog") as HTMLElement | null)
        ?.textContent ?? "",
    hasJsonErr: (document.body.textContent ?? "").includes("JSON Parse error"),
  }));
  expect(search.hasJsonErr, "搜索不应报 JSON Parse error").toBe(false);
  expect(search.dialog).not.toContain("JSON Parse error");
});

test("drawio 编辑态：第九轮反馈（高级形状 Sub/Orgchart/Organization、[object Element] 标题修复、流程工程名称）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(600);
  const samples = await frame.locator("body").evaluate(() => {
    const w = window as unknown as {
      __biaoyueZhTitle?: (s: string) => string;
    };
    const titles = [
      "Sub Topic",
      "Orgchart",
      "Organization",
      "Division",
      "Sub Section",
      "Tree Container",
      "Central Idea",
      "Branch",
      "Compressors ISO",
      "Driers",
      "Feeders",
      "Centrifugal Pump 1",
      "Gear Pump",
      "Heat Exchanger",
    ];
    return titles.map((t) => [t, w.__biaoyueZhTitle?.(t) ?? ""]);
  });
  expect(Object.fromEntries(samples)).toMatchObject({
    "Sub Topic": "子主题",
    Orgchart: "组织结构图",
    Organization: "组织",
    Division: "部门",
    "Sub Section": "子区域",
    "Tree Container": "树容器",
    "Central Idea": "中心想法",
    Branch: "分支",
    "Centrifugal Pump 1": "离心泵 1",
    "Gear Pump": "齿轮泵",
    "Heat Exchanger": "热交换器",
  });

  // 展开高级库：不再出现 [object Object]/[object Element] 标题，且 Sub/Orgchart 已中文。
  await frame.locator('.biaoyue-cat-tile[aria-label="高级"]').first().click();
  await page.waitForTimeout(600);
  const labels = await frame
    .locator("body")
    .evaluate(() =>
      Array.from(document.querySelectorAll("[aria-label]")).map(
        (e) => e.getAttribute("aria-label") ?? "",
      ),
    );
  expect(labels.some((x) => x.includes("[object"))).toBe(false);
  expect(labels).toContain("子主题");
  expect(labels).toContain("组织结构图");
  expect(labels).toContain("子区域");
});

test("vsdx 预览加载优化：转换结果缓存 + 离屏导入引擎单例复用（第六轮 #1）", async ({
  page,
}) => {
  await boot(page);
  const contentB64 = readFileSync(
    path.resolve(process.cwd(), "e2e/fixtures/viewers/sample-content.vsdx"),
  ).toString("base64");
  const minimalB64 = await page.evaluate(
    () =>
      (window as unknown as { __MINIMAL_VSDX_BASE64__?: string })
        .__MINIMAL_VSDX_BASE64__ ?? "",
  );
  expect(minimalB64.length, "应可读取最小 vsdx 夹具").toBeGreaterThan(0);
  await page.evaluate(
    ([a, b]) => {
      (
        window as unknown as {
          __biaoyue_vsdx_bytes__?: Record<string, string>;
        }
      ).__biaoyue_vsdx_bytes__ = {
        "/Users/test/a.vsdx": a,
        "/Users/test/b.vsdx": b,
      };
    },
    [contentB64, minimalB64] as const,
  );
  const open = async (path: string) => {
    await page.evaluate((p) => {
      (
        window as unknown as { __biaoyue_openFile__?: Function }
      ).__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
    }, path);
  };
  const cacheKeys = () =>
    page.evaluate(() =>
      Object.keys(localStorage).filter((k) =>
        k.startsWith("biaoyue.vsdx-preview-cache."),
      ),
    );
  const converterCount = () =>
    page.evaluate(
      () =>
        document.querySelectorAll('iframe[data-biaoyue-vsdx-converter="1"]')
          .length,
    );

  await page.evaluate(() => {
    const w = window as unknown as { __sawLoadingText?: boolean };
    w.__sawLoadingText = false;
    const check = () => {
      const text = document.body?.textContent ?? "";
      if (
        text.includes("正在读取 Draw.io 图") ||
        text.includes("正在加载渲染器")
      ) {
        w.__sawLoadingText = true;
      }
    };
    const obs = new MutationObserver(check);
    obs.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    check();
  });
  await open("/Users/test/a.vsdx");
  await expect(page.getByTestId("drawio-edit-entry")).toBeVisible({
    timeout: 15000,
  });
  await expect.poll(cacheKeys, { timeout: 20000 }).toHaveLength(1);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __sawLoadingText?: boolean })
          .__sawLoadingText ?? false,
    ),
    "打开 vsdx 期间不应出现加载文案",
  ).toBe(false);

  // 再开另一个 vsdx：复用同一个离屏转换 iframe（不重复加载 16MB 引擎）。
  await open("/Users/test/b.vsdx");
  await expect.poll(cacheKeys, { timeout: 20000 }).toHaveLength(2);
  expect(await converterCount(), "离屏转换引擎应为单例").toBe(1);

  // 刷新页面（模拟重启后重开）：命中持久缓存，不再创建离屏转换 iframe。
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const w = window as unknown as { __convCreated?: number };
    w.__convCreated = 0;
    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const node of Array.from(m.addedNodes)) {
          if (
            node instanceof HTMLElement &&
            node.getAttribute("data-biaoyue-vsdx-converter") === "1"
          ) {
            w.__convCreated = (w.__convCreated ?? 0) + 1;
          }
        }
      }
    });
    obs.observe(document.body, { childList: true });
  });
  await page.evaluate((b) => {
    (
      window as unknown as {
        __biaoyue_vsdx_bytes__?: Record<string, string>;
      }
    ).__biaoyue_vsdx_bytes__ = { "/Users/test/a.vsdx": b };
  }, contentB64);
  await open("/Users/test/a.vsdx");
  await expect(page.getByTestId("drawio-edit-entry")).toBeVisible({
    timeout: 15000,
  });
  await expect(
    page.frameLocator('[data-testid="drawio-frame"]').locator("svg").first(),
  ).toBeVisible({ timeout: 20000 });
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __convCreated?: number }).__convCreated ?? 0,
    ),
    "缓存命中不应再创建离屏转换 iframe",
  ).toBe(0);
});

test("Visio：含内容 vsdx 夹具导入渲染出形状与文字（R-6 / 对账 #11）", async ({
  page,
}) => {
  const b64 = readFileSync(
    path.resolve(process.cwd(), "e2e/fixtures/viewers/sample-content.vsdx"),
  ).toString("base64");
  await boot(page);
  await page.evaluate((b) => {
    (
      window as unknown as { __biaoyue_vsdx_bytes__?: Record<string, string> }
    ).__biaoyue_vsdx_bytes__ = {
      "/Users/test/diagram.vsdx": b,
    };
  }, b64);
  await openDrawio(page, "/Users/test/diagram.vsdx");
  // 默认只读预览即渲染出导入后的形状与文字（第三轮 #2）。
  const preview = page.frameLocator('[data-testid="drawio-frame"]');
  await expect
    .poll(
      async () =>
        (await preview
          .locator("body")
          .textContent()
          .catch(() => "")) ?? "",
      { timeout: 20000, message: "vsdx 预览应出现夹具文字 Start/End" },
    )
    .toContain("Start");
  const previewText =
    (await preview
      .locator("body")
      .textContent()
      .catch(() => "")) ?? "";
  expect(previewText).toContain("Start");
  expect(previewText).toContain("End");

  // 进入编辑后仍可渲染形状。
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await expect
    .poll(
      async () =>
        frame
          .locator("body")
          .evaluate(
            () =>
              document.querySelector(".geDiagramContainer svg")?.textContent ??
              "",
          ),
      { timeout: 10000, message: "导入后的画布应出现夹具文字 Start/End" },
    )
    .toContain("Start");
  const info = await frame.locator("body").evaluate(() => {
    const g = (
      window as unknown as {
        __drawioEditorUi?: {
          editor?: {
            graph?: {
              model?: {
                getRoot?: () => unknown;
                getChildCount?: (c: unknown) => number;
                getChildAt?: (c: unknown, i: number) => unknown;
              };
            };
          };
        };
      }
    ).__drawioEditorUi?.editor?.graph;
    const m = g?.model;
    let shapes = 0;
    if (m && m.getRoot && m.getChildCount && m.getChildAt) {
      const root = m.getRoot();
      const layer = m.getChildCount(root) > 0 ? m.getChildAt(root, 0) : null;
      if (layer) shapes = m.getChildCount(layer);
    }
    return {
      text:
        document.querySelector(".geDiagramContainer svg")?.textContent ?? "",
      shapes,
    };
  });
  expect(info.text).toContain("Start");
  expect(info.text).toContain("End");
  expect(info.shapes, "应至少渲染 2 个形状").toBeGreaterThanOrEqual(2);
  // 原始 .vsdx 字节不变。
  const disk = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_vsdx_disk_b64__?: string })
        .__biaoyue_vsdx_disk_b64__ ?? "",
  );
  expect(disk).toBe(b64);
});

test("drawio 编辑态：第十轮反馈（整词整体翻译、分类/添加元素窗口中文、现代 Web Icons/Logos）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(600);
  const samples = await frame.locator("body").evaluate(() => {
    const w = window as unknown as {
      __biaoyueZhTitle?: (s: string) => string;
    };
    const titles = [
      "Directed / Directed Data Association",
      "Sankey Link",
      "Jump-In Arrow",
      "Jump-In Arrow 1",
      "bzzzzt",
      "bzzzt",
      "Reboiler",
      "Snake",
      "Engineering",
      "Process Engineering",
      "Electrical",
      "Software",
      "Networking",
      "Other",
    ];
    return titles.map((t) => [t, w.__biaoyueZhTitle?.(t) ?? ""]);
  });
  expect(Object.fromEntries(samples)).toMatchObject({
    "Directed / Directed Data Association": "有向数据关联",
    "Sankey Link": "桑基图连线",
    "Jump-In Arrow": "跳入箭头",
    "Jump-In Arrow 1": "跳入箭头 1",
    bzzzzt: "调用编排活动",
    bzzzt: "调用编排活动",
    Reboiler: "再沸器",
    Snake: "蛇形",
    Engineering: "工程",
    "Process Engineering": "流程工程",
    Electrical: "电路",
    Software: "软件",
    Networking: "网络",
    Other: "其他",
  });

  // 添加元素（更多图形）窗口：分类标题与条目名中文，不再残留英文分类名。
  const more = frame
    .locator('.biaoyue-sidebar-action[title="更多图形"]')
    .first();
  await expect(more).toBeVisible({ timeout: 10000 });
  await more.click();
  await page.waitForTimeout(500);
  const dlg = await frame.locator("body").evaluate(() => ({
    headers: Array.from(
      document.querySelectorAll(".geMoreShapesSectionHeader"),
    ).map((e) => (e.textContent ?? "").trim()),
    items: Array.from(document.querySelectorAll(".geMoreShapesItem")).map((e) =>
      (e.textContent ?? "").trim(),
    ),
  }));
  expect(dlg.headers).toEqual(["标准", "软件", "网络", "商务", "其他"]);
  expect(dlg.items).toEqual(
    expect.arrayContaining([
      "通用",
      "阿里云",
      "谷歌云平台",
      "架构建模 4",
      "价值流图",
      "系统建模语言",
      "威胁建模",
      "流体动力（ISO 1219）",
    ]),
  );
  expect(dlg.items.some((x) => /旧版艾特莱森|旧版思杰|已停用/.test(x))).toBe(
    false,
  );
  expect(
    dlg.items.some((x) =>
      /Alibaba Cloud|Google Cloud|legacy|Atlassian \(/.test(x),
    ),
  ).toBe(false);
  await page.keyboard.press("Escape");

  // 现代 Web Icons / Web Logos：启用该库后展开，条目为当红品牌中文名 + 新 SVG 可加载。
  const pal = await frame.locator("body").evaluate(async () => {
    const w = window as unknown as {
      __drawioEditorUi?: {
        sidebar?: {
          showEntries: (k: string, m: boolean, n: boolean) => void;
        };
      };
    };
    w.__drawioEditorUi?.sidebar?.showEntries("webicons", false, true);
    await new Promise((r) => setTimeout(r, 500));
    return Array.from(document.querySelectorAll(".geTitle"), (e) =>
      (e.textContent ?? "").trim(),
    ).filter((t) => /网页/.test(t));
  });
  expect(pal).toEqual(expect.arrayContaining(["网页图标", "网页徽标"]));
  await frame
    .locator('.biaoyue-cat-tile[aria-label="网页徽标"]')
    .first()
    .click();
  await page.waitForTimeout(1000);
  const web = await frame.locator("body").evaluate(async () => {
    const wrap = document.querySelector(
      '.biaoyue-palette-wrap[data-biaoyue-active="1"]',
    );
    const labels = Array.from(
      wrap?.querySelectorAll(".geItem") ?? [],
      (e) => e.getAttribute("aria-label") || e.getAttribute("title") || "",
    ).filter(Boolean);
    const img = await new Promise<number>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el.naturalWidth);
      el.onerror = () => resolve(0);
      el.src = "resources/brands/wechat.svg";
    });
    return {
      labels,
      items: wrap?.querySelectorAll(".geItem").length ?? 0,
      img,
    };
  });
  expect(web.items).toBeGreaterThanOrEqual(100);
  for (const brand of ["微信", "哔哩哔哩", "小红书", "OpenAI", "Claude"]) {
    expect(
      web.labels.some((x) => x.includes(brand)),
      `应包含现代品牌 ${brand}`,
    ).toBe(true);
  }
  expect(web.labels.some((x) => /Skype|Picasa/.test(x))).toBe(false);
  expect(web.img, "现代品牌 SVG 应可加载").toBeGreaterThan(0);
});

test("drawio 编辑态：第十一轮反馈（箭头/标识/运动名称、现代徽标与图标区分及扩充）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(600);
  const samples = await frame.locator("body").evaluate(() => {
    const w = window as unknown as {
      __biaoyueZhTitle?: (s: string) => string;
    };
    const titles = [
      "Triad Arrow",
      "Quad Arrow",
      "Callout Quad Arrow",
      "Eject",
      "Tape Ejecting",
      "标识 / Sports",
      "Sports",
      "Amphiteater",
      "Cross Country Skiing 1",
      "Jet Ski",
      "Picnic Table 1",
      "Rock Collection",
      "Snow Shoeing",
      "Whale Viewing",
      "Arrow NE",
      "Escalator Down",
      "Cloud Rect",
      "Parallelepiped",
      "Summing Function",
    ];
    return titles.map((t) => [t, w.__biaoyueZhTitle?.(t) ?? ""]);
  });
  expect(Object.fromEntries(samples)).toMatchObject({
    "Triad Arrow": "三向箭头",
    "Quad Arrow": "四向箭头",
    "Callout Quad Arrow": "标注四向箭头",
    Eject: "弹出",
    "Tape Ejecting": "纸带弹出",
    "标识 / Sports": "标识 / 运动",
    Sports: "运动",
    Amphiteater: "露天剧场",
    "Cross Country Skiing 1": "越野滑雪 1",
    "Jet Ski": "水上摩托",
    "Picnic Table 1": "野餐桌 1",
    "Rock Collection": "岩石采集",
    "Snow Shoeing": "雪鞋徒步",
    "Whale Viewing": "观鲸",
    "Arrow NE": "东北箭头",
    "Escalator Down": "下行扶梯",
    "Cloud Rect": "云形矩形",
    Parallelepiped: "平行六面体",
    "Summing Function": "求和功能",
  });

  // 标识/运动与箭头等通用图形库：除多词缩写 TDD/USB 外无英文残留。
  const left = await frame.locator("body").evaluate(() => {
    const w = window as unknown as {
      __biaoyueZhTitle?: (s: string) => string;
      mxStencilRegistry: {
        stencils: Record<string, { desc?: { attrs?: { name?: string } } }>;
        loadStencilSet: (url: string, a: null, b: boolean) => void;
      };
    };
    const zh = w.__biaoyueZhTitle;
    const files = [
      "signs/animals.xml",
      "signs/food.xml",
      "signs/healthcare.xml",
      "signs/nature.xml",
      "signs/people.xml",
      "signs/safety.xml",
      "signs/science.xml",
      "signs/sports.xml",
      "signs/tech.xml",
      "signs/transportation.xml",
      "signs/travel.xml",
      "arrows.xml",
      "basic.xml",
      "flowchart.xml",
    ];
    const st = w.mxStencilRegistry.stencils;
    const out: string[] = [];
    for (const f of files) {
      const before = new Set(Object.keys(st));
      w.mxStencilRegistry.loadStencilSet("stencils/" + f, null, true);
      for (const k of Object.keys(st)) {
        if (before.has(k)) continue;
        const n = st[k]?.desc?.attrs?.name;
        if (!n) continue;
        const t = zh?.(n) ?? "";
        if (/[A-Za-z]{2,}/.test(t)) out.push(n + " => " + t);
      }
    }
    return out;
  });
  expect(left.filter((x) => !/^(TDD|USB) => /.test(x))).toEqual([]);

  // 网页徽标（品牌色圆角底）与网页图标（透明底品牌色图形）互补拆分，共 237 个品牌。
  await frame.locator("body").evaluate(() => {
    (
      window as unknown as {
        __drawioEditorUi?: {
          sidebar?: {
            showEntries: (k: string, m: boolean, n: boolean) => void;
          };
        };
      }
    ).__drawioEditorUi?.sidebar?.showEntries("webicons", false, true);
  });
  await page.waitForTimeout(700);
  const collectPalette = async (label: string) => {
    await frame
      .locator(`.biaoyue-cat-tile[aria-label="${label}"]`)
      .first()
      .click();
    await page.waitForTimeout(700);
    const data = await frame.locator("body").evaluate(() => {
      const wrap = document.querySelector(
        '.biaoyue-palette-wrap[data-biaoyue-active="1"]',
      );
      const items = Array.from(wrap?.querySelectorAll(".geItem") ?? []);
      return {
        n: items.length,
        labels: items.map((e) => e.getAttribute("aria-label") ?? ""),
        imgs: Array.from(wrap?.querySelectorAll("image") ?? []).map(
          (e) => e.getAttribute("xlink:href") || e.getAttribute("href") || "",
        ),
      };
    });
    await frame.locator(".biaoyue-cat-back").first().click();
    await page.waitForTimeout(300);
    return data;
  };
  const logos = await collectPalette("网页徽标");
  const icons = await collectPalette("网页图标");
  expect(logos.n).toBeGreaterThanOrEqual(100);
  expect(icons.n).toBeGreaterThanOrEqual(100);
  expect(logos.n + icons.n).toBe(237);
  expect(
    logos.labels.filter((x) => icons.labels.includes(x)),
    "两套品牌库应互补不重复",
  ).toEqual([]);
  for (const label of [
    "微信",
    "抖音",
    "DeepSeek",
    "Kimi",
    "通义千问",
    "Google Gemini",
    "Perplexity",
    "OpenAI",
    "Claude",
    "网易云音乐",
    "快手",
  ]) {
    expect(logos.labels, `网页徽标应包含 ${label}`).toContain(label);
  }
  for (const label of [
    "Cursor",
    "GitHub Copilot",
    "GitHub",
    "Vercel",
    "Cloudflare",
    "OpenCode",
  ]) {
    expect(icons.labels, `网页图标应包含 ${label}`).toContain(label);
  }
  for (const p of [logos, icons]) {
    expect(p.labels).not.toContain("TikTok");
    expect(p.labels).not.toContain("Windows");
    expect(p.labels.some((x) => /^(Skype|Picasa)$/.test(x))).toBe(false);
  }
  expect(
    logos.imgs.length,
    "网页徽标应使用 brands/ 彩色底资源",
  ).toBeGreaterThan(0);
  expect(
    logos.imgs.every((x) => x.includes("/resources/brands/")),
    "网页徽标应使用 brands/ 彩色底资源",
  ).toBe(true);
  expect(
    icons.imgs.length,
    "网页图标应使用 brand-icons/ 透明底资源",
  ).toBeGreaterThan(0);
  expect(
    icons.imgs.every((x) => x.includes("/resources/brand-icons/")),
    "网页图标应使用 brand-icons/ 透明底资源",
  ).toBe(true);
  const loaded = await frame.locator("body").evaluate(async () => {
    return await Promise.all(
      ["resources/brands/wechat.svg", "resources/brand-icons/wechat.svg"].map(
        (src) =>
          new Promise<number>((resolve) => {
            const im = new Image();
            im.onload = () => resolve(im.naturalWidth);
            im.onerror = () => resolve(0);
            im.src = src;
          }),
      ),
    );
  });
  expect(loaded.every((w) => w > 0)).toBe(true);
});

test("drawio 编辑态：第十二轮反馈（加入 OpenCode/Pi/Orca/Omarchy 等热门 AI 与开发工具品牌）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(frame.locator(CANVAS).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(600);
  await frame.locator("body").evaluate(() => {
    (
      window as unknown as {
        __drawioEditorUi?: {
          sidebar?: {
            showEntries: (k: string, m: boolean, n: boolean) => void;
          };
        };
      }
    ).__drawioEditorUi?.sidebar?.showEntries("webicons", false, true);
  });
  await page.waitForTimeout(700);
  const collectPalette = async (label: string) => {
    await frame
      .locator(`.biaoyue-cat-tile[aria-label="${label}"]`)
      .first()
      .click();
    await page.waitForTimeout(700);
    const data = await frame.locator("body").evaluate(() => {
      const wrap = document.querySelector(
        '.biaoyue-palette-wrap[data-biaoyue-active="1"]',
      );
      const items = Array.from(wrap?.querySelectorAll(".geItem") ?? []);
      return {
        n: items.length,
        labels: items.map((e) => e.getAttribute("aria-label") ?? ""),
      };
    });
    await frame.locator(".biaoyue-cat-back").first().click();
    await page.waitForTimeout(300);
    return data;
  };
  const logos = await collectPalette("网页徽标");
  const icons = await collectPalette("网页图标");
  const allLabels = [...new Set([...logos.labels, ...icons.labels])];
  expect(logos.n + icons.n).toBe(237);
  expect(logos.labels.filter((x) => icons.labels.includes(x))).toEqual([]);
  for (const label of [
    "OpenCode",
    "Pi",
    "Orca",
    "Omarchy",
    "Claude Code",
    "Cline",
    "Amp",
    "Trae",
    "Warp",
    "Zed",
    "VS Code",
    "Neovim",
    "Ghostty",
    "Obsidian",
    "Raycast",
    "Homebrew",
    "Arch Linux",
    "Hyprland",
    "携程",
    "搜狗",
    "月之暗面",
    "魔搭社区",
    "大疆",
    "影石",
    "OPPO",
    "vivo",
    "一加",
    "魅族",
    "联想",
    "荣耀",
    "米哈游",
    "速卖通",
    "Ant Design",
    "Dify",
    "扣子",
    "LM Studio",
    "n8n",
    "vLLM",
    "WorkBuddy",
    "CodeBuddy",
    "Replit",
    "v0",
    "NotebookLM",
    "Framer",
    "Arc",
    "Zen Browser",
    "Vivaldi",
    "GitHub Actions",
    "Jupyter",
    "Kaggle",
  ]) {
    expect(allLabels, `品牌库应包含 ${label}`).toContain(label);
  }
  expect(allLabels).not.toContain("Windows");
  const loaded = await frame.locator("body").evaluate(async () => {
    return await Promise.all(
      [
        "resources/brands/opencode.svg",
        "resources/brands/pi.svg",
        "resources/brands/orca.svg",
        "resources/brands/omarchy.svg",
        "resources/brands/workbuddy.svg",
        "resources/brand-icons/opencode.svg",
        "resources/brand-icons/pi.svg",
        "resources/brand-icons/orca.svg",
        "resources/brand-icons/omarchy.svg",
        "resources/brand-icons/workbuddy.svg",
      ].map(
        (src) =>
          new Promise<number>((resolve) => {
            const im = new Image();
            im.onload = () => resolve(im.naturalWidth);
            im.onerror = () => resolve(0);
            im.src = src;
          }),
      ),
    );
  });
  expect(loaded.every((w) => w > 0)).toBe(true);
  const brandDir = path.resolve(
    process.cwd(),
    "public/viewers/drawio/editor/resources/brands",
  );
  expect(readFileSync(path.join(brandDir, "pi.svg"), "utf-8")).toContain(
    "#F09082",
  );
  const orcaSvg = readFileSync(path.join(brandDir, "orca.svg"), "utf-8");
  expect(orcaSvg).toContain("#242424");
  expect(orcaSvg).not.toContain('d="path1"');
  expect(orcaSvg).toMatch(/d="m /);
  expect(readFileSync(path.join(brandDir, "workbuddy.svg"), "utf-8")).toContain(
    "M2.2 5h3.4",
  );
});
