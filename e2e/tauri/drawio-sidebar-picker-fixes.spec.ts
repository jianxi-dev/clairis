import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3531");
mkdirSync(ART, { recursive: true });

async function bootEditor(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_openFile__?: (
          path: string,
          content: string,
          title: string,
        ) => void;
      }
    ).__biaoyue_openFile__?.(
      "/Users/test/sample-fidelity.drawio",
      "",
      "sample-fidelity.drawio",
    );
  });
  await page.getByTestId("drawio-edit-entry").click();
  const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
  await expect(
    frame.locator(".geDiagramContainer, .geBackground").first(),
  ).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(1000);
  return frame;
}

test("drawio 左侧栏：折叠/展开合并为单个上下三角切换按钮（R-1）", async ({
  page,
}) => {
  const frame = await bootEditor(page);
  const actions = frame.locator(".biaoyue-sidebar-action");
  await expect(actions).toHaveCount(2);
  const toggle = actions.first();
  await expect(toggle).toHaveAttribute("title", "折叠所有");
  await expect(toggle).toHaveAttribute("data-biaoyue-state", "expanded");
  await expect(toggle.locator("path")).toHaveAttribute("d", "M8 4l5 8H3z");
  await page.screenshot({ path: `${ART}/01-toggle-expanded.png` });

  await toggle.click();
  await page.waitForTimeout(700);
  const collapsedState = await frame.locator("body").evaluate(() => ({
    expanded: document.querySelectorAll(
      '.biaoyue-palette-wrap[data-biaoyue-expanded="1"]',
    ).length,
    toggleCount: document.querySelectorAll(".biaoyue-sidebar-action").length,
  }));
  expect(collapsedState.expanded).toBe(0);
  expect(collapsedState.toggleCount).toBe(2);
  await expect(actions.first()).toHaveAttribute("title", "展开所有");
  await expect(actions.first()).toHaveAttribute(
    "data-biaoyue-state",
    "collapsed",
  );
  await expect(actions.first().locator("path")).toHaveAttribute(
    "d",
    "M8 12L3 4h10z",
  );
  await page.screenshot({ path: `${ART}/02-toggle-collapsed.png` });

  await actions.first().click();
  await page.waitForTimeout(1100);
  const expandedState = await frame.locator("body").evaluate(() => ({
    expanded: document.querySelectorAll(
      '.biaoyue-palette-wrap[data-biaoyue-expanded="1"]',
    ).length,
  }));
  expect(expandedState.expanded).toBeGreaterThan(0);
  await expect(actions.first()).toHaveAttribute("title", "折叠所有");
  await expect(actions.first().locator("path")).toHaveAttribute(
    "d",
    "M8 4l5 8H3z",
  );
});

test("drawio 编辑态：右侧格式面板恢复紧凑布局，不受左侧栏滚动规则影响（R-2）", async ({
  page,
}) => {
  const frame = await bootEditor(page);
  await frame.locator("body").evaluate(() => {
    const w = window as unknown as {
      __drawioEditorUi?: {
        editor: {
          graph: {
            insertVertex: (
              parent: unknown,
              id: string | null,
              value: string,
              x: number,
              y: number,
              width: number,
              height: number,
              style: string,
            ) => unknown;
            getDefaultParent: () => unknown;
            setSelectionCell: (cell: unknown) => void;
          };
        };
        toggleFormatPanel: (visible: boolean) => void;
      };
    };
    const ui = w.__drawioEditorUi;
    if (!ui) return;
    const graph = ui.editor.graph;
    const v = graph.insertVertex(
      graph.getDefaultParent(),
      null,
      "测试",
      80,
      80,
      120,
      60,
      "rounded=1;whiteSpace=wrap;html=1;",
    );
    graph.setSelectionCell(v);
    ui.toggleFormatPanel(true);
  });
  await page.waitForTimeout(900);
  const panel = await frame.locator("body").evaluate(() => {
    const format = document.querySelector(".geFormatContainer") as HTMLElement;
    const titles = document.querySelector(
      ".geFormatTitleContainer",
    ) as HTMLElement;
    const items = Array.from(document.querySelectorAll(".geFormatTitle")).map(
      (el) => {
        const r = el.getBoundingClientRect();
        return {
          text: (el.textContent ?? "").trim(),
          w: Math.round(r.width),
          h: Math.round(r.height),
          top: Math.round(r.top),
        };
      },
    );
    const leftScroller = document.querySelector(
      ".geEditor > .geSidebarContainer:not(.geFormatContainer) > div:first-child",
    ) as HTMLElement | null;
    return {
      formatWidth: Math.round(format.getBoundingClientRect().width),
      formatHeight: Math.round(format.getBoundingClientRect().height),
      titleHeight: Math.round(titles.getBoundingClientRect().height),
      titleTop: Math.round(titles.getBoundingClientRect().top),
      items,
      leftScrollerVisible: leftScroller
        ? leftScroller.offsetParent !== null
        : false,
      leftOverflowY: leftScroller
        ? getComputedStyle(leftScroller).overflowY
        : null,
    };
  });
  expect(panel.formatWidth).toBeGreaterThanOrEqual(240);
  expect(panel.titleHeight).toBe(34);
  expect(panel.items.length).toBeGreaterThanOrEqual(2);
  for (const item of panel.items) {
    expect(item.h, `格式页签 ${item.text} 不应被拉满整屏`).toBeLessThan(60);
    expect(item.w).toBeLessThan(panel.formatWidth);
  }
  expect(panel.leftScrollerVisible).toBe(true);
  expect(panel.leftOverflowY).toBe("auto");
  await page.screenshot({ path: `${ART}/03-format-panel.png` });
});

async function showPicker(
  page: Page,
  frame: ReturnType<Page["frameLocator"]>,
  dir: "east" | "west",
) {
  await frame.locator("body").evaluate((_body, d) => {
    const w = window as unknown as {
      __drawioEditorUi?: {
        showShapePicker: (
          x: number,
          y: number,
          cell: null,
          callback: null,
          direction: string,
          hover: boolean,
        ) => unknown;
      };
    };
    const diag = document.querySelector(".geDiagramContainer") as HTMLElement;
    const ui = w.__drawioEditorUi;
    if (!ui || !diag) return;
    ui.showShapePicker(
      diag.scrollLeft + 260,
      diag.scrollTop + 160,
      null,
      null,
      d,
      true,
    );
    const picker = document.querySelector(".geShapePicker") as HTMLElement;
    if (picker) {
      picker.style.left = diag.scrollLeft + 260 + "px";
      picker.style.top = diag.scrollTop + 160 + "px";
      picker.style.transform = "none";
    }
  }, dir);
  await page.waitForTimeout(250);
  const item = frame.locator(".geShapePicker a").nth(0);
  const box = await item.boundingBox();
  expect(box, "形状选择浮层应有可悬停条目").not.toBeNull();
  if (!box) return null;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(
      async () =>
        frame.locator("body").evaluate(() => {
          const tip = document.querySelector(
            ".geSidebarTooltip",
          ) as HTMLElement | null;
          return !!tip && getComputedStyle(tip).display === "block";
        }),
      { timeout: 4000, message: "悬停图形应显示预览缩略图" },
    )
    .toBe(true);
  return frame.locator("body").evaluate(() => {
    const picker = document.querySelector(".geShapePicker") as HTMLElement;
    const tip = document.querySelector(".geSidebarTooltip") as HTMLElement;
    const pr = picker.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    return {
      dir: picker.getAttribute("data-biaoyue-picker-dir"),
      picker: {
        left: pr.left,
        right: pr.right,
        top: pr.top,
        bottom: pr.bottom,
      },
      tip: { left: tr.left, right: tr.right, top: tr.top, bottom: tr.bottom },
      viewport: { w: window.innerWidth, h: window.innerHeight },
      pickerCount: document.querySelectorAll(".geShapePicker").length,
    };
  });
}

test("drawio 形状选择浮层：鼠标离开即关闭、无残留，悬停预览按展开方向定位（R-3）", async ({
  page,
}) => {
  const frame = await bootEditor(page);

  const east = await showPicker(page, frame, "east");
  expect(east).not.toBeNull();
  if (!east) return;
  expect(east.dir).toBe("east");
  expect(east.pickerCount).toBe(1);
  expect(east.tip.left).toBeGreaterThanOrEqual(east.picker.right + 4);
  expect(east.tip.right).toBeLessThanOrEqual(east.viewport.w - 4);
  await page.screenshot({ path: `${ART}/04-picker-preview-east.png` });

  // 离开浮层 → 立即关闭并清理悬停预览
  const pickerBox = await frame.locator(".geShapePicker").boundingBox();
  expect(pickerBox).not.toBeNull();
  if (pickerBox) {
    await page.mouse.move(pickerBox.x - 100, pickerBox.y + 20, { steps: 4 });
  }
  await page.waitForTimeout(450);
  const closed = await frame.locator("body").evaluate(() => ({
    pickerCount: document.querySelectorAll(".geShapePicker").length,
    uiPicker: !!(
      window as unknown as { __drawioEditorUi?: { shapePicker?: unknown } }
    ).__drawioEditorUi?.shapePicker,
    tipDisplay: (() => {
      const tip = document.querySelector(
        ".geSidebarTooltip",
      ) as HTMLElement | null;
      return tip ? getComputedStyle(tip).display : null;
    })(),
  }));
  expect(closed.pickerCount).toBe(0);
  expect(closed.uiPicker).toBe(false);
  expect(closed.tipDisplay === null || closed.tipDisplay === "none").toBe(true);

  const west = await showPicker(page, frame, "west");
  expect(west).not.toBeNull();
  if (!west) return;
  expect(west.dir).toBe("west");
  expect(west.pickerCount).toBe(1);
  expect(west.tip.right).toBeLessThanOrEqual(west.picker.left - 4);
  expect(west.tip.left).toBeGreaterThanOrEqual(4);
  await page.screenshot({ path: `${ART}/05-picker-preview-west.png` });

  // 连续弹出两个浮层时，旧浮层被替换，页面最多 1 个
  const multi = await frame.locator("body").evaluate(() => {
    const w = window as unknown as {
      __drawioEditorUi?: {
        showShapePicker: (
          x: number,
          y: number,
          cell: null,
          callback: null,
          direction: string,
          hover: boolean,
        ) => unknown;
      };
    };
    const diag = document.querySelector(".geDiagramContainer") as HTMLElement;
    w.__drawioEditorUi?.showShapePicker(
      diag.scrollLeft + 320,
      diag.scrollTop + 180,
      null,
      null,
      "east",
      true,
    );
    return {
      count: document.querySelectorAll(".geShapePicker").length,
      dir: document
        .querySelector(".geShapePicker")
        ?.getAttribute("data-biaoyue-picker-dir"),
    };
  });
  expect(multi.count).toBe(1);
  expect(multi.dir).toBe("east");
});
