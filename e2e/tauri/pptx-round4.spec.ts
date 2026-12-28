import { test, expect, type Page } from "@playwright/test";

/**
 * 真机反馈第 4 轮 DOM 实测（pptx-real-device-fixes）：
 * - 预设几何 adjust 生效：upArrow / trapezoid / chevron / corner 的 SVG path
 *   必须按 avLst 引导值变形（而非固定比例），且不得翻成蝴蝶结 / 凹口越界。
 * - 连接符：straightConnector1 走单段直线；bentConnector4 按 adj1/adj2 走位；
 *   箭头 marker 尺寸收敛到 3.2（非 5× 线宽的色块）。
 * - duotone 图片：SVG 滤镜链（去饱和 + 双端色 tableValues）+ <image href>。
 * - <a:br/> 硬换行：一段拆两行；已被形状覆盖的 blocks 不得再倾倒成 pptx-block。
 *
 * 夹具走 window.__biaoyue_pptx_slides__ + __biaoyue_openFile__（同
 * pptx-round3.spec.ts），不依赖真实文件系统。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SLIDE_W = 12_192_000;
const SLIDE_H = 6_858_000;

/** 形状页夹具：一页多形状，按出现顺序与 shapes 数组对齐。 */
const GEOM_SLIDES = [
  {
    title: "预设几何 adjust",
    blocks: [],
    width: SLIDE_W,
    height: SLIDE_H,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        shapeId: 1,
        geom: "upArrow",
        x: 0,
        y: 0,
        w: 254_000,
        h: 5_080_000,
        rotation: 0,
        adjust: { adj1: 50000, adj2: 102565 },
        fill: { type: "solid", color: "#C00000" },
        paragraphs: [],
      },
      {
        kind: "shape",
        shapeId: 2,
        geom: "trapezoid",
        x: 0,
        y: 0,
        w: 11_905_324,
        h: 597_399,
        adjust: { adj: 110714 },
        fill: { type: "solid", color: "#4472C4" },
        paragraphs: [],
      },
      {
        kind: "shape",
        shapeId: 3,
        geom: "chevron",
        x: 0,
        y: 0,
        w: 2_133_600,
        h: 444_500,
        fill: { type: "solid", color: "#70AD47" },
        paragraphs: [],
      },
      {
        kind: "shape",
        shapeId: 4,
        geom: "corner",
        x: 0,
        y: 0,
        w: 1_231_900,
        h: 2_311_400,
        adjust: { adj1: 16120, adj2: 16110 },
        fill: { type: "solid", color: "#FFC000" },
        paragraphs: [],
      },
    ],
  },
];

const CONNECTOR_SLIDES = [
  {
    title: "连接符",
    blocks: [],
    width: SLIDE_W,
    height: SLIDE_H,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "line",
        shapeId: 11,
        geom: "straightConnector1",
        x: 100_000,
        y: 100_000,
        w: 254_000,
        h: 355_600,
        flipV: true,
        tailEnd: "triangle",
        stroke: "#7030A0",
        strokeWidth: 38_100,
      },
      {
        kind: "line",
        shapeId: 12,
        geom: "bentConnector4",
        x: 0,
        y: 0,
        w: 889_000,
        h: 508_000,
        adjust: { adj1: 17720, adj2: 454423 },
        tailEnd: "triangle",
        stroke: "#4472C4",
        strokeWidth: 31_750,
      },
    ],
  },
];

const DUOTONE_SLIDES = [
  {
    title: "双色调图片",
    blocks: [],
    width: SLIDE_W,
    height: SLIDE_H,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "image",
        shapeId: 21,
        x: 0,
        y: 0,
        w: 1_000_000,
        h: 500_000,
        imageEntry: "ppt/media/image225.emf",
        duotone: ["#004E36", "#FFFFFF"],
        paragraphs: [],
      },
      {
        kind: "image",
        shapeId: 22,
        x: 1_000_000,
        y: 0,
        w: 1_000_000,
        h: 500_000,
        imageEntry: "ppt/media/image226.emf",
        paragraphs: [],
      },
    ],
  },
];

/** srcRect 裁剪页（#3367）：左半裁剪 + 未裁剪对照，验证 SVG viewBox 映射。 */
const CROP_SLIDES = [
  {
    title: "srcRect 裁剪",
    blocks: [],
    width: SLIDE_W,
    height: SLIDE_H,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "image",
        shapeId: 41,
        x: 1_000_000,
        y: 1_000_000,
        w: 5_000_000,
        h: 2_000_000,
        imageEntry: "ppt/media/image-crop.png",
        crop: [0, 0, 0.5, 0],
        paragraphs: [],
      },
      {
        kind: "image",
        shapeId: 42,
        x: 7_000_000,
        y: 1_000_000,
        w: 5_000_000,
        h: 2_000_000,
        imageEntry: "ppt/media/image-plain.png",
        paragraphs: [],
      },
    ],
  },
];

/** 硬换行页：blocks 与形状文本完全一致 → 不得再渲染 pptx-block。 */
const BR_SLIDES = [
  {
    title: "硬换行",
    blocks: ["2）人员密级 3）人员密级可访问"],
    width: SLIDE_W,
    height: SLIDE_H,
    background: "#FFFFFF",
    shapes: [
      {
        kind: "shape",
        shapeId: 31,
        geom: "rect",
        x: 0,
        y: 0,
        w: 6_000_000,
        h: 1_200_000,
        paragraphs: [
          {
            runs: [
              { text: "2）人员密级", size: 12 },
              { text: "\n", size: 12 },
              { text: "3）人员密级可访问", size: 12 },
            ],
            endSize: 12,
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

/** 注入 mock + 夹具并打开文件，等待画布就绪。 */
async function boot(
  page: Page,
  slides: unknown[],
  path: string,
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_slides__ = ${JSON.stringify(slides)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, path, "");
}

test.describe("pptx 第 4 轮 DOM 实测", () => {
  test("预设几何 adjust 生效：upArrow / trapezoid / chevron / corner", async ({
    page,
  }) => {
    await boot(page, GEOM_SLIDES, "/Users/test/round4-geom.pptx");
    await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(1);

    const paths = await page
      .locator('[data-slide-index="0"] .pptx-shape-geom path')
      .evaluateAll((els) => els.map((el) => el.getAttribute("d") ?? ""));
    expect(paths).toHaveLength(4);
    const [upArrow, trapezoid, chevron, corner] = paths;

    // ── upArrow：adj2=102565 → y2 = ss*adj2/100000 = w*adj2/100000 ≈ 260515，
    //    不是 35%·h（≈1_778_000）。首点 M 的 y 即 y2。 ──
    const upW = 254_000;
    const upY2 = (upW * 102565) / 100000;
    expect(upY2).toBeGreaterThan(0);
    expect(upY2).toBeLessThan(300_000);
    const upFirstY = Number(upArrow.match(/^M [\d.]+ ([\d.]+)/)?.[1]);
    expect(upFirstY).toBeCloseTo(upY2, 0);
    // 7 个顶点 + Z（8 个坐标对）。
    expect(upArrow.trim().endsWith("Z")).toBe(true);
    expect(upArrow.match(/\bL\b/g)?.length).toBe(6);
    expect(upArrow.match(/\bM\b/g)?.length).toBe(1);

    // ── trapezoid：adj=110714 相对短边 ss=h=597399 → x2 = ss*adj/100000，
    //    钳制上限 50%·w（=5_952_662，远大于 x2，不触发）。 ──
    const tzH = 597_399;
    const tzW = 11_905_324;
    const tzX2 = Math.min(tzH * 110714, tzW * 50000) / 100000;
    const tzX2s = tzX2.toFixed(2);
    expect(trapezoid).toContain(tzX2s);
    expect(tzX2).toBeLessThan(tzW);
    // 顶边两端 x2 / x3 = w - x2，均不得越界。
    const tzNums = trapezoid.match(/[\d.]+/g)?.map(Number) ?? [];
    expect(tzNums.length).toBeGreaterThan(0);
    for (const n of tzNums) {
      expect(n).toBeLessThanOrEqual(tzW + 1);
    }

    // ── chevron：无 adjust → 凹口半宽 = 50%·ss = 222250（17.5pt），
    //    右凹口 x = w - x1 = 1911350；不是 w 或 84pt 的大凹口。 ──
    const chW = 2_133_600;
    const chH = 444_500;
    const chX1 = (Math.min(chW, chH) * 50000) / 100000;
    expect(chX1).toBe(222_250);
    expect(chevron).toContain(`${chX1.toFixed(2)}`);
    expect(chevron).toContain(`${(chW - chX1).toFixed(2)}`);
    // 凹口半宽必须等于 17.5pt（222250），不得是 84pt（=0.5·w）的大凹口。
    const chXs = chevron.match(/[\d.]+/g)?.map(Number) ?? [];
    expect(chXs).toContain(chX1);
    expect(chXs).not.toContain(chW / 2);

    // ── corner：adj1=16120 / adj2=16110 相对短边 ss=w=1231900；
    //    x1 = ss*adj2/100000 ≈ 198,?；y1 = h - ss*adj1/100000 ≈ 2113,? ──
    const cW = 1_231_900;
    const cH = 2_311_400;
    const ss = Math.min(cW, cH);
    const cX1 = (ss * 16110) / 100000;
    const cY1 = cH - (ss * 16120) / 100000;
    expect(cX1).toBeGreaterThan(190_000);
    expect(cX1).toBeLessThan(210_000);
    expect(cY1).toBeGreaterThan(2_100_000);
    expect(cY1).toBeLessThan(2_130_000);
    expect(corner).toContain(cX1.toFixed(2));
    expect(corner).toContain(cY1.toFixed(2));
    // y1 必须贴近 h - 198xxx，而非 h - 300xxx（固定比例会得到的值）。
    expect(cY1).toBeGreaterThan(cH - 220_000);
  });

  test("连接符：straightConnector1 单段直线 + marker 3.2；bentConnector4 按 adj 走位", async ({
    page,
  }) => {
    await boot(page, CONNECTOR_SLIDES, "/Users/test/round4-line.pptx");
    await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(1);

    const linePaths = await page
      .locator('[data-slide-index="0"] .pptx-shape-line > path')
      .evaluateAll((els) => els.map((el) => el.getAttribute("d") ?? ""));
    expect(linePaths).toHaveLength(2);
    const [straight, bent4] = linePaths;

    // ── straightConnector1：flipV → 起点 y = h+pad，终点 y = pad；x 差 = w。
    //    只有一段（一个 L），不得弯成 4 点肘形。 ──
    const sPad = 38_100 / 2;
    expect(straight.match(/\bL\b/g)?.length).toBe(1);
    expect(straight).toMatch(/^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+$/);
    const sPts = straight.match(/[\d.]+/g)?.map(Number) ?? [];
    expect(sPts).toHaveLength(4);
    expect(sPts[1]).toBeCloseTo(355_600 + sPad, 0);
    expect(sPts[3]).toBeCloseTo(sPad, 0);
    expect(Math.abs(sPts[2] - sPts[0])).toBeCloseTo(254_000, 0);

    // ── marker：userSpaceOnUse，尺寸 = max(线宽*3.2, 95250)，随线宽变化。
    //    straightConnector1 线宽 38100 → 121920；bentConnector4 线宽 31750 → 101600。 ──
    const marker = page.locator(
      '[data-slide-index="0"] .pptx-shape-line defs marker',
    );
    await expect(marker).toHaveCount(2);
    for (const m of await marker.all()) {
      await expect(m).toHaveAttribute("markerUnits", "userSpaceOnUse");
    }
    const markerWidths = await marker.evaluateAll((els) =>
      els.map((el) => Number(el.getAttribute("markerWidth"))),
    );
    const markerHeights = await marker.evaluateAll((els) =>
      els.map((el) => Number(el.getAttribute("markerHeight"))),
    );
    expect(markerWidths).toEqual([121_920, 101_600]);
    expect(markerHeights).toEqual([121_920, 101_600]);

    // ── bentConnector4：adj1=0.1772 → x1 = w*0.1772；adj2=454423 不再钳制
    //    → y1 = h*(454423/100000) = 2,308,468.84。5 段（M + 4 L），含 pad 偏移。 ──
    const bPad = 31_750 / 2;
    const bX1 = 889_000 * 0.1772;
    const bY1 = 508_000 * (454_423 / 100_000);
    expect(bent4.match(/\bL\b/g)?.length).toBe(4);
    // 模板字面量不补尾零（173405.8），故按数值断言而非字符串精确匹配。
    const bNums = bent4.match(/[\d.]+/g)?.map(Number) ?? [];
    expect(bNums).toContain(bX1 + bPad);
    expect(bNums.some((n) => Math.abs(n - (bY1 + bPad)) < 1)).toBe(true);
    // 折点 x 不得是硬编码 0.35·w（=311150）。
    expect(bX1).not.toBeCloseTo(889_000 * 0.35, 0);
  });

  test("duotone 图片：SVG 滤镜去饱和 + 双端色 tableValues + image href", async ({
    page,
  }) => {
    await boot(page, DUOTONE_SLIDES, "/Users/test/round4-duotone.pptx");
    await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(1);

    const nodes = page.locator('[data-testid="pptx-image"]');
    await expect(nodes).toHaveCount(2);
    const duo = nodes.first();
    await expect(duo).toHaveCount(1);
    expect(await duo.evaluate((el) => el.tagName.toLowerCase())).toBe("svg");

    // 滤镜链：去饱和 + 逐通道线性重映射。
    await expect(duo.locator("filter")).toHaveCount(1);
    await expect(
      duo.locator('feColorMatrix[type="saturate"]'),
    ).toHaveCount(1);
    expect(
      await duo
        .locator('feColorMatrix[type="saturate"]')
        .getAttribute("values"),
    ).toBe("0");
    await expect(duo.locator("feComponentTransfer")).toHaveCount(1);

    // #004E36 → (0, 78/255≈0.305882, 54/255≈0.211765)；#FFFFFF → 1。
    const tables = await duo
      .locator("feComponentTransfer feFuncR, feComponentTransfer feFuncG, feComponentTransfer feFuncB")
      .evaluateAll((els) =>
        els.map((el) => ({
          tag: el.tagName,
          type: el.getAttribute("type"),
          values: el.getAttribute("tableValues"),
        })),
      );
    const byTag = Object.fromEntries(tables.map((t) => [t.tag, t]));
    expect(byTag.feFuncR?.type).toBe("table");
    expect(byTag.feFuncR?.values).toBe("0 1");
    expect(byTag.feFuncG?.values).toBe(`${78 / 255} 1`);
    expect(byTag.feFuncB?.values).toBe(`${54 / 255} 1`);

    // <image> 存在且挂 filter。
    const img = duo.locator("image");
    await expect(img).toHaveCount(1);
    const href = await img.getAttribute("href");
    expect(href).toBeTruthy();
    expect(href).toContain("image225");
    expect(await img.getAttribute("filter")).toContain("url(#");

    // 兄弟非 duotone 图片仍是 <img>。
    const plain = nodes.nth(1);
    expect(await plain.evaluate((el) => el.tagName.toLowerCase())).toBe("img");
    expect(await plain.locator("filter").count()).toBe(0);
  });

  test("srcRect 裁剪图片：SVG viewBox 映射裁剪区，未裁剪仍为 img（#3367）", async ({
    page,
  }) => {
    await boot(page, CROP_SLIDES, "/Users/test/round4-crop.pptx");
    await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(1);

    const nodes = page.locator('[data-testid="pptx-image"]');
    await expect(nodes).toHaveCount(2);

    const cropped = nodes.nth(0);
    expect(await cropped.evaluate((el) => el.tagName.toLowerCase())).toBe("svg");
    await expect(cropped).toHaveAttribute("viewBox", "0 0 0.5 1");
    await expect(cropped).toHaveAttribute("preserveAspectRatio", "none");
    const inner = cropped.locator("image");
    await expect(inner).toHaveCount(1);
    expect(await inner.getAttribute("width")).toBe("1");
    expect(await inner.getAttribute("height")).toBe("1");
    expect(await inner.getAttribute("href")).toContain("image-crop");

    // 裁剪形状盒尺寸 = 5_000_000 EMU 宽（幻灯片 12_192_000 → 约 41%）。
    const box = await cropped.boundingBox();
    const canvas = await page
      .locator('[data-slide-index="0"] .pptx-slide-canvas')
      .boundingBox();
    expect(box).not.toBeNull();
    expect(canvas).not.toBeNull();
    const ratio = box!.width / canvas!.width;
    expect(ratio).toBeGreaterThan(0.4);
    expect(ratio).toBeLessThan(0.42);

    // 未裁剪对照：仍是 <img>，且宽度与裁剪图一致（同一形状盒）。
    const plain = nodes.nth(1);
    expect(await plain.evaluate((el) => el.tagName.toLowerCase())).toBe("img");
    const plainBox = await plain.boundingBox();
    expect(plainBox!.width).toBeCloseTo(box!.width, 0);
  });

  test("<a:br/> 硬换行：一段拆两行；已覆盖 blocks 不再倾倒", async ({
    page,
  }) => {
    await boot(page, BR_SLIDES, "/Users/test/round4-br.pptx");
    await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(1);

    // 形状文本被 RenderTree 拆成 2 个 .pptx-paragraph（硬换行）。
    const paras = page.locator(
      '[data-slide-index="0"] .pptx-shape-text .pptx-paragraph',
    );
    await expect(paras).toHaveCount(2);
    expect(await paras.nth(0).textContent()).toBe("2）人员密级");
    expect(await paras.nth(1).textContent()).toBe("3）人员密级可访问");

    // blocks 与形状文本一致 → 不得再渲染 pptx-block。
    await expect(page.getByTestId("pptx-block")).toHaveCount(0);
  });
});

const SELECT_SLIDES = Array.from({ length: 12 }, (_, i) => ({
  title: `第 ${i + 1} 页`,
  blocks: [],
  width: SLIDE_W,
  height: SLIDE_H,
  background: "#FFFFFF",
  shapes: [
    {
      kind: "shape",
      shapeId: 100 + i,
      geom: "rect",
      x: 0,
      y: 0,
      w: 6_000_000,
      h: 1_200_000,
      fill: { type: "solid", color: "#4472C4" },
      paragraphs: [{ runs: [{ text: `正文 ${i + 1}`, size: 18 }] }],
    },
  ],
}));

test.describe("pptx 正文页点击选中 / 缩略图联动", () => {
  test("点击正文页选中：页码 / data-slide-active / 缩略图同步，正文不滚", async ({
    page,
  }) => {
    await boot(page, SELECT_SLIDES.slice(0, 3), "/Users/test/sel-3.pptx");
    await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(3);

    // 用 page.mouse.click 点第 2 页画布：locator.click 会先 scrollIntoViewIfNeeded
    // （Playwright 行为），干扰「app 是否主动滚正文」的判定。
    const box = await page
      .locator('[data-slide-index="1"] .pptx-slide-canvas')
      .boundingBox();
    const before = await page.locator(".pptx-slides").evaluate(
      (el) => el.scrollTop,
    );
    await page.mouse.click(box!.x + box!.width / 2, box!.y + 20);
    await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 2 / 3 页");
    await expect(page.locator('[data-slide-active="true"]')).toHaveCount(1);
    await expect(page.locator('[data-slide-active="true"]')).toHaveAttribute(
      "data-slide-index",
      "1",
    );
    await expect(
      page.locator('[data-testid="pptx-thumbnail"].is-active'),
    ).toHaveCount(1);
    await expect(page.locator('[data-testid="pptx-thumbnail"]').nth(1)).toHaveClass(
      /is-active/,
    );
    await expect(
      page.locator('[data-testid="pptx-thumbnail"]').nth(1),
    ).toHaveAttribute("aria-current", "true");

    // 点击选中不得滚动正文：.pptx-slides scrollTop 保持不变。
    await page.waitForTimeout(300);
    const after = await page.locator(".pptx-slides").evaluate(
      (el) => el.scrollTop,
    );
    expect(after).toBe(before);
  });

  test("选中视觉（Option A）：section 无 outline/阴影，画布对称微光晕（两层零偏移）+ 12px 圆角、无位移，页码不受影响", async ({
    page,
  }) => {
    await boot(page, SELECT_SLIDES.slice(0, 3), "/Users/test/sel-visual.pptx");
    await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(3);

    const section = page.locator('[data-slide-active="true"]');
    const sectionStyle = await section.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        boxShadow: cs.boxShadow,
      };
    });
    expect(sectionStyle.outlineStyle).toBe("none");
    expect(sectionStyle.boxShadow).toBe("none");

    const activeCanvas = page.locator(
      '[data-slide-active="true"] .pptx-slide-canvas',
    );
    const canvasStyle = await activeCanvas.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        boxShadow: cs.boxShadow,
        transform: cs.transform,
        borderRadius: cs.borderRadius,
      };
    });
    expect(canvasStyle.boxShadow).not.toBe("none");
    // 两层对称光晕：中性 12% 近景（6px）+ 主题 accent 40% 远景（20px），两层 x/y 偏移均为 0。
    const layers = canvasStyle.boxShadow.split(/,(?![^(]*\))/);
    expect(layers).toHaveLength(2);
    expect(canvasStyle.boxShadow).toMatch(/color\(srgb/);
    expect(canvasStyle.boxShadow).toContain("0.12");
    expect(canvasStyle.boxShadow).toContain("0.4");
    expect(canvasStyle.boxShadow).toContain("6px");
    expect(canvasStyle.boxShadow).toContain("20px");
    for (const layer of layers) {
      expect(layer).toMatch(/0px 0px/);
    }
    expect(canvasStyle.transform).toBe("none");
    expect(canvasStyle.borderRadius).toBe("12px");

    const unselectedStyle = await page
      .locator('[data-slide-index="1"] .pptx-slide-canvas')
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        return { boxShadow: cs.boxShadow, transform: cs.transform };
      });
    expect(unselectedStyle.boxShadow).not.toBe("none");
    expect(canvasStyle.boxShadow).not.toBe(unselectedStyle.boxShadow);
    expect(unselectedStyle.transform).toBe("none");

    // 页码不被选中态波及：无 outline / 无阴影。
    const numberStyle = await page
      .locator('[data-slide-active="true"] .pptx-slide-number')
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        return { outlineStyle: cs.outlineStyle, boxShadow: cs.boxShadow };
      });
    expect(numberStyle.outlineStyle).toBe("none");
    expect(numberStyle.boxShadow).toBe("none");

    // 暗色主题：同一 token 由 .dark 覆盖，光晕整体增强（内晕 26% / 外晕 68%），
    // 黑底上仍两层零偏移、模糊半径 6px / 24px；未选中页基础阴影不受影响。
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.waitForTimeout(250);

    const darkCanvasStyle = await activeCanvas.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { boxShadow: cs.boxShadow, borderRadius: cs.borderRadius };
    });
    expect(darkCanvasStyle.boxShadow).not.toBe(canvasStyle.boxShadow);
    const darkLayers = darkCanvasStyle.boxShadow.split(/,(?![^(]*\))/);
    expect(darkLayers).toHaveLength(2);
    expect(darkCanvasStyle.boxShadow).toContain("0.26");
    expect(darkCanvasStyle.boxShadow).toContain("0.68");
    expect(darkCanvasStyle.boxShadow).toContain("6px");
    expect(darkCanvasStyle.boxShadow).toContain("24px");
    for (const layer of darkLayers) {
      expect(layer).toMatch(/0px 0px/);
    }
    expect(darkCanvasStyle.borderRadius).toBe("12px");

    const darkUnselectedStyle = await page
      .locator('[data-slide-index="1"] .pptx-slide-canvas')
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        return { boxShadow: cs.boxShadow };
      });
    expect(darkUnselectedStyle.boxShadow).not.toBe("none");
    expect(darkUnselectedStyle.boxShadow).not.toBe(darkCanvasStyle.boxShadow);

    await page.evaluate(() => document.documentElement.classList.remove("dark"));
  });

  test("缩略图 rail 自动滚动：选中页滚进可见区，已可见不跳", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 900, height: 500 });
    await boot(page, SELECT_SLIDES, "/Users/test/sel-rail.pptx");
    await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(12);

    const rail = page.getByTestId("pptx-thumbnails");
    const railBox = await rail.boundingBox();
    expect(railBox).not.toBeNull();
    const railHeight = railBox!.height;

    // 点击正文第 11 页 → rail 应滚动使该缩略图可见。
    await page.locator('[data-slide-index="10"] .pptx-slide-canvas').click();
    await expect(page.getByTestId("pptx-slide-index")).toHaveText(
      "第 11 / 12 页",
    );
    await page.waitForTimeout(500);

    const visible = await page.evaluate(() => {
      const railEl = document.querySelector(".pptx-thumbnails");
      const active = document.querySelector(".pptx-thumbnail.is-active");
      if (!railEl || !active) return null;
      const r = railEl.getBoundingClientRect();
      const a = active.getBoundingClientRect();
      return {
        railTop: r.top,
        railBottom: r.bottom,
        railHeight: r.height,
        thumbTop: a.top,
        thumbBottom: a.bottom,
        scrollTop: railEl.scrollTop,
      };
    });
    expect(visible).not.toBeNull();
    expect(visible!.thumbTop).toBeGreaterThanOrEqual(visible!.railTop - 1);
    expect(visible!.thumbBottom).toBeLessThanOrEqual(visible!.railBottom + 1);
    // rail 确实发生了滚动（否则第 11 页在 500px 视口里不可能可见）。
    expect(visible!.scrollTop).toBeGreaterThan(0);

    const beforeStable = visible!.scrollTop;
    await page.locator('[data-testid="pptx-thumbnail"]').nth(9).click();
    await expect(page.getByTestId("pptx-slide-index")).toHaveText(
      "第 10 / 12 页",
    );
    await page.waitForTimeout(400);
    const afterStable = await page
      .locator(".pptx-thumbnails")
      .evaluate((el) => el.scrollTop);
    expect(afterStable).toBe(beforeStable);

    // 滚回第 1 页后其缩略图必须落在 rail 可见区内（scrollTop 可能因 smooth
    // 动画未归零，故断言可见性）。
    await page.locator('[data-slide-index="0"] .pptx-slide-canvas').click();
    await expect(page.getByTestId("pptx-slide-index")).toHaveText(
      "第 1 / 12 页",
    );
    await page.waitForTimeout(600);
    const topVisible = await page.evaluate(() => {
      const railEl = document.querySelector(".pptx-thumbnails");
      const active = document.querySelector(".pptx-thumbnail.is-active");
      if (!railEl || !active) return null;
      const r = railEl.getBoundingClientRect();
      const a = active.getBoundingClientRect();
      return {
        railTop: r.top,
        railBottom: r.bottom,
        thumbTop: a.top,
        thumbBottom: a.bottom,
        scrollTop: railEl.scrollTop,
      };
    });
    expect(topVisible).not.toBeNull();
    expect(topVisible!.thumbTop).toBeGreaterThanOrEqual(topVisible!.railTop - 1);
    expect(topVisible!.thumbBottom).toBeLessThanOrEqual(
      topVisible!.railBottom + 1,
    );
  });

  test("点击缩略图仍滚正文并选中", async ({ page }) => {
    await boot(page, SELECT_SLIDES.slice(0, 3), "/Users/test/sel-thumb.pptx");
    await expect(page.getByTestId("pptx-slide-canvas")).toHaveCount(3);

    await page.locator('[data-testid="pptx-thumbnail"]').nth(2).click();
    await expect(page.getByTestId("pptx-slide-index")).toHaveText("第 3 / 3 页");
    await expect(page.locator('[data-slide-active="true"]')).toHaveAttribute(
      "data-slide-index",
      "2",
    );
    // 缩略图点击走 goToSlide → 正文滚动。
    await page.waitForTimeout(500);
    const scrolled = await page.locator(".pptx-slides").evaluate(
      (el) => el.scrollTop,
    );
    expect(scrolled).toBeGreaterThan(0);
  });
});
