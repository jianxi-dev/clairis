import { test, expect } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function openFile(
  page: import("@playwright/test").Page,
  path: string,
  content: string,
) {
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

// 真机修复夹具：悬挂缩进项目符号 + 圆环饼图 + 半透明灰底。
const MARL = 171450;
const SLIDES = [
  {
    title: "真机修复",
    blocks: [],
    width: 12192000,
    height: 6858000,
    background: "#F2F2F2B3",
    shapes: [
      {
        kind: "shape",
        shapeId: 1,
        x: 914400,
        y: 914400,
        w: 1500000,
        h: 900000,
        padding: [34290, 68580, 34290, 68580],
        paragraphs: [
          {
            bullet: "●",
            marginLeft: MARL,
            indent: -MARL,
            runs: [{ text: "协同办公场景说明文字需要折行显示", size: 14 }],
          },
          {
            bullet: "●",
            marginLeft: MARL,
            indent: -MARL,
            runs: [{ text: "第二段落同样需要折行显示的文字内容", size: 14 }],
          },
        ],
      },
      {
        kind: "chart",
        shapeId: 2,
        x: 3000000,
        y: 914400,
        w: 3000000,
        h: 3000000,
        chart: {
          kind: "pie",
          categories: ["2013", "2014"],
          showLegend: false,
          framed: false,
          series: [
            {
              name: "Region 1",
              color: "#C4C4C4",
              values: [80, 20],
              pointColors: [null, "#4472C4"],
            },
          ],
        },
      },
    ],
  },
];

test("pptx 真机修复：项目符号悬挂缩进 / 圆环饼图 / 半透明灰底", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_slides__ = ${JSON.stringify(SLIDES)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/device-fixes.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(1);

  // ── 项目符号：每段一个圆点，位于形状内，续行无圆点且对齐 marL ──
  const text = page.locator(".pptx-shape-text").first();
  const bullets = text.locator(".pptx-bullet");
  await expect(bullets).toHaveCount(2);
  const paragraphs = text.locator(".pptx-paragraph");
  expect(await paragraphs.count()).toBeGreaterThan(2);

  const shapeBox = await text.boundingBox();
  expect(shapeBox).not.toBeNull();
  for (let i = 0; i < 2; i++) {
    const box = await bullets.nth(i).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(0);
    expect(box!.x).toBeGreaterThan(shapeBox!.x);
  }

  const lineMetrics = await paragraphs.evaluateAll((els) =>
    els.map((el) => {
      const cs = getComputedStyle(el);
      const bulletEl = el.querySelector(".pptx-bullet");
      const textEl = bulletEl
        ? (el.querySelector("span:not(.pptx-bullet)") ?? el)
        : el;
      return {
        // 首行文字 span 的左缘（悬挂缩进后）/ 续行 <p> 的左缘。
        textLeft: textEl.getBoundingClientRect().left,
        paraLeft: el.getBoundingClientRect().left,
        marginLeft: cs.marginLeft,
        textIndent: cs.textIndent,
        hasBullet: !!bulletEl,
      };
    }),
  );
  // 首行不用负 text-indent（WebKit 会把圆点甩出形状）。
  expect(lineMetrics[0].textIndent).toBe("0px");
  expect(lineMetrics[0].hasBullet).toBe(true);
  // 首行文字起点 = 内容左缘 + marL（圆点占满 [内容左缘, 内容左缘+marL)）。
  const contentLeft = lineMetrics[0].paraLeft;
  const marLPx = await page.evaluate(
    ([m]) =>
      (m / 12192000) *
      document.querySelector(".pptx-slide-canvas")!.getBoundingClientRect()
        .width,
    [MARL],
  );
  expect(lineMetrics[0].textLeft).toBeCloseTo(contentLeft + marLPx, 0);
  // 续行：无圆点，左缘与首行文字对齐（同一 marL）。
  const continuation = lineMetrics[1];
  expect(continuation.hasBullet).toBe(false);
  expect(continuation.paraLeft).toBeCloseTo(lineMetrics[0].textLeft, 0);

  // ── 饼图：方形 viewBox + 逐点着色 + 无图例 + 无卡片框 ──
  const chart = page.getByTestId("pptx-chart");
  await expect(chart).toHaveCount(1);
  await expect(chart.locator("svg")).toHaveCount(1);
  await expect(chart.locator("svg")).toHaveAttribute("viewBox", "0 0 100 100");
  const fills = await chart
    .locator("svg path")
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).fill));
  expect(fills).toHaveLength(2);
  expect(fills).toContain("rgb(196, 196, 196)");
  expect(fills).toContain("rgb(68, 114, 196)");
  await expect(chart.locator(".pptx-chart-legend")).toHaveCount(0);
  const chartStyle = await chart.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      padding: cs.padding,
      border: cs.borderStyle,
      background: cs.backgroundColor,
    };
  });
  expect(chartStyle.padding).toBe("0px");
  expect(chartStyle.border).toBe("none");
  expect(chartStyle.background).toBe("rgba(0, 0, 0, 0)");

  // ── 背景：不透明白底 + 半透明灰渐变层 ──
  const canvas = page.getByTestId("pptx-slide-canvas");
  const bg = await canvas.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { color: cs.backgroundColor, image: cs.backgroundImage };
  });
  expect(bg.color).toBe("rgb(255, 255, 255)");
  expect(bg.image).not.toBe("none");
  expect(bg.image).toContain("linear-gradient");
  expect(bg.image).toContain("rgba(242, 242, 242, 0.7)");
});
