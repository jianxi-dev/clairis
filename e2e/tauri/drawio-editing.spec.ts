import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * drawio 编辑入口（drawio-editing 1.1 / R-1）。
 *
 * 四态：默认只读（无编辑 chunk）→ 点「编辑」→ 官方编辑器在 sandbox iframe 内
 * 渲染可编辑画布 → 退出回只读。断言：
 * - 默认只读视图出现唯一「编辑」入口（data-testid="drawio-edit-entry"）；
 * - 点「编辑」后编辑宿主出现，iframe sandbox="allow-scripts" 无 allow-same-origin；
 * - 编辑态零远程请求、零 CSP 违规；
 * - 退出编辑回只读，编辑宿主残留 = 0。
 *
 * 范围红线：本票不做保存 / 防抖 / 上限，编辑态改动暂存内存，退出丢弃。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3428");

mkdirSync(ART, { recursive: true });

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

test("drawio 编辑入口：默认只读 → 编辑 → 退出回只读（R-1 / A-1.1）", async ({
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
  // 默认只读：无编辑宿主。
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
  // 只读 iframe 隐藏（编辑态独占）。
  await expect(page.getByTestId("drawio-frame")).toHaveCount(0);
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

  // 点「编辑」后才加载编辑引擎。
  await page.getByTestId("drawio-edit-entry").click();
  await expect(page.getByTestId("drawio-editor-host")).toHaveCount(1);
  await page.waitForTimeout(500);
  expect(editorRequests.length).toBeGreaterThan(0);
});
