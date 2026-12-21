import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * viewer-open-performance/2.1（#3039）：docx/pdf 二进制传输走 asset URL + fetch。
 *
 * docx / pdf 打开时 `read_file_base64` 调用严格为 0；convertFileSrc 指向本地
 * http 代理（__biaoyue_asset_proxy__），由 page.route 返回真实夹具字节，覆盖
 * 正常 / 损坏或缺失 / 非 Tauri 三态。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const PROXY = "http://127.0.0.1:18765";
const DOCX_FIXTURE = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/viewers/sample-fidelity.docx"),
);
const PDF_FIXTURE = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/mini.pdf"),
);

function pathFromProxyUrl(url: string): string {
  const rest = url.slice(PROXY.length + 1).split("?")[0] ?? "";
  return decodeURIComponent(rest);
}

async function boot(
  page: Page,
  options: { failPaths?: string[] } = {},
): Promise<void> {
  const failPaths = options.failPaths ?? [];
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(
    (config) => {
      const w = window as unknown as Record<string, unknown>;
      w.__biaoyue_asset_proxy__ = config.proxy;
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (cmd: string, args?: unknown) => unknown;
          };
        }
      ).__TAURI_INTERNALS__;
      const originalInvoke = internals.invoke;
      const invokeCounts: Record<string, number> = {};
      w.__invoke_counts__ = invokeCounts;
      internals.invoke = function (cmd: string, args?: unknown) {
        invokeCounts[cmd] = (invokeCounts[cmd] ?? 0) + 1;
        return originalInvoke.call(internals, cmd, args);
      };
      const originalFetch = window.fetch.bind(window);
      const fetchCalls: string[] = [];
      w.__fetch_calls__ = fetchCalls;
      window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
        fetchCalls.push(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url,
        );
        return originalFetch(input, init);
      };
    },
    { proxy: PROXY },
  );
  await page.route(`${PROXY}/**`, async (route) => {
    const filePath = pathFromProxyUrl(route.request().url());
    if (failPaths.includes(filePath)) {
      await route.fulfill({
        status: 404,
        headers: { "access-control-allow-origin": "*" },
        body: "not found",
      });
      return;
    }
    const isPdf = /\.pdf$/i.test(filePath);
    await route.fulfill({
      status: 200,
      headers: {
        "content-type": isPdf ? "application/pdf" : "application/octet-stream",
        "access-control-allow-origin": "*",
      },
      body: isPdf ? PDF_FIXTURE : DOCX_FIXTURE,
    });
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

async function openFile(page: Page, filePath: string): Promise<void> {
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

async function counts(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return {
      invokes: (w.__invoke_counts__ ?? {}) as Record<string, number>,
      fetches: (w.__fetch_calls__ ?? []) as string[],
    };
  });
}

test("docx 正常打开：经 asset URL fetch，read_file_base64 严格 0 次", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/proxy-fidelity.docx");
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "Sample Fidelity Document",
  );

  const { invokes, fetches } = await counts(page);
  expect(invokes.read_file_base64 ?? 0).toBe(0);
  expect(invokes.read_docx_structure_document ?? 0).toBeGreaterThanOrEqual(1);
  expect(fetches).toContain(
    `${PROXY}/${encodeURIComponent("/Users/test/proxy-fidelity.docx")}`,
  );
});

test("pdf 正常打开：经 asset URL fetch，read_file_base64 严格 0 次", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/doc.pdf");

  const viewer = page.locator("embedpdf-container");
  await expect(viewer).toHaveCount(1);
  await expect
    .poll(() => viewer.locator("img[src^='blob:']").count(), {
      timeout: 15000,
    })
    .toBeGreaterThanOrEqual(1);

  const { invokes, fetches } = await counts(page);
  expect(invokes.read_file_base64 ?? 0).toBe(0);
  expect(fetches).toContain(
    `${PROXY}/${encodeURIComponent("/Users/test/doc.pdf")}`,
  );
});

test("asset 读取失败（文件不存在/无权限）：docx 给出可读错误且不白屏", async ({
  page,
}) => {
  const missing = "/Users/test/missing.docx";
  await boot(page, { failPaths: [missing] });
  await openFile(page, missing);

  const viewer = page.getByTestId("docx-viewer");
  await expect(viewer).toContainText("无法读取文件");
  await expect(viewer).toContainText("文件不存在或无权限");
  await expect(page.getByTestId("docx-viewer-content")).toHaveCount(0);

  const { invokes } = await counts(page);
  expect(invokes.read_file_base64 ?? 0).toBe(0);
});

test("asset 读取失败：pdf 给出可读错误且不白屏", async ({ page }) => {
  const missing = "/Users/test/missing.pdf";
  await boot(page, { failPaths: [missing] });
  await openFile(page, missing);

  await expect(page.getByText("无法预览 PDF")).toBeVisible();
  await expect(page.getByText(/无法读取文件/)).toBeVisible();

  const { invokes } = await counts(page);
  expect(invokes.read_file_base64 ?? 0).toBe(0);
});

test("非 Tauri 环境：docx / pdf 保留既有降级文案，不发读请求", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  await openFile(page, "/Users/test/non-tauri.docx");
  await expect(page.getByTestId("docx-viewer")).toContainText(
    "无法预览：非桌面环境",
  );

  await openFile(page, "/Users/test/non-tauri.pdf");
  await expect(
    page.getByText("无法预览 PDF：需在 Tauri 桌面环境中运行"),
  ).toBeVisible();
});
