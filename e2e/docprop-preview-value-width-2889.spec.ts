import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const DOC = `---
title: 中汽系统搭建情况对称1110
tags:
  - 学习
long: 中汽系统搭建情况对称1110中汽系统搭建情况对称1110中汽系统搭建情况对称1110中汽系统搭建情况对称1110中汽系统搭建情况对称1110中汽系统搭建情况对称1110中汽系统搭建情况对称1110塑料贷付款即可数量咖啡机索拉卡福建省索拉卡发多少烦死了东方闪电开发技术老大房收款方健身房的是否离开
---

# 正文
`;

async function openPreview(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    (c) => (window as any).__biaoyue_openFile__("/tmp/2889.md", c, "2889.md"),
    DOC,
  );
  await page
    .locator('[data-testid="dpb-row"][data-key="long"]')
    .waitFor({ timeout: 10000 });
}

test("[#2889] 预览态文档属性值列铺满值行右缘且面板对齐正文测量宽", async ({
  page,
}) => {
  await openPreview(page);
  const metrics = await page.evaluate(() => {
    const panel = document.querySelector(
      '[data-testid="dpb-b"]',
    ) as HTMLElement;
    const row = document.querySelector(
      '[data-testid="dpb-row"][data-key="long"]',
    ) as HTMLElement;
    const value = row.querySelector(".dpb-b-value") as HTMLElement;
    const xCol = row.querySelector(".dpb-b-x") as HTMLElement;
    const preview = document.querySelector(".preview-content") as HTMLElement;
    const style = getComputedStyle(preview);
    const measure = parseFloat(style.getPropertyValue("--type-measure")) || 0;
    const rect = (el: Element) => el.getBoundingClientRect().toJSON();
    const range = document.createRange();
    range.selectNodeContents(value);
    const textRects = [...range.getClientRects()].map((r) => ({
      left: r.left,
      right: r.right,
    }));
    return {
      panel: rect(panel),
      row: rect(row),
      value: rect(value),
      xCol: rect(xCol),
      measure,
      vw: window.innerWidth,
      xDisplay: getComputedStyle(xCol).display,
      textRight: Math.max(...textRects.map((r) => r.right)),
      textLeft: Math.min(...textRects.map((r) => r.left)),
      readonlyClass: panel.className,
      panelTextWrap: getComputedStyle(panel).textWrapStyle,
    };
  });
  const rowRight = metrics.row.left + metrics.row.width;
  const valueRight = metrics.value.left + metrics.value.width;
  expect(metrics.measure).toBeGreaterThan(0);
  expect(Math.abs(metrics.panel.width - metrics.measure)).toBeLessThanOrEqual(
    2,
  );
  expect(metrics.xDisplay).toBe("none");
  // 预览宿主内会继承 .preview-content 的 text-wrap: pretty；WebKit 会把长值
  // 提前折行，值右侧多出一截空白。属性面板必须回落普通 text-wrap。
  expect(metrics.panelTextWrap).not.toBe("pretty");
  expect(
    Math.abs(valueRight - rowRight),
    "值列右缘贴值行右缘",
  ).toBeLessThanOrEqual(2);
  expect(metrics.textRight).toBeLessThanOrEqual(valueRight + 1);
  expect(metrics.textRight - metrics.textLeft).toBeGreaterThan(
    metrics.value.width * 0.8,
  );

  // 编辑态回归：删除位列保留，值列仍为删除叉号让位。
  await page.evaluate(() =>
    (window as any).__biaoyue_store__.getState().setEditorMode("edit"),
  );
  await page.waitForTimeout(400);
  const edit = await page.evaluate(() => {
    const row = document.querySelector(
      '[data-testid="dpb-row"][data-key="long"]',
    ) as HTMLElement;
    const value = row.querySelector(".dpb-b-value") as HTMLElement;
    const xCol = row.querySelector(".dpb-b-x") as HTMLElement;
    const rect = (el: Element) => el.getBoundingClientRect().toJSON();
    return {
      row: rect(row),
      value: rect(value),
      xCol: rect(xCol),
      xDisplay: getComputedStyle(xCol).display,
    };
  });
  expect(edit.xDisplay).not.toBe("none");
  expect(edit.xCol.width).toBeGreaterThanOrEqual(16);
  expect(edit.value.left + edit.value.width).toBeLessThanOrEqual(
    edit.row.left + edit.row.width - 20,
  );
});
