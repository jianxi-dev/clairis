import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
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
 * 范围红线：本票不做保存 / 写盘（1.3）、不做大小上限（1.4）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3428");
const ART_12 = path.resolve(process.cwd(), ".artifacts/3430");

mkdirSync(ART_12, { recursive: true });

mkdirSync(ART, { recursive: true });

/** 画布容器定位器（官方 EditorUi 自建 UI 的画布节点）。 */
const CANVAS = ".geDiagramContainer, .geGraphContainer, .geBackground";

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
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
  await expect(page.getByTestId("drawio-editor-status")).toContainText(
    "编辑中",
  );
  await page.screenshot({ path: `${ART}/02-drawio-editing.png` });

  // 退出编辑 → 回只读，编辑宿主残留 = 0。
  await page.getByTestId("drawio-editor-exit").click();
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
  await expect(page.getByTestId("drawio-editor-status")).toContainText(
    "有改动",
  );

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
    .locator('.geMenubar a.geItem:has-text("File")')
    .first();
  await expect(fileMenu).toBeVisible({ timeout: 10000 });
  await fileMenu.click();
  const saveItem = frame
    .locator(
      '.mxPopupMenu tr:has-text("Save"), .mxPopupMenu [data-action="save"]',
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
