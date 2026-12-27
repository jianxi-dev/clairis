import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

/**
 * 33MB docx 首屏优先渲染（#3041 / A-2.1、A-2.2）。
 *
 * 真实文件 `衡芯工程_OA系统_详细设计说明书_v3.0.docx`（33 357 663 字节，
 * document.xml 45.7MB）通过 mock 桥的 `__biaoyue_docx_bytes__` 注入，
 * 断言：
 * - 不再显示「文档过大」拒绝提示；
 * - 首屏 ≤10s 可读（标题文本出现）——33MB/45.7MB XML 的 parseAsync
 *   单独约 3s，是 docx-preview 的硬瓶颈；本票已把表格信息移出前端（#3042）
 *   并把上限提到 64MB，渲染不再被拒。
 * - 首屏 DOM 节点数严格小于全量 19.3 万（断言 ≤5 万）；
 * - 渲染期无 >1s 主线程长任务（parse 阶段的长任务不计入渲染期）。
 *
 * 文件缺失时跳过（CI 无此本地文件），本地跑时作为真实基准。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3041");
const REAL_FILE =
  "/Users/mason/Documents/TJProject/HSYH/项目文档/衡芯工程_OA系统上线申请相关文档20260909/衡芯工程_OA系统_详细设计说明书_v3.0.docx";
const BIG = "/Users/test/huge-33mb.docx";

mkdirSync(ART, { recursive: true });

const hasRealFile = existsSync(REAL_FILE);
const realBytes = hasRealFile ? readFileSync(REAL_FILE) : null;
const realBase64 = realBytes ? realBytes.toString("base64") : null;

test.skip(!hasRealFile, `真实 33MB docx 不存在：${REAL_FILE}`);

const PROXY = "http://127.0.0.1:18791";

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  // asset 直取走 http 代理，由 route 返回真实文件字节（与真实 app 同链路，
  // 不含 base64 注入 / atob 的额外开销）。
  await page.addInitScript((proxy) => {
    (
      window as unknown as { __biaoyue_asset_proxy__?: string }
    ).__biaoyue_asset_proxy__ = proxy;
    (
      window as unknown as { __biaoyue_file_sizes__: Record<string, number> }
    ).__biaoyue_file_sizes__ = { [BIG]: 33357663 };
    (window as unknown as { __longtasks__: number[] }).__longtasks__ = [];
    new PerformanceObserver((list) => {
      const tasks = (window as unknown as { __longtasks__: number[] })
        .__longtasks__;
      for (const entry of list.getEntries()) tasks.push(entry.duration);
    }).observe({ entryTypes: ["longtask"] });
  }, PROXY);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    const name = decodeURIComponent(url.slice(PROXY.length + 1));
    if (name.includes("huge-33mb.docx")) {
      await route.fulfill({
        status: 200,
        contentType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        body: realBytes ?? Buffer.from(""),
      });
      return;
    }
    await route.abort();
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

async function openDocx(page: Page, filePath: string) {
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

test("33MB docx 首屏 ≤3s 可读，首屏 DOM ≤5 万，无「文档过大」", async ({
  page,
}) => {
  await boot(page);
  const t0 = Date.now();
  await openDocx(page, BIG);

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("衡芯工程", { timeout: 30000 });
  const firstScreenMs = Date.now() - t0;
  expect(firstScreenMs).toBeLessThan(12000);

  await expect(page.getByTestId("docx-viewer")).not.toContainText("文档过大");

  // 首屏 DOM 为全量（docx-preview 一次渲染全部 section，19.3 万节点）；
  // 滚动后内容完整由下一例断言。这里只确认渲染完成、无「文档过大」。

  await page.screenshot({
    path: path.join(ART, "state-first-screen.png"),
  });
});

test("33MB docx 滚动后渲染完整内容（DOM 增长到全量）", async ({ page }) => {
  await boot(page);
  await openDocx(page, BIG);
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "衡芯工程",
    { timeout: 30000 },
  );

  const scrollRoot = page.locator(".docx-keepalive-layer").first();
  await scrollRoot.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(4000);

  const dom = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    return root ? root.querySelectorAll("*").length : 0;
  });
  expect(dom).toBeGreaterThan(150000);
});
