import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const DOC_PATH = "/tmp/embed-1220/doc.md";
const MD_PATH = "/tmp/embed-1220/assets/note.md";
const MD_CONTENT = [
  "# 嵌入式标题",
  "",
  "这是一段较长的正文内容，用来确认外层左中右对齐不会把内部正文一起居中或右对齐。",
  "",
  "## 二级标题",
  "",
  "更多正文内容。",
  "",
  "- 列表一",
  "- 列表二",
  "",
  "### 三级标题",
  "",
  "结尾正文。",
  "",
].join("\n");

async function boot(
  page: Page,
  doc = "![note](assets/note.md){align=center}\n",
): Promise<void> {
  await page.setViewportSize({ width: 1000, height: 760 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(
    ({ mdPath, mdContent }) => {
      const win = window as unknown as Record<string, any>;
      const internals = win.__TAURI_INTERNALS__;
      const originalInvoke = internals.invoke;
      internals.invoke = function (cmd: string, args: Record<string, unknown>) {
        if (cmd === "open_file_direct" && args?.path === mdPath) {
          return Promise.resolve({
            content: mdContent,
            path: mdPath,
            file_size: mdContent.length,
          });
        }
        return originalInvoke.call(this, cmd, args);
      };
    },
    { mdPath: MD_PATH, mdContent: MD_CONTENT },
  );
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ({ docPath, doc }) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(docPath, doc, "doc.md");
      win.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { docPath: DOC_PATH, doc },
  );
  await page.locator(".cm-embed-md h1").waitFor({ timeout: 10000 });
}

function tabCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      Object.keys(
        (window as unknown as Record<string, any>).__biaoyue_store__.getState()
          .tabs,
      ).length,
  );
}

test("嵌入 md：外层对齐只定位显示框，内部保持预览排版；三视图语义与无占位白底", async ({
  page,
}) => {
  await boot(page);
  const widget = page.locator('.cm-embed-widget[data-embed-kind="md"]');
  await widget.click();
  const panel = page.locator('[data-testid="embed-panel"]');
  await expect(panel).toBeVisible();

  // 三视图图标按参考截图：文本 / 卡片 / 预览，顺序固定。
  const icons = await panel
    .locator('[data-testid^="embed-panel-state-"] svg')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-icon")));
  expect(icons).toEqual([
    "TextModeOutlined",
    "CardViewOutlined",
    "PreviewMediaOutlined",
  ]);

  // 外层居中只落在行上；内部文档文本仍为左起（start），不被一起居中。
  const aligns = await page.evaluate(() => {
    const line = document.querySelector(".cm-line:has(.cm-embed-widget)");
    const md = document.querySelector(".cm-embed-md");
    const h1 = document.querySelector(".cm-embed-md h1");
    return {
      line: line ? getComputedStyle(line).textAlign : null,
      md: md ? getComputedStyle(md).textAlign : null,
      h1: h1 ? getComputedStyle(h1).textAlign : null,
    };
  });
  expect(aligns.line).toBe("center");
  expect(aligns.md).toBe("start");
  expect(aligns.h1).toBe("start");

  // 文本视图（第一个图标，state=card）：只显文件名/文件头，不显示正文。
  await panel.locator('[data-testid="embed-panel-state-card"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "card");
  await expect(widget.locator(".cm-embed-body")).toBeHidden();
  await expect(widget.locator(".cm-embed-name")).toBeVisible();
  await expect(widget.locator(".cm-embed-name-text")).toHaveText("note.md");

  // 卡片视图（中间图标，state=preview）：只显示文件卡头，不显示预览正文。
  await panel.locator('[data-testid="embed-panel-state-preview"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "preview");
  await expect(widget.locator(".cm-embed-body")).toBeHidden();
  await expect(widget.locator(".cm-embed-name")).toBeVisible();
  await expect(widget.locator(".cm-embed-name-text")).toHaveText("note.md");
  const previewBox = await widget.evaluate((el) => {
    const frame = el.querySelector<HTMLElement>(".cm-embed-frame")!;
    const body = el.querySelector<HTMLElement>(".cm-embed-body")!;
    const name = el.querySelector<HTMLElement>(".cm-embed-name")!;
    return {
      frameH: frame.getBoundingClientRect().height,
      bodyH: body.getBoundingClientRect().height,
      nameH: name.getBoundingClientRect().height,
      bodyDisplay: getComputedStyle(body).display,
    };
  });
  expect(previewBox.bodyDisplay).toBe("none");
  expect(previewBox.bodyH).toBe(0);
  expect(previewBox.frameH).toBeLessThanOrEqual(previewBox.nameH + 4);

  // 文本视图下文件名：单击只选中、双击才在新标签页打开。
  await panel.locator('[data-testid="embed-panel-state-card"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "card");
  await page.locator('[data-testid="pane-header"]').click();
  await expect(panel).toHaveCount(0);
  const before = await tabCount(page);
  await widget.locator(".cm-embed-name-text").click();
  await page.waitForTimeout(200);
  expect(await tabCount(page)).toBe(before);
  await expect(widget).toHaveAttribute("data-selected", "true");
  await expect(panel).toBeVisible();
  await widget.locator(".cm-embed-name-text").dblclick();
  await expect.poll(() => tabCount(page)).toBe(before + 1);
});

test("嵌入 md：缩略图只在滑入文件名称区域时出现，不随内容块滑入触发", async ({
  page,
}) => {
  await boot(page);
  const widget = page.locator('.cm-embed-widget[data-embed-kind="md"]');
  await widget.click();
  await page.locator('[data-testid="embed-panel-state-card"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "card");
  await page.locator('[data-testid="pane-header"]').click();

  const preview = page.locator('[data-testid="floating-preview"]');
  // 文本视图悬停文件名：弹出文档缩略图。
  await expect(widget.locator(".cm-embed-name")).toBeVisible();
  await widget.locator(".cm-embed-name-text").hover();
  await expect(preview).toHaveCount(1);
  await expect(preview.locator('[data-testid="preview-doc"]')).toContainText(
    "嵌入式标题",
  );
  await page.mouse.move(8, 8);
  await expect.poll(() => preview.count()).toBe(0);

  // 卡片视图只显示文件头（无预览正文），悬停文件名仍弹出缩略图。
  await widget.click();
  await page.locator('[data-testid="embed-panel-state-preview"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "preview");
  await expect(widget.locator(".cm-embed-body")).toBeHidden();
  await page.locator('[data-testid="pane-header"]').click();
  await widget.locator(".cm-embed-name-text").hover();
  await expect(preview).toHaveCount(1);
  await page.mouse.move(8, 8);
  await expect.poll(() => preview.count()).toBe(0);

  // 预览视图中滑入正文：不触发缩略图。
  await widget.click();
  await page.locator('[data-testid="embed-panel-state-embed"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "embed");
  await page.locator('[data-testid="pane-header"]').click();
  await widget.locator(".cm-embed-body").hover();
  await page.waitForTimeout(350);
  await expect(preview).toHaveCount(0);
});

test("预览态嵌入 md：外层居中不影响内部文字对齐，保持预览排版", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("preview");
  });
  const host = page.locator(".preview-content .preview-embed-md");
  await expect(host.locator("h1")).toHaveText("嵌入式标题", {
    timeout: 10000,
  });
  const state = await page.evaluate(() => {
    const host = document.querySelector<HTMLElement>(".preview-embed-md");
    const fig = host?.closest("figure");
    const h1 = host?.querySelector<HTMLElement>("h1");
    return {
      figure: fig ? getComputedStyle(fig).textAlign : null,
      host: host ? getComputedStyle(host).textAlign : null,
      h1: h1 ? getComputedStyle(h1).textAlign : null,
    };
  });
  expect(state.figure).toBe("center");
  expect(state.host).toBe("start");
  expect(state.h1).toBe("start");
});

test("嵌入 md：编辑态内文行距 / 段距与预览态嵌入一致（无 pre-wrap 空行）", async ({
  page,
}) => {
  await boot(page);
  const readStyles = (rootSel: string) =>
    page.evaluate((rootSel) => {
      const root = document.querySelector<HTMLElement>(rootSel);
      if (!root) return null;
      const pick = (tag: string) => {
        const el = root.querySelector<HTMLElement>(tag);
        if (!el) return null;
        const s = getComputedStyle(el);
        return {
          fontSize: s.fontSize,
          lineHeight: s.lineHeight,
          marginTop: s.marginTop,
          marginBottom: s.marginBottom,
          paddingInlineStart: s.paddingInlineStart,
        };
      };
      return {
        whiteSpace: getComputedStyle(root).whiteSpace,
        h1: pick("h1"),
        h2: pick("h2"),
        h3: pick("h3"),
        p: pick("p"),
        ul: pick("ul"),
        li: pick("li"),
      };
    }, rootSel);

  const editStyles = await readStyles(".cm-embed-md");
  expect(editStyles).not.toBeNull();
  expect(editStyles?.whiteSpace).toBe("normal");
  expect(editStyles?.h1).not.toBeNull();
  expect(editStyles?.p).not.toBeNull();
  expect(editStyles?.li).not.toBeNull();

  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("preview");
  });
  await expect(page.locator(".preview-embed-md h1")).toHaveText("嵌入式标题", {
    timeout: 10000,
  });
  const previewStyles = await readStyles(".preview-embed-md");
  expect(previewStyles).not.toBeNull();
  for (const key of ["h1", "h2", "h3", "p", "ul", "li"] as const) {
    expect(editStyles?.[key]).toEqual(previewStyles?.[key]);
  }
});

test("显式高度嵌入切三视图：文本/卡片无白底，视口不跳，不选中正文", async ({
  page,
}) => {
  const filler = Array.from(
    { length: 4 },
    (_, i) => `前置段落 ${i}：用于把嵌入块放到文档中部，验证切换视图保持视口。`,
  ).join("\n\n");
  const tail = Array.from({ length: 24 }, (_, i) => `后置段落 ${i}`).join(
    "\n\n",
  );
  await boot(
    page,
    `${filler}\n\n![note](assets/note.md){width=760 height=438 align=center}\n\n${tail}\n`,
  );
  const widget = page.locator('.cm-embed-widget[data-embed-kind="md"]');
  await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;
    const el = document.querySelector<HTMLElement>(".cm-embed-widget")!;
    scroller.scrollTop = Math.max(
      0,
      scroller.scrollTop + el.getBoundingClientRect().top - 180,
    );
  });
  await page.waitForTimeout(300);
  const before = await widget.evaluate((el) => el.getBoundingClientRect().top);
  const scrollerBefore = await page.evaluate(
    () => document.querySelector<HTMLElement>(".cm-scroller")!.scrollTop,
  );
  await widget.click();
  const panel = page.locator('[data-testid="embed-panel"]');
  await expect(panel).toBeVisible();

  // 文本视图：只留有文件名头，不保留 438px 外框/白底；视口位置不跳。
  await panel.locator('[data-testid="embed-panel-state-card"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "card");
  const textView = await widget.evaluate((el) => {
    const frame = el.querySelector<HTMLElement>(".cm-embed-frame")!;
    const name = el.querySelector<HTMLElement>(".cm-embed-name")!;
    return {
      top: el.getBoundingClientRect().top,
      frameH: frame.getBoundingClientRect().height,
      nameH: name.getBoundingClientRect().height,
      frameBottom: frame.getBoundingClientRect().bottom,
      nameBottom: name.getBoundingClientRect().bottom,
    };
  });
  expect(textView.frameH).toBeLessThanOrEqual(textView.nameH + 4);
  expect(
    Math.abs(textView.frameBottom - textView.nameBottom),
  ).toBeLessThanOrEqual(3);
  expect(Math.abs(textView.top - before)).toBeLessThanOrEqual(3);

  // 卡片视图：只显示文件卡头（不显示预览正文），外框随头部收口、无白底。
  await panel.locator('[data-testid="embed-panel-state-preview"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "preview");
  await expect(widget.locator(".cm-embed-body")).toBeHidden();
  const cardView = await widget.evaluate((el) => {
    const frame = el.querySelector<HTMLElement>(".cm-embed-frame")!;
    const body = el.querySelector<HTMLElement>(".cm-embed-body")!;
    const name = el.querySelector<HTMLElement>(".cm-embed-name")!;
    return {
      top: el.getBoundingClientRect().top,
      frameH: frame.getBoundingClientRect().height,
      bodyH: body.getBoundingClientRect().height,
      nameH: name.getBoundingClientRect().height,
    };
  });
  expect(cardView.bodyH).toBe(0);
  expect(cardView.frameH).toBeLessThanOrEqual(cardView.nameH + 4);
  expect(Math.abs(cardView.top - before)).toBeLessThanOrEqual(3);

  // 取消选中后单击卡片视图文件头：不选中文字、不跳转。
  await page.locator('[data-testid="pane-header"]').click();
  const scrollBeforeClick = await page.evaluate(
    () => document.querySelector<HTMLElement>(".cm-scroller")!.scrollTop,
  );
  const box = (await widget.locator(".cm-embed-name").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(
    await page.evaluate(() => window.getSelection()?.toString() ?? ""),
  ).toBe("");
  const scrollAfterClick = await page.evaluate(
    () => document.querySelector<HTMLElement>(".cm-scroller")!.scrollTop,
  );
  expect(Math.abs(scrollAfterClick - scrollBeforeClick)).toBeLessThanOrEqual(3);

  // 预览视图恢复全尺寸正文（显式 height=438 生效）。
  await widget.click();
  await panel.locator('[data-testid="embed-panel-state-embed"]').click();
  await expect(widget).toHaveAttribute("data-embed-state", "embed");
  const embedH = await widget
    .locator(".cm-embed-frame")
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(Math.abs(embedH - 438)).toBeLessThanOrEqual(2);
  expect(before).toBeGreaterThan(0);
  expect(scrollerBefore).toBeGreaterThan(0);
});

test("4 空格缩进的嵌入 md 在编辑态与预览态都不退化成源码块", async ({
  page,
}) => {
  await boot(page, "    ![note](assets/note.md){width=760 align=left}\n");
  const widget = page.locator('.cm-embed-widget[data-embed-kind="md"]');
  await expect(widget).toHaveCount(1);
  await expect(widget.locator(".cm-embed-md h1")).toHaveText("嵌入式标题", {
    timeout: 10000,
  });
  await expect(page.locator(".cm-line .code-block")).toHaveCount(0);

  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("preview");
  });
  const preview = page.locator(".preview-content .preview-embed-md");
  await expect(preview.locator("h1")).toHaveText("嵌入式标题", {
    timeout: 10000,
  });
  const state = await page.evaluate(() => ({
    embedCount: document.querySelectorAll(".preview-content .preview-embed-md")
      .length,
    rawCodeBlock: Array.from(
      document.querySelectorAll(".preview-content .code-block"),
    ).some((el) => el.textContent?.includes("assets/note.md")),
  }));
  expect(state.embedCount).toBe(1);
  expect(state.rawCodeBlock).toBe(false);
});

test("嵌入 md：窄格大宽度不超出页面，连续切对齐不重建 DOM 且选中态即时同步", async ({
  page,
}) => {
  await boot(
    page,
    "![note](assets/note.md){width=969 height=438 align=left}\n",
  );
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .splitPane("row");
  });
  await page.waitForTimeout(300);
  const widget = page.locator('.cm-embed-widget[data-embed-kind="md"]').first();
  await expect(widget).toBeVisible();
  await widget.evaluate((el) => {
    (window as unknown as Record<string, any>).__embedNode = el;
  });
  await widget.click();
  const panel = page.locator('[data-testid="embed-panel"]');
  await expect(panel).toBeVisible();

  const fitsPane = async () => {
    const m = await widget.evaluate((el) => {
      const frame = el.querySelector<HTMLElement>(".cm-embed-frame")!;
      const scroller = el.closest<HTMLElement>(".cm-scroller")!;
      const pane = el.closest<HTMLElement>("[data-pane-id]")!;
      const fr = frame.getBoundingClientRect();
      const pr = pane.getBoundingClientRect();
      return {
        sameNode: (window as unknown as Record<string, any>).__embedNode === el,
        frameW: fr.width,
        frameRight: fr.right,
        paneW: pr.width,
        paneRight: pr.right,
        scrollW: scroller.scrollWidth,
        clientW: scroller.clientWidth,
      };
    });
    expect(m.sameNode).toBe(true);
    expect(m.frameW).toBeLessThanOrEqual(m.paneW + 1);
    expect(m.frameRight).toBeLessThanOrEqual(m.paneRight + 1);
    expect(m.scrollW).toBeLessThanOrEqual(m.clientW + 1);
  };

  await fitsPane();
  for (const align of ["center", "right", "left", "center", "right"]) {
    const btn = page.locator(`[data-testid="embed-panel-align-${align}"]`);
    await btn.click();
    await expect(widget).toHaveAttribute("data-align", align);
    await expect(btn).toHaveAttribute("aria-pressed", "true");
    const docText = await page.evaluate(() =>
      Object.values(
        (window as unknown as Record<string, any>).__biaoyue_store__.getState()
          .tabs,
      )
        .map((t: any) => t.content)
        .join("\n"),
    );
    expect(docText).toContain(`align=${align}`);
    await fitsPane();
  }

  // 三视图切换后同样收口在格内（右对齐状态保持）。
  for (const state of ["preview", "card", "embed"]) {
    await page.locator(`[data-testid="embed-panel-state-${state}"]`).click();
    await expect(widget).toHaveAttribute("data-embed-state", state);
    await fitsPane();
  }
  await expect(widget).toHaveAttribute("data-align", "right");
});
