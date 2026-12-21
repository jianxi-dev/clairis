import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const CONF_PATH = path.resolve(process.cwd(), "src-tauri/tauri.conf.json");
const TALL_PNG = `data:image/png;base64,${readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tall.png"),
).toString("base64")}`;
const TINY_MP4 = `data:video/mp4;base64,${readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64")}`;

interface Conf {
  app: {
    security: {
      csp: Record<string, string> | null;
      devCsp?: Record<string, string>;
      dangerousDisableAssetCspModification?: boolean;
      assetProtocol: { enable: boolean; scope: string[] };
    };
  };
}

interface BW extends Window {
  __biaoyue_openFile__: (p: string, c: string, t: string) => boolean;
  __biaoyue_store__: { getState: () => { setEditorMode: (m: string) => void } };
}

test("配置守卫：CSP 非 null、script-src 无 unsafe-eval、asset scope 不再是全盘通配", () => {
  const conf = JSON.parse(readFileSync(CONF_PATH, "utf8")) as Conf;
  const sec = conf.app.security;
  expect(sec.csp).not.toBeNull();
  const csp = sec.csp!;
  expect(csp["default-src"]).toContain("'self'");
  expect(csp["script-src"]).toContain("'self'");
  expect(csp["script-src"]).toContain("'wasm-unsafe-eval'");
  expect(csp["script-src"]).not.toContain("'unsafe-eval'");
  expect(csp["script-src-attr"]).toBe("'none'");
  expect(csp["style-src"]).toContain("'unsafe-inline'");
  expect(csp["img-src"]).toContain("asset:");
  expect(csp["img-src"]).toContain("http://asset.localhost");
  expect(csp["media-src"]).toContain("asset:");
  expect(csp["media-src"]).toContain("media:");
  expect(csp["frame-src"]).toContain("asset:");
  expect(csp["connect-src"]).toContain("ipc:");
  expect(csp["connect-src"]).toContain("http://ipc.localhost");
  expect(csp["connect-src"]).toContain("asset:");
  expect(csp["connect-src"]).toContain("http://asset.localhost");
  expect(sec.devCsp?.["connect-src"]).toContain("ws://localhost:1420");
  expect(sec.devCsp?.["connect-src"]).toContain("asset:");
  expect(sec.devCsp?.["connect-src"]).toContain("http://asset.localhost");
  expect(sec.dangerousDisableAssetCspModification).toBe(true);
  expect(sec.assetProtocol.enable).toBe(true);
  expect(sec.assetProtocol.scope.length).toBeGreaterThan(0);
  expect(sec.assetProtocol.scope).not.toContain("**");
  expect(sec.assetProtocol.scope).toContain("$HOME/**");
});

async function boot(page: Page, mode: "preview" | "edit"): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(
    ({ png, mp4 }) => {
      const w = window as unknown as Record<string, any>;
      w.__TAURI_INTERNALS__.convertFileSrc = () => png;
      const proto = HTMLMediaElement.prototype as unknown as Record<
        string,
        unknown
      >;
      const desc = Object.getOwnPropertyDescriptor(proto, "src");
      if (desc?.get && desc.set) {
        Object.defineProperty(proto, "src", {
          configurable: true,
          get: desc.get,
          set(this: HTMLMediaElement, value: string) {
            const next =
              typeof value === "string" &&
              (value.startsWith("media://") || value.startsWith("asset:"))
                ? mp4
                : value;
            desc.set?.call(this, next);
          },
        });
      }
      const setAttr = proto.setAttribute as (
        this: Element,
        name: string,
        value: string,
      ) => void;
      proto.setAttribute = function (name: string, value: string) {
        if (
          name === "src" &&
          typeof value === "string" &&
          (value.startsWith("media://") || value.startsWith("asset:"))
        ) {
          value = mp4;
        }
        return setAttr.call(this, name, value);
      } as typeof proto.setAttribute;
    },
    { png: TALL_PNG, mp4: TINY_MP4 },
  );
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((m) => {
    const w = window as unknown as BW;
    w.__biaoyue_openFile__(
      "/tmp/csp-asset-2524/media.md",
      "![图片](assets/tall.png)\n\n![视频](assets/tiny.mp4)\n",
      "media.md",
    );
    w.__biaoyue_store__.getState().setEditorMode(m);
  }, mode);
}

async function expectDecodedMedia(
  page: Page,
  imgSelector: string,
  container: string,
): Promise<void> {
  await page.locator(container).waitFor({ timeout: 10000 });
  const img = page.locator(imgSelector).first();
  await expect
    .poll(
      async () =>
        img.evaluate((el) => {
          const image = el as HTMLImageElement;
          return image.complete ? image.naturalWidth : 0;
        }),
      { timeout: 8000 },
    )
    .toBe(400);

  await page
    .locator("video")
    .first()
    .waitFor({ state: "attached", timeout: 10000 });
  await expect
    .poll(
      async () =>
        page.locator("video").evaluateAll((els) =>
          els.some((el) => {
            const v = el as HTMLVideoElement;
            return v.readyState >= 2 && v.videoWidth > 0;
          }),
        ),
      { timeout: 8000 },
    )
    .toBe(true);
}

test("预览态媒体文档：图片与视频都完成解码显示", async ({ page }) => {
  await boot(page, "preview");
  await expectDecodedMedia(page, 'img[alt="图片"]', ".preview-content");
});

test("编辑态媒体文档：图片与视频都完成解码显示", async ({ page }) => {
  await boot(page, "edit");
  await expectDecodedMedia(page, 'img[alt="图片"]', ".cm-content");
});
