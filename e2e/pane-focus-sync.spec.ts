import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";

/**
 * #1836 活动格状态不同步（B4 + D8）真实浏览器用例。
 *
 * 根因：CM 的 focus 只写模块级 `setActivePanel`（editorRef），不更新 store 的
 * `focusedPaneId`；而 ⌘F（App.tsx）与 ⌘⇧↵ → toggleFullscreenPane（stores）都读
 * `focusedPaneId`。点击正文聚焦右格后，两个派生操作仍落在旧格。
 *
 * 走 e2e/mocks/tauri-mock.js：`__biaoyue_openFile__` 注入文档，
 * `__biaoyue_store__` 读状态。用两个 markdown 格（票面允许的回退：PDF 格难 mock），
 * 断言搜索浮窗的所属格与全屏属性落在此前点击聚焦的格。
 *
 * B4 的键路径说明：注册表面 `workspace-fullscreen` 存 `⌘⇧↵`，而 `chordFromEvent`
 * 对 Enter 产出 `⌘⇧Enter`（`namedKey` 无 `Enter→↵` 归一）——该 chord 基线不可达
 * （#1791，既有 pane-tree.spec.ts 的 ⌘⇧↵ 用例同样基线失败，不在本票范围）。
 * 故经键位面把 `workspace-fullscreen` 重映射到 `⌘⇧Enter`（与 video-media-keys-surface
 * 等既有 e2e 同法），让**真实键位派发路径**（keydown → matchAppBinding →
 * toggle-fullscreen-pane → store.toggleFullscreenPane）可达，而非直接调 store 动作。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

// 与 pane-tree.spec.ts 一致：用 Control 作 meta（真机 ⌘⇧↵ 会被浏览器 chrome 抢走，
// App 的 meta 判定是 `metaKey || ctrlKey`）。
const SPLIT_RIGHT = "Control+Alt+ArrowRight";
const FULLSCREEN = "Control+Shift+Enter";
const SEARCH = "Control+f";

// 键位面重映射：仅把全屏当前格的 chord 迁到浏览器可达的 `⌘⇧Enter`，
// 其余 62 项保持默认源（见文件头说明）。
const DEFAULT_KEYBINDINGS = JSON.parse(
  readFileSync("src-tauri/src/resources/keybindings.default.json", "utf8"),
).items as { id: string; keys: { global: string } }[];

const REMAPPED_KEYBINDINGS = DEFAULT_KEYBINDINGS.map((item) =>
  item.id === "workspace-fullscreen"
    ? { ...item, keys: { global: "⌘⇧Enter" } }
    : item,
);

const DOC_LEFT = "# 左格\n\n左格正文，含独有命中词 alpha。\n";
const DOC_RIGHT = "# 右格\n\n右格正文，含独有命中词 beta。\n";

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  // 经键位面把全屏当前格重映射到浏览器可达的 ⌘⇧Enter（见文件头说明）。
  await page.addInitScript((items) => {
    (window as unknown as Record<string, unknown>).__biaoyue_keybindings__ =
      items;
  }, REMAPPED_KEYBINDINGS);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  path: string,
  content: string,
): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "doc");
    },
    { path, content },
  );
}

async function storeState(page: Page): Promise<{
  focusedPaneId: string;
  fullscreenPaneId: string | null;
  paneIds: string[];
}> {
  return page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            focusedPaneId: string;
            fullscreenPaneId: string | null;
            paneRoot: { type: string; id: string; children?: unknown[] };
          };
        };
      }
    ).__biaoyue_store__;
    const s = store.getState();
    const ids: string[] = [];
    const walk = (node: {
      type: string;
      id: string;
      children?: { type: string; id: string; children?: unknown[] }[];
    }) => {
      if (node.type === "leaf") ids.push(node.id);
      else (node.children ?? []).forEach((child) => walk(child));
    };
    walk(s.paneRoot);
    return {
      focusedPaneId: s.focusedPaneId,
      fullscreenPaneId: s.fullscreenPaneId,
      paneIds: ids,
    };
  });
}

async function setPaneEditorMode(
  page: Page,
  paneId: string,
  mode: "preview" | "edit" | "source",
): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              setPaneEditorMode: (id: string, m: string) => void;
            };
          };
        }
      ).__biaoyue_store__
        .getState()
        .setPaneEditorMode(args.id, args.mode);
    },
    { id: paneId, mode },
  );
}

test("点击右格正文后 ⌘F 浮窗开在右格、⌘⇧↵ 全屏右格（#1836）", async ({
  page,
}) => {
  await boot(page);
  mkdirSync(".artifacts/1836", { recursive: true });

  // 左格打开文档 → 右分 → 右格打开文档。
  await openDoc(page, "/tmp/fs/left.md", DOC_LEFT);
  await page.keyboard.press(SPLIT_RIGHT);
  await expect
    .poll(async () => (await storeState(page)).paneIds.length)
    .toBe(2);
  await openDoc(page, "/tmp/fs/right.md", DOC_RIGHT);

  const { paneIds } = await storeState(page);
  const [left, right] = paneIds;
  expect(right).not.toBe("main");

  // 两格都切到编辑态，CM 正文可点可聚焦。
  await setPaneEditorMode(page, left, "edit");
  await setPaneEditorMode(page, right, "edit");
  await page.screenshot({ path: ".artifacts/1836/01-two-panes-edit.png" });

  // 制造「focusedPaneId 停在左格」的前置：点击左格正文（onMouseDownCapture
  // 走 focusPane → focusedPaneId=左格；CM focus 也落左格）。
  await page.locator(`[data-pane-id="${left}"] .cm-content`).click();
  await expect
    .poll(async () => (await storeState(page)).focusedPaneId)
    .toBe(left);

  // 关键动作：把焦点程序化地送到右格 CM，**不经过右格的 onMouseDownCapture**
  // （否则 focusPane 会顺手改对，掩盖缺陷）。这正是 App.tsx:718 ⌘Z 分支与
  // SearchReplacePanel.tsx:335 命中定位所用的 `view.focus()` 路径：CM 获得焦点
  // 但 focusedPaneId 未被鼠标路径更新。修复前 CM focus 只写模块级 lastActivePanel，
  // focusedPaneId 仍停在左格，⌘F/⌘⇧↵ 落在左格。
  await page.evaluate((paneId) => {
    const el = document.querySelector(
      `[data-pane-id="${paneId}"] .cm-content`,
    ) as HTMLElement | null;
    el?.focus();
  }, right);
  await expect
    .poll(async () => (await storeState(page)).focusedPaneId)
    .toBe(right);
  await page.screenshot({ path: ".artifacts/1836/02-right-focused.png" });

  // D8：⌘F 搜索浮窗必须在右格可见（此前错开在左格）。两格各自挂一份浮窗，
  // 只有 openPaneId 命中的那份 display:flex，其余 display:none——断言可见性而非存在。
  await page.keyboard.press(SEARCH);
  const rightFloat = page.locator(
    `[data-pane-id="${right}"] [data-testid="search-float"]`,
  );
  const leftFloat = page.locator(
    `[data-pane-id="${left}"] [data-testid="search-float"]`,
  );
  await expect(rightFloat).toBeVisible();
  await expect(leftFloat).toBeHidden();
  await page.screenshot({ path: ".artifacts/1836/03-search-float-right.png" });

  // 关闭浮窗，避免其输入框抢焦点影响后续全屏断言。
  await page.keyboard.press("Escape");
  await expect(rightFloat).toBeHidden();

  // B4：⌘⇧↵（重映射为 ⌘⇧Enter）必须全屏右格（此前错全屏左格）。
  // 走真实键位派发路径：keydown → matchAppBinding → toggle-fullscreen-pane
  // → store.toggleFullscreenPane（读 focusedPaneId）。修复前 focusedPaneId
  // 停在左格，故全屏落左格。
  await page.keyboard.press(FULLSCREEN);
  await expect
    .poll(async () => (await storeState(page)).fullscreenPaneId)
    .toBe(right);
  await expect(page.locator(`[data-pane-id="${right}"]`)).toHaveAttribute(
    "data-fullscreen",
    "true",
  );
  await expect(page.locator(`[data-pane-id="${left}"]`)).toHaveAttribute(
    "data-fullscreen",
    "false",
  );
  await page.screenshot({ path: ".artifacts/1836/04-fullscreen-right.png" });

  // Esc 还原。
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await storeState(page)).fullscreenPaneId)
    .toBeNull();
  await page.screenshot({ path: ".artifacts/1836/05-restored.png" });
});
