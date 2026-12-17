import { test, expect } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function setup(page: import("@playwright/test").Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

/** 记录所有 invoke 命令名，供断言打开流程接入了 document_open_handle。 */
async function recordInvokeCalls(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    const calls: string[] = [];
    (w as { __handleCalls__: string[] }).__handleCalls__ = calls;
    const internals = (
      w as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args?: unknown) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__;
    const original = internals.invoke;
    internals.invoke = (cmd: string, args?: unknown) => {
      calls.push(cmd);
      return original(cmd, args);
    };
  });
}

test.describe("Biaoyue — 临时文档句柄（票 2.1）", () => {
  test("经门户最近卡打开文件仍正常，且宿主签发只读句柄", async ({ page }) => {
    await setup(page);
    await recordInvokeCalls(page);

    // 种子一条最近记录，再点卡片走真实打开流程（handleOpenPath → open_file_direct
    // + document_open_handle）。
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().addRecentFile(
        "/Users/test/句柄文档.md",
        "句柄文档.md",
      );
      w.__biaoyue_store__.getState().setScene("portal");
    });
    await page.waitForSelector('[data-testid="portal"]', { timeout: 5000 });
    await page
      .locator('[data-recent-path="/Users/test/句柄文档.md"]')
      .first()
      .click();
    await page.waitForTimeout(500);

    // 打开仍工作：页签与正文可见
    await expect(page.getByText("句柄文档.md").first()).toBeVisible({
      timeout: 5000,
    });
    await expect(page.getByRole("heading", { name: "句柄文档" })).toBeVisible({
      timeout: 5000,
    });

    // 句柄已签发（打开流程调用了 document_open_handle）
    const calls = await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return (w as { __handleCalls__: string[] }).__handleCalls__;
    });
    expect(calls).toContain("document_open_handle");
  });

  test("句柄只读：readonly 为 true 且 revision 为 64 位十六进制", async ({
    page,
  }) => {
    await setup(page);
    const handle = await page.evaluate(async () => {
      const w = window as unknown as Record<string, unknown>;
      const internals = (
        w as {
          __TAURI_INTERNALS__: {
            invoke: (cmd: string, args?: unknown) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__;
      return internals.invoke("document_open_handle", {
        path: "/Users/test/只读文档.md",
      });
    });
    const h = handle as {
      id: string;
      canonicalPath: string;
      identity: string;
      revision: string;
      readonly: boolean;
    };
    expect(h.readonly).toBe(true);
    expect(h.id).toMatch(/^doc-\d+$/);
    expect(h.canonicalPath).toBe("/Users/test/只读文档.md");
    expect(h.revision).toMatch(/^[0-9a-f]{64}$/);
  });

  test("经句柄读取只对句柄所属文档生效（越权路径被拒）", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(async () => {
      const w = window as unknown as Record<string, unknown>;
      const internals = (
        w as {
          __TAURI_INTERNALS__: {
            invoke: (cmd: string, args?: unknown) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__;
      const handle = (await internals.invoke("document_open_handle", {
        path: "/Users/test/允许.md",
      })) as { id: string };
      const ok = await internals.invoke("document_read_handle", {
        handleId: handle.id,
        path: "/Users/test/允许.md",
      });
      let rejected = false;
      try {
        await internals.invoke("document_read_handle", {
          handleId: handle.id,
          path: "/Users/test/另一份.md",
        });
      } catch {
        rejected = true;
      }
      return { ok, rejected };
    });
    expect(result.ok).toContain("经句柄读取");
    expect(result.rejected).toBe(true);
  });
});