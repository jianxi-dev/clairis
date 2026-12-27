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
      {
        // 真机 slide26 孤字行复现：长句末尾句号不得被浏览器二次折行。
        kind: "shape",
        shapeId: 5,
        x: 914400,
        y: 1900000,
        w: 5120753 - 285750,
        h: 900000,
        padding: [45720, 91440, 45720, 91440],
        paragraphs: [
          {
            runs: [
              {
                text: "提供月度修复包、安全补丁、高频补丁推送及下载服务，及时修复产品缺陷。",
                size: 16,
                color: "#262626",
              },
            ],
          },
        ],
      },
      {
        // 真机 slide26 系统信创改造框：indent=355600 缩减首行容量，
        // 估算须按 boxW-indent 断行，否则浏览器把「库集」二次折行。
        kind: "shape",
        shapeId: 6,
        x: 914400,
        y: 2900000,
        w: 4533145.2298175385,
        h: 900000,
        padding: [45720, 91440, 45720, 91440],
        paragraphs: [
          {
            indent: 355600,
            lineSpacing: 2,
            endSize: 14,
            runs: [
              { text: "2.", size: 14, color: "#000000" },
              {
                text: "把原有数据库中数据导出并导入到信创环境数据库集群中。",
                size: 14,
                color: "#000000",
              },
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

/**
 * 真机 p42 客户需求框（spAutoFit）：形状须向下长高以容纳 6 行文本，
 * 文字底不得溢出形状底边（修复前文字压红框 / 溢出边框）。
 */
const SPAUTOFIT_SLIDES = [
  {
    title: "spAutoFit",
    blocks: [],
    width: 12192000,
    height: 6858000,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        shapeId: 8,
        x: 914400,
        y: 914400,
        w: 4417912,
        h: 1672253,
        padding: [45720, 91440, 45720, 91440],
        autofit: "sp",
        paragraphs: [
          {
            spaceBefore: 4,
            spaceAfter: 4,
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
            spaceBefore: 4,
            spaceAfter: 4,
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
    .locator(
      '[data-testid="pptx-slide"][data-slide-index="0"] .pptx-shape-text',
    )
    .first();
  await expect(bankText).toContainText("中信银行（大信创）");
  const bankLines = await bankText.locator(".pptx-paragraph").count();
  expect(bankLines).toBe(1);

  // ── D13：相邻同字号同色 run，斜体不得被合并丢失；WKWebView 不合成中文伪斜体，
  //    故斜体用 skewX(-12deg) 兜底（fontStyle 为 normal）。 ──
  const bankRuns = await bankText
    .locator(".pptx-paragraph > span")
    .evaluateAll((els) =>
      els.map((el) => ({
        fontStyle: getComputedStyle(el).fontStyle,
        transform: getComputedStyle(el).transform,
        display: getComputedStyle(el).display,
      })),
    );
  const italicRun = bankRuns.find((s) => s.transform !== "none");
  expect(italicRun).toBeTruthy();
  expect(italicRun!.fontStyle).toBe("normal");
  expect(italicRun!.display).toBe("inline-block");
  expect(bankRuns.some((s) => s.transform === "none")).toBe(true);

  // ── D12：客户需求框 para1 / para2 逐行与 WPS 一致（3 + 3 行）──
  const demandBox = page.locator(
    '[data-testid="pptx-slide"][data-slide-index="0"] .pptx-shape-text',
  );
  const boxes = await demandBox.evaluateAll((els) =>
    els.map((el) => el.textContent ?? ""),
  );
  const customer = boxes.find((t) => t.includes("非信创环境"));
  expect(customer).toBeTruthy();
  expect(customer).toContain(
    "已在司局范围内使用协同办公系统（公文、审批、文档等）。",
  );

  const paraLineTexts = await page
    .locator(
      '[data-testid="pptx-slide"][data-slide-index="0"] .pptx-shape-text',
    )
    .evaluateAll((els) => {
      const box = els.find((el) =>
        (el.textContent ?? "").includes("非信创环境"),
      );
      return Array.from(box?.querySelectorAll(".pptx-paragraph") ?? []).map(
        (el) => el.textContent ?? "",
      );
    });
  expect(paraLineTexts).toEqual([
    "在非信创环境财务司、人事司等司局已在司局",
    "范围内使用协同办公系统（公文、审批、文档",
    "等）。",
    "在本次AQKK试点建设中，致远作为核心供应商，",
    "承建总局13个司局的公文处理与协同办公系统",
    "建设。",
  ]);
  // 不得出现「只有标点」的孤行（WPS 把闭区间标点悬挂在上一行行尾）。
  const headForbidden = ["）", "，", "。", "、", "；", "：", "？", "！"];
  for (const line of paraLineTexts) {
    expect(headForbidden).not.toContain(line.trimStart()[0] ?? "");
    expect(line.trim()).not.toBe("，");
    expect(line.trim()).not.toBe("。");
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

/**
 * 数一个 .pptx-paragraph 的视觉行盒数 = 段落高度 / 行高。
 *
 * 不用 getClientRects 的 top 去重：斜体 run 是 inline-block，基线与普通文本
 * 差约 2px，会被误判成两行。高度/行高对「同一段落被浏览器二次折行」可靠
 * （修复前实测 30.59px / 修复后 15.3px，见开发探针）。
 */
async function countLineBoxes(page: Page, selector: string): Promise<number[]> {
  return page.evaluate((sel) => {
    return Array.from(document.querySelectorAll<HTMLElement>(sel)).map((el) => {
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight);
      const h = el.getBoundingClientRect().height;
      if (!(lh > 0) || !(h > 0)) return 1;
      return Math.round(h / lh);
    });
  }, selector);
}

test("pptx 第 3 轮 DOM 实测：WPS 对齐无二次折行 / 无半角标点 / skewX / 选中光晕可见", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_slides__ = ${JSON.stringify(SLIDES)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/round3-dom.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(3);

  // ── 所有 .pptx-paragraph 只有 1 个行盒（估算与 DOM 一致，无浏览器二次折行）──
  const allLineCounts = await countLineBoxes(page, ".pptx-paragraph");
  expect(allLineCounts.length).toBeGreaterThan(0);
  for (const n of allLineCounts) {
    expect(n).toBe(1);
  }

  // ── 全角标点不再包半角 span（WPS 不压缩标点）──
  const punctCount = await page.locator(".pptx-punct").count();
  expect(punctCount).toBe(0);

  // ── 预折行行 white-space: pre（禁止浏览器二次折行）──
  const ws = await page
    .locator('[data-slide-index="0"] .pptx-paragraph')
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).whiteSpace));
  expect(ws.length).toBeGreaterThan(0);
  for (const w of ws) {
    expect(w).toBe("pre");
  }

  // ── p42 客户需求框：3 + 3 行，逐行与 WPS 一致 ──
  const demandParas = await page
    .locator('[data-slide-index="0"] .pptx-shape-text')
    .evaluateAll((els) => {
      const box = els.find((el) =>
        (el.textContent ?? "").includes("非信创环境"),
      );
      return Array.from(box?.querySelectorAll(".pptx-paragraph") ?? []).map(
        (el) => el.textContent ?? "",
      );
    });
  expect(demandParas).toEqual([
    "在非信创环境财务司、人事司等司局已在司局",
    "范围内使用协同办公系统（公文、审批、文档",
    "等）。",
    "在本次AQKK试点建设中，致远作为核心供应商，",
    "承建总局13个司局的公文处理与协同办公系统",
    "建设。",
  ]);

  // ── p26 首行缩进：indent 缩减首行容量，不二次折行（库集 不被折行）──
  const p26Paras = await page
    .locator('[data-slide-index="1"] .pptx-shape-text')
    .evaluateAll((els) => {
      const box = els.find((el) =>
        (el.textContent ?? "").includes("把原有数据库中数据导出"),
      );
      return Array.from(box?.querySelectorAll(".pptx-paragraph") ?? []).map(
        (el) => el.textContent ?? "",
      );
    });
  expect(p26Paras).toEqual([
    "2.把原有数据库中数据导出并导入到信创环境数据",
    "库集群中。",
  ]);

  // ── 斜体 run：skewX(-12deg)，非 fontStyle:italic ──
  const italicStyles = await page
    .locator('[data-slide-index="0"] .pptx-paragraph > span')
    .evaluateAll((els) =>
      els.map((el) => {
        const cs = getComputedStyle(el);
        return {
          text: el.textContent ?? "",
          fontStyle: cs.fontStyle,
          transform: cs.transform,
          display: cs.display,
        };
      }),
    );
  const italic = italicStyles.find((s) => s.text.includes("（大信创）"));
  expect(italic).toBeTruthy();
  expect(italic!.fontStyle).toBe("normal");
  expect(italic!.display).toBe("inline-block");
  // computed transform 矩阵对应 skewX(-12deg)：matrix(1,0,c,1,0,0) 的 c = tan(-12°)。
  const m = italic!.transform
    .match(/matrix\(([^)]+)\)/)?.[1]
    .split(",")
    .map(Number);
  expect(m).toBeTruthy();
  expect(m![2]).toBeCloseTo(-0.2126, 2);

  // ── 选中光晕：选中画布对称 token 光晕可见；section 不再画旧 outline（D29/D30）──
  const ring = await page.evaluate(() => {
    const section = document.querySelector<HTMLElement>(
      '[data-slide-active="true"]',
    )!;
    const canvas = section.querySelector<HTMLElement>(".pptx-slide-canvas")!;
    const cs = getComputedStyle(section);
    const ccs = getComputedStyle(canvas);
    return {
      outlineStyle: cs.outlineStyle,
      boxShadow: cs.boxShadow,
      canvasShadow: ccs.boxShadow,
      canvasRadius: ccs.borderRadius,
    };
  });
  expect(ring.outlineStyle).toBe("none");
  expect(ring.boxShadow).toBe("none");
  expect(ring.canvasShadow).not.toBe("none");
  expect(ring.canvasShadow).toContain("0px 0px");
  expect(ring.canvasRadius).toBe("12px");

  // ── 选中态在首尾页也可见（outline 不被 .pptx-slides 裁）──
  const clipOf = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-slide-active="true"]');
      const sc = document.querySelector(".pptx-slides");
      const e = el.getBoundingClientRect();
      const s = sc.getBoundingClientRect();
      return {
        index: el.getAttribute("data-slide-index"),
        clippedTop: e.top < s.top - 0.5,
        clippedBottom: e.bottom > s.bottom + 0.5,
      };
    });
  await page.getByTestId("pptx-viewer").click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 3 页");
  await expect(page.locator('[data-slide-active="true"]')).toHaveAttribute(
    "data-slide-index",
    "1",
  );
  await page.waitForTimeout(400);
  const mid = await clipOf();
  expect(mid.index).toBe("1");
  expect(mid.clippedTop).toBe(false);
  expect(mid.clippedBottom).toBe(false);

  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 3 / 3 页");
  await expect(page.locator('[data-slide-active="true"]')).toHaveAttribute(
    "data-slide-index",
    "2",
  );
  await page.waitForTimeout(400);
  const last = await clipOf();
  expect(last.index).toBe("2");
  expect(last.clippedTop).toBe(false);
  expect(last.clippedBottom).toBe(false);
});

test("pptx spAutoFit：形状向下长高容纳文本，文字不溢出形状底边", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_slides__ = ${JSON.stringify(SPAUTOFIT_SLIDES)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/spautofit.pptx", "");
  await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(1);

  const geom = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLElement>(".pptx-slide-canvas")!;
    const shape = canvas.querySelector<HTMLElement>(".pptx-shape")!;
    const text = shape.querySelector<HTMLElement>(".pptx-shape-text")!;
    const paras = Array.from(
      text.querySelectorAll<HTMLElement>(".pptx-paragraph"),
    );
    const canvasRect = canvas.getBoundingClientRect();
    const s = shape.getBoundingClientRect();
    const last = paras[paras.length - 1].getBoundingClientRect();
    return {
      canvasW: canvasRect.width,
      canvasH: canvasRect.height,
      shapeH: s.height,
      shapeW: s.width,
      shapeBottom: s.bottom,
      textBottom: last.bottom,
      lineCount: paras.length,
    };
  });

  // 6 行文本（3 + 3），逐行与 WPS 一致。
  expect(geom.lineCount).toBe(6);
  // 文字底不溢出形状底边（spAutoFit 长高后应容纳）。
  expect(geom.textBottom).toBeLessThanOrEqual(geom.shapeBottom + 0.5);
  // 形状确实长高：渲染高度比 > 原始 1672253/6858000（修复前文字溢出）。
  expect(geom.shapeH / geom.canvasH).toBeGreaterThan(1672253 / 6858000 + 0.001);
  // 只长高、不横向变化：宽度比仍约等于原 4417912/12192000（画布取整容差）。
  expect(geom.shapeW / geom.canvasW).toBeCloseTo(4417912 / 12192000, 2);
});
