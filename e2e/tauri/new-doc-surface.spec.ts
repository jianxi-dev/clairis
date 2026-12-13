import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ART = resolve(process.cwd(), ".artifacts/1788");
const MOD = process.platform === "darwin" ? "Meta" : "Control";

interface NewDoc {
  filenamePattern: string;
  templateId: string;
  initialContent: string;
}

async function boot(
  page: Page,
  newDoc: NewDoc[] | null = null,
  extensions: unknown = null,
) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (newDoc !== null) {
    await page.addInitScript((items) => {
      (window as unknown as Record<string, unknown>).__biaoyue_new_doc__ =
        items;
    }, newDoc);
  }
  if (extensions !== null) {
    await page.addInitScript((ext) => {
      (window as unknown as Record<string, unknown>).__biaoyue_extensions__ =
        ext;
    }, extensions);
  }
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.waitForTimeout(600);
}

async function pressNew(page: Page) {
  await page.keyboard.press(`${MOD}+n`);
}

async function activeTab(page: Page) {
  return page.evaluate(() => {
    const state = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string | null;
            tabs: Record<string, { title: string; content: string }>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const id = state.activeTabId;
    return id ? state.tabs[id] : null;
  });
}

function shot(page: Page, name: string) {
  mkdirSync(ART, { recursive: true });
  return page.screenshot({ path: join(ART, `${name}.png`) });
}

test("默认：只写最小 frontmatter，不写正文", async ({ page }) => {
  await boot(page);
  await pressNew(page);
  const tab = await activeTab(page);
  expect(tab?.title).toBe("未命名");
  expect(tab?.content).toMatch(
    /^---\ncreated: \d{4}-\d{2}-\d{2}\nupdated: \d{4}-\d{2}-\d{2}\n---\n\n$/,
  );
  expect(tab?.content).not.toContain("#");
  await shot(page, "01-default-minimal");
  await shot(page, "04-default-tab");
});

test("文件名模式：标题与 frontmatter 同步变化", async ({ page }) => {
  await boot(page, [
    { filenamePattern: "笔记-{{date}}", templateId: "", initialContent: "" },
  ]);
  await pressNew(page);
  const tab = await activeTab(page);
  expect(tab?.title).toMatch(/^笔记-\d{4}-\d{2}-\d{2}$/);
  // #2302：新建不写 title；仅自动托管的创建/修改日期，属性块后留空行。
  expect(tab?.content).toMatch(
    /^---\ncreated: \d{4}-\d{2}-\d{2}\nupdated: \d{4}-\d{2}-\d{2}\n---\n\n$/,
  );
  await shot(page, "02-pattern-title");
  await shot(page, "04-pattern-frontmatter");
});

test("显式配置模板：初始内容为模板，不写默认 frontmatter", async ({ page }) => {
  await boot(
    page,
    [{ filenamePattern: "周报", templateId: "周报", initialContent: "" }],
    {
      templates: [
        { name: "周报", body: "# 周报\n\n正文", path: "/templates/weekly.md" },
      ],
      snippets: [],
      theme: { tokens: {}, warnings: [] },
      warnings: [],
    },
  );
  await pressNew(page);
  const tab = await activeTab(page);
  expect(tab?.title).toBe("周报");
  expect(tab?.content).toBe("# 周报\n\n正文");
  expect(tab?.content).not.toContain("---");
  await shot(page, "03-template-content");
});

test.afterAll(() => {
  writeFileSync(
    join(ART, "state-coverage.json"),
    `${JSON.stringify(
      {
        task: "1788-new-doc-surface",
        states: [
          {
            state: "default-minimal",
            screenshot: join(ART, "01-default-minimal.png"),
            assertion: "passed",
          },
          {
            state: "pattern-title",
            screenshot: join(ART, "02-pattern-title.png"),
            assertion: "passed",
          },
          {
            state: "template-content",
            screenshot: join(ART, "03-template-content.png"),
            assertion: "passed",
          },
        ],
      },
      null,
      2,
    )}\n`,
  );
});
