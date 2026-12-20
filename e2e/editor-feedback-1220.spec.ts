import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page, path: string, doc: string): Promise<void> {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ({ path, doc }) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(path, doc, path.split("/").pop());
      win.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { path, doc },
  );
  await page.waitForTimeout(400);
}

async function docText(page: Page): Promise<string> {
  return page.evaluate(() =>
    (window as unknown as Record<string, any>).__biaoyue_editor_ref__
      .getActiveEditorView()
      .state.doc.toString(),
  );
}

async function selectPhrase(page: Page, phrase: string): Promise<void> {
  await page.evaluate((phrase) => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const doc = view.state.doc.toString();
    const from = doc.indexOf(phrase);
    if (from < 0) throw new Error(`phrase not found: ${phrase}`);
    view.focus();
    view.dispatch({ selection: { anchor: from, head: from + phrase.length } });
  }, phrase);
  await page.waitForTimeout(450);
}

/** 按可见文字（忽略标签与行内标记）选中片段，模拟鼠标拖选。 */
async function selectVisibleText(page: Page, phrase: string): Promise<void> {
  await page.evaluate((phrase) => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const doc = view.state.doc.toString();
    let visible = "";
    const map: number[] = [];
    let i = 0;
    while (i < doc.length) {
      if (doc[i] === "<") {
        const close = doc.indexOf(">", i);
        if (close >= 0) {
          i = close + 1;
          continue;
        }
      }
      if (doc.startsWith("**", i) || doc.startsWith("~~", i)) {
        i += 2;
        continue;
      }
      if (doc[i] === "*" || doc[i] === "_") {
        i += 1;
        continue;
      }
      visible += doc[i];
      map.push(i);
      i += 1;
    }
    const at = visible.indexOf(phrase);
    if (at < 0) throw new Error(`visible phrase not found: ${phrase}`);
    view.focus();
    view.dispatch({
      selection: { anchor: map[at], head: map[at + phrase.length - 1] + 1 },
    });
  }, phrase);
  await page.waitForTimeout(450);
}

test("多级任务：点击左侧缩进仍落在正文起点，输入不破坏任务标记", async ({
  page,
}) => {
  const doc =
    "- [ ] sdlk\n- [ ] sdlkf\n      - [ ] 数量肯德基发\n      - [ ] 索拉卡党风建设\n";
  await boot(page, "/tmp/1220-task.md", doc);
  const rect = await page.evaluate(() => {
    const line = document.querySelectorAll(".cm-line")[2] as HTMLElement;
    const r = line.getBoundingClientRect();
    return { x: r.x, y: r.y, h: r.height };
  });
  await page.mouse.click(rect.x + 4, rect.y + rect.h / 2);
  await page.waitForTimeout(120);
  const caret = await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    return { column: head - line.from, line: line.number };
  });
  expect(caret.line).toBe(3);
  expect(caret.column).toBe(12);
  await page.keyboard.type("AB");
  await page.waitForTimeout(120);
  expect(await docText(page)).toBe(
    "- [ ] sdlk\n- [ ] sdlkf\n      - [ ] AB数量肯德基发\n      - [ ] 索拉卡党风建设\n",
  );
  await expect(page.locator('[data-testid="task-checkbox"]')).toHaveCount(4);
});

test("格式刷锁定后重复刷已下划线文字不嵌套 <u>、不露出格式源码", async ({
  page,
}) => {
  const stamp =
    "text-decoration-style:wavy;text-decoration-color:#419e34;--u-color:#419e34";
  const source = `<u style="${stamp}">源格式</u>`;
  const target =
    "1. 假期台账（年度预录） → 假期开始前 5 天触发待办 → 按假期类型分流";
  await boot(page, "/tmp/1220-painter.md", `${source}\n\n${target}\n`);
  const sourceBox = await page.locator(".cm-line").first().boundingBox();
  await page.mouse.click(
    sourceBox!.x + sourceBox!.width - 40,
    sourceBox!.y + sourceBox!.height / 2,
    { clickCount: 3 },
  );
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('[data-action="painter"]').dblclick();
  await expect(capsule.locator('[data-action="painter"]')).toHaveClass(
    /is-active/,
  );
  await selectPhrase(page, "假期开始前 5 天触发待办");
  await selectPhrase(page, "假期开始前");
  await selectPhrase(page, "5 天触发待办");
  const text = await docText(page);
  expect(text.match(/<u\b/g)).toHaveLength(2);
  expect(text).not.toContain("<u><u");
  expect(text).not.toContain("<u style=</u>");
  expect(text).toContain(`<u style="${stamp}">假期开始前 5 天触发待办</u>`);
  const rendered = await page.locator(".cm-line").nth(2).textContent();
  expect(rendered).not.toContain("<u");
});

test("表格单元格下划线即时显示并可撤销/重做，离焦后写回文档可撤销", async ({
  page,
}) => {
  const doc = "| A | B |\n| --- | --- |\n| hello world | x |\n";
  await boot(page, "/tmp/1220-table.md", doc);
  await page
    .locator(".cm-table-cell-text")
    .filter({ hasText: "hello world" })
    .click();
  await page.waitForTimeout(250);
  const selectWord = async (): Promise<void> => {
    await page.evaluate(() => {
      const editor = document.querySelector(
        ".cm-table-cell-input",
      ) as HTMLElement;
      editor.focus();
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      let node: Node | null = null;
      while (walker.nextNode()) {
        if (walker.currentNode.textContent?.includes("world")) {
          node = walker.currentNode;
          break;
        }
      }
      if (!node) throw new Error("cell text node missing");
      const index = node.textContent!.indexOf("world");
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + 5);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    });
    await page.waitForTimeout(220);
  };
  await selectWord();
  await page.locator('.capsule-btn[data-action="format-underline"]').click();
  await page
    .locator(
      '[data-testid="capsule-underline-panel"] button[aria-label="下划线波浪"]',
    )
    .click();
  await page.waitForTimeout(250);
  await expect(page.locator(".cm-table-cell-input u")).toHaveAttribute(
    "style",
    /text-decoration-style:wavy/,
  );
  const cleared = await page.evaluate(() => {
    const word = window.getSelection()?.getRangeAt(0).getBoundingClientRect();
    const panel = document
      .querySelector('[data-testid="capsule-underline-panel"]')
      ?.getBoundingClientRect();
    return Boolean(word && panel && panel.top >= word.bottom - 1);
  });
  expect(cleared).toBe(true);
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(250);
  await expect(page.locator(".cm-table-cell-input u")).toHaveCount(0);
  await page.keyboard.press("Meta+Shift+z");
  await page.waitForTimeout(250);
  await expect(page.locator(".cm-table-cell-input u")).toHaveCount(1);
  await page.mouse.click(1300, 600);
  await page.waitForTimeout(350);
  expect(await docText(page)).toContain(
    '<u style="text-decoration-style:wavy">world</u>',
  );
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(350);
  expect(await docText(page)).toBe(doc);
});

test("连续高亮块手柄逐卡片对齐，不全部堆到第一张卡片", async ({ page }) => {
  const doc =
    "> [!highlight] 上课了\n> 内容一\n> [!TIP] 提示\n> 内容二\n> [!QUESTION] 询问\n> 内容三\n";
  await boot(page, "/tmp/1220-callout.md", doc);
  await page.waitForTimeout(250);
  const metrics = await page.evaluate(() => {
    const cards = [...document.querySelectorAll(".cm-callout")].map((el) =>
      Math.round(el.getBoundingClientRect().top),
    );
    const handles = [...document.querySelectorAll(".cm-block-handle")]
      .filter((el) => {
        const icon = el.querySelector("[data-icon]")?.getAttribute("data-icon");
        return icon === "CalloutOutlined" || icon === "HighlightBlockOutlined";
      })
      .map((el) => Math.round(el.getBoundingClientRect().top));
    return { cards, handles };
  });
  expect(metrics.cards).toHaveLength(3);
  expect(metrics.handles).toHaveLength(3);
  for (let i = 0; i < 3; i += 1) {
    expect(
      Math.abs(metrics.handles[i]! - metrics.cards[i]!),
    ).toBeLessThanOrEqual(2);
  }
});

test("表格带列宽注释时悬停表格左侧仍出现转换手柄", async ({ page }) => {
  const doc =
    "<!-- table-widths: 50,50 -->\n<!-- table-widths: 60,40 -->\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n后续段落。\n";
  await boot(page, "/tmp/1220-width-table.md", doc);
  await page.waitForTimeout(250);
  const box = await page.locator(".cm-table-wrap").first().boundingBox();
  if (!box) throw new Error("table widget missing");
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.move(box.x + 22, box.y + 22);
  await page.waitForTimeout(500);
  const handle = page
    .locator(
      '.cm-block-handle.cm-block-handle-visible:has([data-icon="TableGridOutlined"])',
    )
    .first();
  await expect(handle).toHaveCount(1);
});

test("新建空白文档：第一行可输入文字，斜杠可见并弹出菜单", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .newTab();
  });
  await page.waitForTimeout(500);
  const line = await page.locator(".cm-line").first().boundingBox();
  if (!line) throw new Error("new document line missing");
  await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
  await page.keyboard.type("abc");
  await page.waitForTimeout(150);
  expect(await docText(page)).toContain("abc");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("/");
  await page.waitForTimeout(250);
  expect(await docText(page)).toContain("/");
  await expect(page.locator(".mdb-slash-menu")).toBeVisible();
  await expect(page.locator(".cm-line").first()).toContainText("/");
});

test("新建文档属性面板展开时，首行仍可直接输入；落到隐藏块边界会自动落到可编辑行", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_store__.getState().newTab();
  });
  await page.waitForTimeout(400);
  // 展开文档属性面板，模拟用户看到面板后点击下方首行。
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    const s = win.__biaoyue_store__.getState();
    const id = s.activeTabId as string;
    const dp = win.__biaoyue_doc_property__.getState();
    dp.setFullyHidden(id, false);
    dp.setCollapsed(id, false);
    dp.setHidden(id, false);
  });
  await page.waitForTimeout(300);
  await expect(page.locator(".dpb-panel")).toBeVisible();
  // 把选区送到隐藏块边界 bodyStart（旧实现下一次按键会跑到下一行）。
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const doc = view.state.doc.toString();
    const bodyStart = doc.indexOf("\n---\n") + "\n---\n".length;
    view.dispatch({ selection: { anchor: bodyStart } });
  });
  await page.waitForTimeout(100);
  const line = await page.locator(".cm-line").first().boundingBox();
  if (!line) throw new Error("new document first line missing");
  await page.mouse.click(line.x + 20, line.y + line.height / 2);
  await page.keyboard.type("首行");
  await page.waitForTimeout(150);
  const text = await docText(page);
  expect(text.endsWith("\n\n首行")).toBe(true);
  expect(await page.locator(".cm-line").first().textContent()).toBe("首行");
  await page.keyboard.press("Enter");
  await page.keyboard.type("二行");
  await page.waitForTimeout(150);
  expect(await docText(page)).toMatch(/\n\n首行\n二行$/);
  expect(
    await page
      .locator(".cm-line")
      .evaluateAll((els) => els.slice(0, 2).map((el) => el.textContent)),
  ).toEqual(["首行", "二行"]);
});

test("格式刷混刷颜色与下划线：嵌套 span 不裸露源码；跨 span 选区加下划线保持标签闭合", async ({
  page,
}) => {
  const stamp =
    "text-decoration-style:hollow-dot;text-decoration-color:#f0b622;--u-color:#f0b622";
  const doc = [
    `<u style="${stamp}"><span class="mdb-color-cyan">源格式</span></u>`,
    "",
    "重点工作",
    "1. 整改、月报和假期字段类型、业务关系配置调整",
    "",
    "天检公司",
    '安全业务包迁移生产系统，<span class="mdb-color-cyan">申请开通</span>相关配置权限',
    "致远项目组",
  ].join("\n");
  await boot(page, "/tmp/1220-painter-mixed.md", doc);
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
  await selectPhrase(page, "源格式");
  await page
    .locator('[data-testid="selection-capsule"] [data-action="painter"]')
    .dblclick();
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const d = view.state.doc.toString();
    const from = d.indexOf("重点工作");
    const to = d.indexOf("致远项目组") + "致远项目组".length;
    view.focus();
    view.dispatch({ selection: { anchor: from, head: to } });
  });
  await page.waitForTimeout(400);
  const source = await docText(page);
  expect(source).toContain(
    '<span class="mdb-color-cyan">申请开通</span>相关配置权限',
  );
  const rendered = await page.evaluate(() =>
    [...document.querySelectorAll(".cm-line")].map((el) => el.textContent),
  );
  const joined = rendered.join("\n");
  expect(joined).not.toContain("<u");
  expect(joined).not.toContain("</u>");
  expect(joined).toContain("重点工作");
  expect(joined).toContain("安全业务包迁移生产系统，申请开通相关配置权限");
  expect(joined).toContain("致远项目组");

  // 跨已有颜色 span 边界的选区手动加下划线：不得生成交叉标签。
  const doc2 = '前缀 <span class="mdb-color-cyan">申请开通</span>相关配置权限';
  await boot(page, "/tmp/1220-underline-cross.md", doc2);
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const d = view.state.doc.toString();
    const from = d.indexOf("请开通");
    const to = d.indexOf("权限", from) + 2;
    view.focus();
    view.dispatch({ selection: { anchor: from, head: to } });
  });
  await page.waitForTimeout(250);
  const cap = page.locator('[data-testid="selection-capsule"]');
  await cap.locator('.capsule-btn[data-action="format-underline"]').hover();
  await expect(
    page.locator('[data-testid="capsule-underline-panel"]'),
  ).toBeVisible();
  await page
    .locator(
      '[data-testid="capsule-underline-panel"] .capsule-panel-sample[aria-label="下划线波浪"]',
    )
    .click();
  await page.waitForTimeout(200);
  const crossSource = await docText(page);
  expect(crossSource).toBe(
    '前缀 <span class="mdb-color-cyan">申</span><u style="text-decoration-style:wavy"><span class="mdb-color-cyan">请开通</span>相关配置权限</u>',
  );
  const crossRendered = await page.evaluate(
    () => document.querySelector(".cm-line")?.textContent ?? "",
  );
  expect(crossRendered).not.toContain("<u");
  expect(crossRendered).not.toContain("</u>");
});

test("IME 组合期间录入多级任务立即渲染复选框；嵌套控件的组合不污染正文装饰", async ({
  page,
}) => {
  await boot(page, "/tmp/1220-comp-task.md", "- [ ] first\n");
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    // 嵌套控件的 compositionstart 不得让正文装饰永久停在旧快照。
    document
      .querySelector(".cm-line")
      ?.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
      );
    view.dispatch({
      changes: {
        from: view.state.doc.length,
        insert: "- [ ] second\n",
      },
    });
  });
  await page.waitForTimeout(150);
  expect(await page.locator('[data-testid="task-checkbox"]').count()).toBe(2);

  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    view.contentDOM.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
    );
    view.dispatch({
      changes: {
        from: view.state.doc.length,
        insert: "  - [ ] nested\n- [ ] third\n",
      },
    });
  });
  await page.waitForTimeout(150);
  expect(await page.locator('[data-testid="task-checkbox"]').count()).toBe(4);
  const lines = await page.evaluate(() =>
    [...document.querySelectorAll(".cm-line")].map((el) => el.textContent),
  );
  expect(lines.join("|")).not.toContain("- [ ]");
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_editor_ref__
      .getActiveEditorView()
      .contentDOM.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true, data: "" }),
      );
  });
  await page.waitForTimeout(150);
  expect(await page.locator('[data-testid="task-checkbox"]').count()).toBe(4);
});

test("表格单元格内跨颜色文本拖选下划线一次生效，恢复默认一次去除且保留选区", async ({
  page,
}) => {
  const doc =
    '| A | B |\n| --- | --- |\n| <span class="mdb-color-cyan">申请开通</span>相关配置权限 | x |\n';
  await boot(page, "/tmp/1220-cell-color-underline.md", doc);
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
  await page
    .locator('.cm-table td[data-row="0"][data-col="0"] .cm-table-cell-text')
    .click();
  await page.waitForTimeout(300);
  // 真实鼠标拖选（跨 span 文本节点边界）。
  const pts = await page.evaluate(() => {
    const editor = document.querySelector(".cm-table-cell-input")!;
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let node: Node | null = null;
    while (walker.nextNode()) {
      if (walker.currentNode.textContent?.includes("相关配置权限")) {
        node = walker.currentNode;
        break;
      }
    }
    if (!node) throw new Error("cell text node missing");
    const index = node.textContent!.indexOf("相关配置权限");
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + 6);
    const rects = [...range.getClientRects()];
    const first = rects[0]!;
    const last = rects[rects.length - 1]!;
    return {
      sx: first.left + 1,
      sy: first.top + first.height / 2,
      ex: last.right - 1,
      ey: last.top + last.height / 2,
    };
  });
  await page.mouse.move(pts.sx, pts.sy);
  await page.mouse.down();
  await page.mouse.move(pts.ex, pts.ey, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  await page.locator(".capsule-btn[data-action='format-underline']").hover();
  const panel = page.locator('[data-testid="capsule-underline-panel"]');
  await expect(panel).toBeVisible();
  await panel.locator('.capsule-panel-sample[aria-label="下划线波浪"]').click();
  await page.waitForTimeout(250);
  await expect(page.locator(".cm-table-cell-input u")).toHaveCount(1);
  await expect(page.locator(".cm-table-cell-input u")).toHaveText(
    "相关配置权限",
  );
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString() ?? ""))
    .toBe("相关配置权限");

  if (!(await panel.isVisible().catch(() => false))) {
    await page.locator(".capsule-btn[data-action='format-underline']").hover();
  }
  await panel.locator('[data-testid="capsule-underline-restore"]').click();
  await page.waitForTimeout(250);
  await expect(page.locator(".cm-table-cell-input u")).toHaveCount(0);
  await expect(page.locator(".cm-table-cell-input")).toContainText(
    "申请开通相关配置权限",
  );
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString() ?? ""))
    .toBe("相关配置权限");
});

test("二级任务：回车续写后 Tab 缩进，再输入文字仍落在任务标记之后", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/tmp/1220-second-level.md", "", "second.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.waitForTimeout(300);
  await page.locator(".cm-content").click();
  await page.keyboard.type("- [ ] sld");
  await page.keyboard.press("Enter");
  await page.keyboard.type("sdkf");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("sdlk");
  await page.waitForTimeout(200);
  expect(await docText(page)).toBe("- [ ] sld\n- [ ] sdkf\n  - [ ] sdlk");

  // 二级行复选框在正文左侧且不与文字重叠。
  const metrics = await page.evaluate(() => {
    const line = [...document.querySelectorAll(".cm-line")][2]!;
    const box = line.querySelector('[data-testid="task-checkbox"]')!;
    const lineRect = line.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    return {
      lineLeft: lineRect.left,
      boxRight: boxRect.right,
      depth: line.getAttribute("style"),
    };
  });
  expect(metrics.depth).toContain("--list-depth: 1");
  expect(metrics.boxRight).toBeGreaterThan(metrics.lineLeft);

  // 退层后继续输入仍在任务正文内，不跑到 `- [ ] ` 之前。
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type("x");
  await page.waitForTimeout(150);
  expect(await docText(page)).toBe("- [ ] sld\n- [ ] sdkf\n- [ ] sdlkx");
});

test("新建文档（旧文档带列宽注释）：不串入旧注释，首行可直接输入与回车", async ({
  page,
}) => {
  const oldDoc =
    "<!-- table-widths: 40,35,25 -->\n\n旧正文\n\n| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n";
  await boot(page, "/tmp/1220-with-widths.md", oldDoc);
  await page.keyboard.press("Meta+n");
  await page.waitForTimeout(500);
  const initial = await docText(page);
  expect(initial).toMatch(/^---\ncreated: [\d-]+\nupdated: [\d-]+\n---\n\n$/);
  expect(initial).not.toContain("table-widths");

  // 不点击、直接键入：新文档首行就是可编辑正文首行。
  await page.keyboard.type("首行");
  await page.keyboard.press("Enter");
  await page.keyboard.type("二行");
  await page.waitForTimeout(200);
  expect(await docText(page)).toMatch(/\n\n首行\n二行$/);
  expect(
    await page
      .locator(".cm-line")
      .evaluateAll((els) => els.slice(0, 2).map((el) => el.textContent)),
  ).toEqual(["首行", "二行"]);

  // 撤销只回退用户输入，不回到旧文档 / 空内容。
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(150);
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(250);
  const undone = await docText(page);
  expect(undone).not.toContain("旧正文");
  expect(undone).not.toContain("table-widths");
  expect(undone).toMatch(/^---\ncreated: [\d-]+\nupdated: [\d-]+\n---\n\n$/);
});

test("多级任务：正文清空后再 Backspace 退层，光标留在正文首且继续输入不跑勾选框前", async ({
  page,
}) => {
  const doc = "- [ ] 父任务\n  - [ ] 子任务\n    - [ ] 孙任务";
  await boot(page, "/tmp/1220-task-delete.md", doc);
  await page.evaluate(() => {
    const v = (
      window as unknown as {
        __biaoyue_editor_ref__: { getActiveEditorView: () => any };
      }
    ).__biaoyue_editor_ref__.getActiveEditorView();
    const text = v.state.doc.toString();
    v.dispatch({ selection: { anchor: text.indexOf("子任务") + 3 } });
    v.focus();
  });
  await page.waitForTimeout(80);
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(30);
  }
  // 再删一次：退一层，不合并上一行，光标不能落到列 0（勾选框之前）。
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(100);
  const state = await page.evaluate(() => {
    const v = (
      window as unknown as {
        __biaoyue_editor_ref__: { getActiveEditorView: () => any };
      }
    ).__biaoyue_editor_ref__.getActiveEditorView();
    const head = v.state.selection.main.head;
    const line = v.state.doc.lineAt(head);
    return {
      doc: v.state.doc.toString(),
      column: head - line.from,
      lineText: line.text,
    };
  });
  expect(state.doc).toBe("- [ ] 父任务\n- [ ] \n    - [ ] 孙任务");
  expect(state.lineText).toBe("- [ ] ");
  expect(state.column).toBe(6);
  await page.keyboard.type("子");
  await page.waitForTimeout(100);
  expect(await docText(page)).toBe("- [ ] 父任务\n- [ ] 子\n    - [ ] 孙任务");
});

test("多选同级任务 Tab 全部缩进、Shift+Tab 全部退层并保留选区", async ({
  page,
}) => {
  const doc = "- [ ] 父任务\n- [ ] 二号\n- [ ] 三号";
  await boot(page, "/tmp/1220-task-multi.md", doc);
  await page.evaluate(() => {
    const v = (
      window as unknown as {
        __biaoyue_editor_ref__: { getActiveEditorView: () => any };
      }
    ).__biaoyue_editor_ref__.getActiveEditorView();
    v.dispatch({ selection: { anchor: 2, head: v.state.doc.length } });
    v.focus();
  });
  await page.waitForTimeout(80);
  await page.keyboard.press("Tab");
  await page.waitForTimeout(120);
  expect(await docText(page)).toBe(
    "  - [ ] 父任务\n  - [ ] 二号\n  - [ ] 三号",
  );
  const selAfterTab = await page.evaluate(() => {
    const v = (
      window as unknown as {
        __biaoyue_editor_ref__: { getActiveEditorView: () => any };
      }
    ).__biaoyue_editor_ref__.getActiveEditorView();
    return [v.state.selection.main.from, v.state.selection.main.to];
  });
  expect(selAfterTab[1]).toBeGreaterThan(selAfterTab[0]);
  await page.keyboard.press("Shift+Tab");
  await page.waitForTimeout(120);
  expect(await docText(page)).toBe(doc);
  const selAfterOutdent = await page.evaluate(() => {
    const v = (
      window as unknown as {
        __biaoyue_editor_ref__: { getActiveEditorView: () => any };
      }
    ).__biaoyue_editor_ref__.getActiveEditorView();
    return [v.state.selection.main.from, v.state.selection.main.to];
  });
  expect(selAfterOutdent).toEqual([2, doc.length]);
});

test("表格单元格撤销回到原光标而非文末；含列宽注释的文档连续撤销不清空内容", async ({
  page,
}) => {
  const doc =
    "前文。\n\n<!-- table-widths: 50,50 -->\n| A | B |\n| --- | --- |\n| alpha beta gamma delta | world |\n\n尾段。";
  await boot(page, "/tmp/1220-cell-undo.md", doc);
  await page
    .locator(".cm-table-cell-text")
    .filter({ hasText: "alpha beta gamma" })
    .click();
  await page.waitForTimeout(250);
  const setCellCaret = async (offset: number): Promise<void> => {
    await page.evaluate((at) => {
      const editor = document.querySelector<HTMLElement>(
        ".cm-table-cell-input",
      )!;
      editor.focus();
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      let remaining = at;
      let node = walker.nextNode();
      while (node) {
        const len = node.textContent?.length ?? 0;
        if (remaining <= len) break;
        remaining -= len;
        node = walker.nextNode();
      }
      const range = document.createRange();
      range.setStart(node!, remaining);
      range.collapse(true);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }, offset);
  };
  const cellCaret = (): Promise<number> =>
    page.evaluate(() => {
      const editor = document.querySelector<HTMLElement>(
        ".cm-table-cell-input",
      )!;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return -1;
      const range = sel.getRangeAt(0);
      const pre = range.cloneRange();
      pre.selectNodeContents(editor);
      pre.setEnd(range.startContainer, range.startOffset);
      return pre.toString().length;
    });

  await setCellCaret(5);
  await page.keyboard.type("Z");
  await page.waitForTimeout(80);
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(200);
  const afterLocalUndo = await page.evaluate(() => {
    const editor = document.querySelector<HTMLElement>(".cm-table-cell-input")!;
    return editor.textContent ?? "";
  });
  expect(afterLocalUndo).toBe("alpha beta gamma delta");
  // 本地撤销恢复到输入前的光标位置（5），不跳到单元格 / 文档末尾。
  expect(await cellCaret()).toBe(5);

  // 再输入并提交到文档，连续撤销不能把文档正文清空。
  await page.keyboard.type("Q");
  await page.waitForTimeout(120);
  await page.locator(".cm-line").filter({ hasText: "尾段。" }).click();
  await page.waitForTimeout(500);
  expect(await docText(page)).toContain("alphaQ beta gamma delta");
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press("Meta+z");
    await page.waitForTimeout(80);
  }
  const finalDoc = await docText(page);
  expect(finalDoc).toContain("前文。");
  expect(finalDoc).toContain("尾段。");
  expect(finalDoc).toContain("| alpha beta gamma delta | world |");
  expect(finalDoc).toContain("<!-- table-widths: 50,50 -->");
});

test("正文部分选中已有下划线只改选中段，不整体替换", async ({ page }) => {
  const doc = '前文 <u style="text-decoration-color:#f0000e">甲乙丙丁</u> 后文';
  await boot(page, "/tmp/1220-body-partial-underline.md", doc);
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
  await selectPhrase(page, "乙丙");
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('.capsule-btn[data-action="format-underline"]').hover();
  const panel = page.locator('[data-testid="capsule-underline-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  await panel.locator('.capsule-panel-sample[aria-label="下划线虚线"]').click();
  await page.waitForTimeout(250);

  expect(await docText(page)).toBe(
    '前文 <u style="text-decoration-color:#f0000e">甲</u>' +
      '<u style="text-decoration-style:dashed;text-decoration-color:#f0000e;--u-color:#f0000e">乙丙</u>' +
      '<u style="text-decoration-color:#f0000e">丁</u> 后文',
  );
  const rendered = await page.locator(".cm-line").first().textContent();
  expect(rendered).toBe("前文 甲乙丙丁 后文");
});

test("已有下划线局部斜体只影响选中段，不把整段下划线变斜体", async ({
  page,
}) => {
  const doc = "前文 <u>甲乙丙丁</u> 后文";
  await boot(page, "/tmp/1220-body-partial-italic.md", doc);
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
  await selectPhrase(page, "乙丙");
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });

  await capsule.locator('.capsule-btn[data-action="format-italic"]').click();
  await expect
    .poll(() => docText(page))
    .toBe("前文 <u>甲</u>*<u>乙丙</u>*<u>丁</u> 后文");
  expect(await page.locator(".cm-line").first().textContent()).toBe(
    "前文 甲乙丙丁 后文",
  );
  const editorStyles = await page
    .locator(".cm-line")
    .first()
    .evaluate((line) =>
      Array.from(line.querySelectorAll<HTMLElement>("span.cm-underline"))
        .filter((el) => el.textContent)
        .map((el) => ({
          text: el.textContent,
          fontStyle: getComputedStyle(el).fontStyle,
        })),
    );
  expect(editorStyles).toEqual([
    { text: "甲", fontStyle: "normal" },
    { text: "乙丙", fontStyle: "italic" },
    { text: "丁", fontStyle: "normal" },
  ]);

  // 预览态同样只让选中的乙丙斜体，其余下划线文字保持正体。
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
  const preview = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".preview-content")!;
    return {
      italic: Array.from(root.querySelectorAll("em")).map(
        (el) => el.textContent,
      ),
      underlines: Array.from(root.querySelectorAll("u")).map(
        (el) => el.textContent,
      ),
      text: root.textContent?.replace(/\s+/g, " ").trim(),
    };
  });
  expect(preview.italic).toEqual(["乙丙"]);
  expect(preview.underlines.join("")).toBe("甲乙丙丁");
  expect(preview.text).toContain("前文 甲乙丙丁 后文");
});

test("已有下划线局部加粗后再点斜体：只格式化选中段并保留组合", async ({
  page,
}) => {
  const doc = "前文 <u>甲乙丙丁</u> 后文";
  await boot(page, "/tmp/1220-body-bold-italic.md", doc);
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
  await selectPhrase(page, "乙丙");
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });

  await capsule.locator('.capsule-btn[data-action="format-bold"]').click();
  await expect
    .poll(() => docText(page))
    .toBe("前文 <u>甲</u>**<u>乙丙</u>**<u>丁</u> 后文");
  await page.waitForTimeout(450);
  await expect(capsule).toBeVisible({ timeout: 3000 });

  await capsule.locator('.capsule-btn[data-action="format-italic"]').click();
  await expect
    .poll(() => docText(page))
    .toBe("前文 <u>甲</u>**_<u>乙丙</u>_**<u>丁</u> 后文");
  expect(await page.locator(".cm-line").first().textContent()).toBe(
    "前文 甲乙丙丁 后文",
  );

  // 组合态再点斜体只撤销选中段的斜体，加粗仍在。
  await page.waitForTimeout(450);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('.capsule-btn[data-action="format-italic"]').click();
  await expect
    .poll(() => docText(page))
    .toBe("前文 <u>甲</u>**<u>乙丙</u>**<u>丁</u> 后文");

  // 组合态再点加粗只撤销选中段的加粗，斜体保留。
  await page.waitForTimeout(450);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('.capsule-btn[data-action="format-italic"]').click();
  await expect
    .poll(() => docText(page))
    .toBe("前文 <u>甲</u>**_<u>乙丙</u>_**<u>丁</u> 后文");
  await page.waitForTimeout(450);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('.capsule-btn[data-action="format-bold"]').click();
  await expect
    .poll(() => docText(page))
    .toBe("前文 <u>甲</u>_<u>乙丙</u>_<u>丁</u> 后文");
});

test("下划线文字上重叠局部斜体/加粗/加颜色：编辑与预览无裸标记", async ({
  page,
}) => {
  const style =
    "text-decoration-style:sketch-pencil;text-decoration-color:#20b2aa;--u-color:#20b2aa";
  const doc = `前文 <u style="${style}">开发舒服点爱康司法考试讲课费上课福</u> 后文`;
  await boot(page, "/tmp/1220-overlap-marks.md", doc);
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
  const capsule = page.locator('[data-testid="selection-capsule"]');

  await selectVisibleText(page, "点爱康司法考试讲");
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('.capsule-btn[data-action="format-italic"]').click();
  await page.waitForTimeout(350);

  await selectVisibleText(page, "司法考试讲课");
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('.capsule-btn[data-action="format-bold"]').click();
  await page.waitForTimeout(350);

  await selectVisibleText(page, "康司法考试讲课费上");
  await expect(capsule).toBeVisible({ timeout: 3000 });
  const colorBtn = capsule.locator('.capsule-btn[data-action="capsule-font"]');
  await colorBtn.hover();
  const colorPanel = page.locator('[data-testid="capsule-color-panel"]');
  await expect(colorPanel).toBeVisible({ timeout: 3000 });
  await colorPanel
    .locator('.cm-color-swatch[data-class-name="mdb-color-cyan"]')
    .click();
  await page.waitForTimeout(350);

  const source = await docText(page);
  expect(source).not.toMatch(/\*{3,}/);
  expect(source).not.toMatch(
    /<\/?(?:strong|em|del)>[^<]*<\/?(?:strong|em|del)>[^<]*<\/(?:strong|em|del)>/,
  );
  // 平衡检查：u / span / strong / em / del 标签成对。
  const balance = await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const text = view.state.doc.toString();
    const stack: string[] = [];
    const re = /<\/?(u|span|strong|em|del)\b[^>]*>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].startsWith("</")) {
        if (stack.pop() !== m[1]) return false;
      } else {
        stack.push(m[1]);
      }
    }
    return stack.length === 0;
  });
  expect(balance).toBe(true);
  // 编辑态：标签被装饰隐藏，正文仍是纯文本且无裸标记。
  expect(await page.locator(".cm-line").first().textContent()).toContain(
    "前文 开发舒服点爱康司法考试讲课费上课福 后文",
  );

  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
  const preview = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".preview-content")!;
    const text = root.textContent ?? "";
    return {
      text,
      bold: root.querySelectorAll("strong").length,
      italic: root.querySelectorAll("em").length,
      color: root.querySelectorAll(".mdb-color-cyan").length,
      underline: root.querySelectorAll("u").length,
    };
  });
  expect(preview.text).toContain(
    "前文 开发舒服点爱康司法考试讲课费上课福 后文",
  );
  expect(preview.text).not.toMatch(/[*_]/);
  expect(preview.bold).toBeGreaterThan(0);
  expect(preview.italic).toBeGreaterThan(0);
  expect(preview.color).toBeGreaterThan(0);
  expect(preview.underline).toBeGreaterThan(0);
});

test("拖动滚动条不会从旧位置拖选：滚走后松开再单击仍落在点击行，不先回跳", async ({
  page,
}) => {
  const longDoc = Array.from(
    { length: 80 },
    (_, i) =>
      `## 第 ${i} 节\n\n这是第 ${i} 段用于验证滚动条拖动后的单击不会往上跳或选中一段内容。`,
  ).join("\n\n");
  await boot(page, "/tmp/1220-scrollbar-click.md", longDoc);
  // 窄正文格：.cm-content 铺到格右缘，覆盖 overlay 滚动条命中带，
  // 模拟真机拖动滚动条时 mousedown / 带键 mousemove 漏到正文的事件形态。
  await page.setViewportSize({ width: 700, height: 800 });
  await page.waitForTimeout(200);
  const geometry = await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;
    const r = scroller.getBoundingClientRect();
    const edge = document.elementFromPoint(
      r.right - 3,
      r.top + 40,
    ) as HTMLElement | null;
    return {
      x: r.right - 3,
      y: r.top + 40,
      targetInLine: !!edge?.closest(".cm-line"),
    };
  });
  expect(geometry.targetInLine).toBe(false);
  await page.mouse.move(geometry.x, geometry.y);
  await page.mouse.down();
  await page.waitForTimeout(40);
  // 原生滚动条开始拖动：只改 scrollTop，不改 DOM 选区的锚点位置。
  await page.evaluate(() => {
    document.querySelector<HTMLElement>(".cm-scroller")!.scrollTop = 1500;
  });
  await page.waitForTimeout(80);
  const clickPoint = await page.evaluate(() => {
    const line = Array.from(
      document.querySelectorAll<HTMLElement>(".cm-line"),
    ).find((el) => {
      const r = el.getBoundingClientRect();
      return r.top > 180 && r.top < 560 && r.width > 300;
    })!;
    const r = line.getBoundingClientRect();
    return { x: r.x + 80, y: r.y + r.height / 2 };
  });
  // 拖动过程中指针移到正文行上（按钮仍按下）。
  await page.mouse.move(clickPoint.x, clickPoint.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  const mid = await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;
    return {
      empty: view.state.selection.main.empty,
      scrollTop: scroller.scrollTop,
    };
  });
  // 拖动中不得从拖动前锚点拖出一段选区。
  expect(mid.empty).toBe(true);
  expect(Math.abs(mid.scrollTop - 1500)).toBeLessThanOrEqual(16);

  // 松开后的单击：落点折叠为光标，不再因旧锚点跳回顶部或闪回。
  await page.mouse.click(clickPoint.x, clickPoint.y);
  await page.waitForTimeout(120);
  const after = await page.evaluate(({ x, y }) => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;
    const sel = view.state.selection.main;
    return {
      empty: sel.empty,
      anchor: sel.anchor,
      pos: view.posAtCoords({ x, y }),
      scrollTop: scroller.scrollTop,
    };
  }, clickPoint);
  expect(after.empty).toBe(true);
  expect(after.pos).not.toBeNull();
  expect(after.anchor).toBe(after.pos);
  expect(Math.abs(after.scrollTop - 1500)).toBeLessThanOrEqual(16);
});
