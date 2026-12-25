import { test, expect, type Page } from "@playwright/test";

/**
 * 真机反馈第 3 轮回归（pptx-real-device-fixes）：
 * - D12 标点压缩 + 避头尾：括号孤行 / 行头逗号 / 多一行溢出。
 * - D13 run 合并丢样式：相邻同字号同色 run 一普通一斜体，斜体不得丢。
 * - D14 正文页选中态：与右侧缩略图选中同步。
 *
 * 夹具走 window.__biaoyue_pptx_slides__ + __biaoyue_openFile__（同
 * pptx-device-fixes.spec.ts），不依赖真实文件系统。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SLIDES = [
  {
    title: "标点压缩与避头尾",
    blocks: [],
    width: 12192000,
    height: 6858000,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        shapeId: 1,
        x: 9656965,
        y: 4000000,
        w: 2112000,
        h: 1261860,
        padding: [45720, 91440, 45720, 91440],
        paragraphs: [
          {
            // 真实 deck（信创 slide13）参数：16pt，可用宽 1785124。
            // 修复前 9em 估宽把 ） 挤成孤行。
            runs: [
              { text: "中信银行", size: 16, color: "#262626" },
              { text: "（大信创）", size: 16, color: "#262626", italic: true },
            ],
          },
        ],
      },
      {
        kind: "shape",
        shapeId: 2,
        x: 7438728,
        y: 1000000,
        w: 4417912,
        h: 1672253,
        padding: [45720, 91440, 45720, 91440],
        paragraphs: [
          {
            // 真实 deck（协同 slide42 客户需求框）para1。
            runs: [
              { text: "在", size: 16, color: "#000000" },
              {
                text: "非信创环境财务司、人事司等司局",
                size: 16,
                color: "#000000",
                bold: true,
              },
              {
                text: "已在司局范围内使用协同办公系统（公文、审批、文档等）。",
                size: 16,
                color: "#000000",
              },
            ],
          },
          {
            runs: [
              { text: "在本次", size: 16, color: "#000000" },
              { text: "AQKK", size: 16, color: "#000000" },
              {
                text: "试点建设中，致远作为核心供应商，",
                size: 16,
                color: "#000000",
              },
              { text: "承建总局", size: 16, color: "#C00000" },
              { text: "13", size: 16, color: "#C00000" },
              {
                text: "个司局的公文处理与协同办公系统建设",
                size: 16,
                color: "#C00000",
              },
              { text: "。", size: 16, color: "#000000" },
            ],
          },
        ],
      },
    ],
  },
  {
    title: "第二页",
    blocks: [],
    width: 12192000,
    height: 6858000,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        shapeId: 3,
        x: 914400,
        y: 914400,
        w: 6000000,
        h: 800000,
        paragraphs: [
          {
            runs: [
              { text: "普通", size: 28, color: "#262626" },
              { text: "斜体", size: 28, color: "#262626", italic: true },
            ],
          },
        ],
      },
    ],
  },
  {
    title: "第三页",
    blocks: [],
    width: 12192000,
    height: 6858000,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        shapeId: 4,
        x: 914400,
        y: 914400,
        w: 6000000,
        h: 800000,
        paragraphs: [
          {
            runs: [{ text: "第三页正文", size: 28, color: "#262626" }],
          },
        ],
      },
    ],
  },
];

async function openFile(page: Page, path: string, content: string) {
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, c, p.split("/").pop() ?? p);
    },
    [path, content],
  );
  await page.waitForTimeout(300);
}

test("pptx 第 3 轮真机修复：标点压缩 / 避头尾 / 斜体保留 / 正文页选中态", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_slides__ = ${JSON.stringify(SLIDES)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/round3.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(3);

  // ── D12：括号不孤行（中信银行（大信创）整段一行） ──
  const bankText = page
    .locator('[data-testid="pptx-slide"][data-slide-index="0"] .pptx-shape-text')
    .first();
  await expect(bankText).toContainText("中信银行（大信创）");
  const bankLines = await bankText.locator(".pptx-paragraph").count();
  expect(bankLines).toBe(1);

  // ── D13：相邻同字号同色 run，斜体不得被合并丢失 ──
  const bankRuns = await bankText.locator(".pptx-paragraph > span").evaluateAll(
    (els) => els.map((el) => getComputedStyle(el).fontStyle),
  );
  expect(bankRuns).toContain("italic");
  expect(bankRuns).toContain("normal");

  // ── D12：客户需求框 para1 两行、para2 行头不落闭区间标点 ──
  const demandBox = page.locator(
    '[data-testid="pptx-slide"][data-slide-index="0"] .pptx-shape-text',
  );
  const boxes = await demandBox.evaluateAll((els) =>
    els.map((el) => el.textContent ?? ""),
  );
  const customer = boxes.find((t) => t.includes("非信创环境"));
  expect(customer).toBeTruthy();
  expect(customer).toContain("已在司局范围内使用协同办公系统（公文、审批、文档等）。");

  const paraLineTexts = await page
    .locator(
      '[data-testid="pptx-slide"][data-slide-index="0"] .pptx-shape-text:nth-of-type(2) .pptx-paragraph',
    )
    .evaluateAll((els) => els.map((el) => el.textContent ?? ""));
  const headForbidden = ["）", "，", "。", "、", "；", "：", "？", "！"];
  for (const line of paraLineTexts) {
    expect(headForbidden).not.toContain(line.trimStart()[0] ?? "");
  }

  // ── D14：正文页选中态与缩略图同步 ──
  const activeSlide = page.locator('[data-slide-active="true"]');
  await expect(activeSlide).toHaveCount(1);
  await expect(activeSlide).toHaveAttribute("data-slide-index", "0");
  const activeThumbs = page.locator(".pptx-thumbnail.is-active");
  await expect(activeThumbs).toHaveCount(1);

  await page.getByTestId("pptx-viewer").click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 3 页");
  await expect(activeSlide).toHaveCount(1);
  await expect(activeSlide).toHaveAttribute("data-slide-index", "1");
  await expect(activeThumbs).toHaveCount(1);

  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 3 / 3 页");
  await expect(activeSlide).toHaveCount(1);
  await expect(activeSlide).toHaveAttribute("data-slide-index", "2");
  await expect(activeThumbs).toHaveCount(1);
});
