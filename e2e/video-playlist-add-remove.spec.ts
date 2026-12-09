import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const DIR = "/tmp/movies";
const EPS = ["ep1.mp4", "ep2.mp4", "ep3.mp4"];

const EVIDENCE_DIR = process.env.EVIDENCE_DIR;
async function shot(page: Page, name: string): Promise<void> {
  if (!EVIDENCE_DIR) return;
  await page.screenshot({ path: `${EVIDENCE_DIR}/${name}.png` });
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

/** 与 video-core 同建模：mock 的 media:// 无法解码，把 play/pause 建成浏览器契约。 */
async function installMediaStub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    HTMLMediaElement.prototype.play = function play() {
      (this as unknown as Record<string, unknown>).__playing = true;
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function pause() {
      (this as unknown as Record<string, unknown>).__playing = false;
      this.dispatchEvent(new Event("pause"));
    };
    // ArtPlayer 的 url setter 直接写 video.src（不经 load()），浏览器仍会按
    // media:// 去解码并派发 error，switchUrl 随之 reject、playIndex 落入
    // 「跳下一项」兜底 —— 随机选中的项永远留不住。这里把 src 赋值建成契约：
    // 派发 canplay 让 switchUrl 完成，且不触发原生 error。
    const srcDesc = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "src",
    );
    Object.defineProperty(HTMLMediaElement.prototype, "src", {
      configurable: true,
      set(this: HTMLMediaElement, value: string) {
        srcDesc?.set?.call(this, value);
        // 异步派发：ArtPlayer 在 art.url= 返回后才注册 canplay/error 监听，
        // 同步派发会被错过，浏览器的原生 error 仍会到达并 reject switchUrl。
        window.setTimeout(() => {
          this.dispatchEvent(new Event("loadedmetadata"));
          this.dispatchEvent(new Event("canplay"));
        }, 0);
      },
      get(this: HTMLMediaElement) {
        return srcDesc?.get?.call(this) ?? "";
      },
    });
    HTMLMediaElement.prototype.load = function load() {
      window.setTimeout(() => {
        this.dispatchEvent(new Event("loadedmetadata"));
        this.dispatchEvent(new Event("canplay"));
      }, 0);
    };
    Object.defineProperty(HTMLMediaElement.prototype, "paused", {
      configurable: true,
      get(this: HTMLMediaElement) {
        return !(this as unknown as Record<string, unknown>).__playing;
      },
    });
    w.__playCalls = 0;
  });
}

async function setMedia(page: Page): Promise<void> {
  await page.evaluate(
    (args) => {
      (window as unknown as Record<string, unknown>).__biaoyue_media__ =
        args.names.map((name: string) => ({
          path: `${args.dir}/${name}`,
          name,
          kind: "video",
          target: "",
        }));
    },
    { dir: DIR, names: EPS },
  );
}

async function openFirst(page: Page): Promise<void> {
  await page.evaluate(
    (args) => {
      (window as unknown as Record<string, unknown>).__biaoyue_openFile__(
        `${args.dir}/${args.first}`,
        "",
        args.first,
      );
    },
    { dir: DIR, first: EPS[0] },
  );
  await page.locator(".art-video-player video").first().waitFor({
    state: "attached",
    timeout: 10000,
  });
}

async function openPlaylist(page: Page): Promise<void> {
  await page
    .locator(".art-control[data-name='playlist']")
    .dispatchEvent("click");
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(3, {
    timeout: 10000,
  });
}

function persistedPlaylist(page: Page, dir: string): Promise<unknown[]> {
  return page.evaluate((d) => {
    const raw = localStorage.getItem("__mock_config");
    if (!raw) return [];
    const cfg = JSON.parse(raw) as {
      mediaPlaylists?: Record<string, unknown[]>;
    };
    return cfg.mediaPlaylists?.[d] ?? [];
  }, dir);
}

function savedMediaPath(page: Page): Promise<string> {
  return page.evaluate(() => {
    const raw = localStorage.getItem("biaoyue.media.lastIndex");
    if (!raw) return "";
    try {
      return (JSON.parse(raw) as { path?: string }).path ?? "";
    } catch {
      return "";
    }
  });
}

async function fireEnded(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.querySelector("video")?.dispatchEvent(new Event("ended"));
  });
}

async function loopMode(page: Page): Promise<string> {
  return (
    page
      .locator(".art-control[data-name='loop']")
      .getAttribute("data-loop-mode") ?? ""
  );
}

/** 列表项行（含名称与图标的整行容器）。 */
function row(page: Page, i: number) {
  return page.locator('[data-testid="playlist-item-row"]').nth(i);
}

test("[#1908] 单击仅选中高亮、双击立即播放（A-2.1/A-2.2）", async ({
  page,
}) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);
  await openPlaylist(page);

  // 初始：无选中行；当前项 ep1 有「●」指示。
  await expect(
    page.locator('[data-testid="playlist-item-row"][data-selected="true"]'),
  ).toHaveCount(0);

  // 单击第 2 行（ep2，非当前项）：仅置选中高亮，不触发播放。
  const before = await savedMediaPath(page);
  await row(page, 1).click();
  await expect(row(page, 1)).toHaveAttribute("data-selected", "true");
  await expect(row(page, 0)).toHaveAttribute("data-selected", "false");
  // 计算样式：选中行背景非透明，未选中且非当前项的行透明。
  const selBg = await row(page, 1).evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  const unselBg = await row(page, 2).evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  expect(selBg).not.toBe("rgba(0, 0, 0, 0)");
  expect(unselBg).toBe("rgba(0, 0, 0, 0)");
  // paused 不变：单击不切集、不播放。
  await page.waitForTimeout(350);
  expect(await savedMediaPath(page)).toBe(before);
  const pausedAfterClick = await page.evaluate(
    () => document.querySelector("video")?.paused,
  );
  expect(pausedAfterClick).toBe(true);
  await shot(page, "01-single-click-select");

  // 双击第 3 行（ep3）：立即播放并成为当前项。
  await row(page, 2).dblclick();
  await expect
    .poll(() => savedMediaPath(page), { timeout: 10000 })
    .toBe(`${DIR}/${EPS[2]}`);
  // 双击后浮层关闭；重开断言选中态跟随当前项。
  await page
    .locator(".art-control[data-name='playlist']")
    .dispatchEvent("click");
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(3);
  await expect(row(page, 2)).toHaveAttribute("data-selected", "true");
  await shot(page, "02-dblclick-play");
});

test("[#1908] − 移除选中项；无选中回退当前项；非当前项移除不中断（A-2.3）", async ({
  page,
}) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);
  await openPlaylist(page);

  // 单击选中第 2 行（非当前项 ep1）。
  await row(page, 1).click();
  await expect(row(page, 1)).toHaveAttribute("data-selected", "true");

  // − 移除选中项：ep2 出列，当前播放 ep1 不中断。
  const playing = await savedMediaPath(page);
  await page.getByTestId("playlist-remove").click();
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(2);
  await expect
    .poll(() => persistedPlaylist(page, DIR), { timeout: 10000 })
    .toHaveLength(2);
  const names = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="playlist-item-name"]',
      ),
    ).map((el) => el.textContent ?? ""),
  );
  expect(names).not.toContain("ep2.mp4");
  // 当前播放不中断：lastIndex 仍是 ep1。
  expect(await savedMediaPath(page)).toBe(playing);
  // 选中态随移除清除：无残留高亮。
  await expect(
    page.locator('[data-testid="playlist-item-row"][data-selected="true"]'),
  ).toHaveCount(0);
  await shot(page, "03-remove-selected");

  // 无选中时 − 回退移除当前项（ep1）。浮层在点击行后可能因 hover 离开关闭，重开。
  await page
    .locator(".art-control[data-name='playlist']")
    .dispatchEvent("click");
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(2);
  await page.getByTestId("playlist-remove").click();
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(1);
  await expect
    .poll(() => persistedPlaylist(page, DIR), { timeout: 10000 })
    .toHaveLength(1);
  const rest = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="playlist-item-name"]',
      ),
    ).map((el) => el.textContent ?? ""),
  );
  expect(rest).not.toContain("ep1.mp4");
  // 连续移除到空列表：单击选中最后一项再 −，展示空态文案。
  await page
    .locator(".art-control[data-name='playlist']")
    .dispatchEvent("click");
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(1);
  await row(page, 0).click();
  await expect(row(page, 0)).toHaveAttribute("data-selected", "true");
  await page.getByTestId("playlist-remove").click();
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(0);
  await expect(page.getByText("无同目录媒体文件")).toBeVisible();
});

test("[#1908] 头部 +/− 裸符号：无边框、无背景填充，保留热区与 aria-label（A-3.1/A-3.2）", async ({
  page,
}) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);
  await openPlaylist(page);

  const add = page.getByTestId("playlist-add");
  const remove = page.getByTestId("playlist-remove");
  await expect(add).toBeVisible();
  await expect(remove).toBeVisible();
  await expect(add).toHaveText("+");
  await expect(remove).toHaveText("−");
  // 裸符号：border-width 严格 0，background 透明。
  for (const btn of [add, remove]) {
    const cs = await btn.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        borderWidth: s.borderTopWidth,
        bg: s.backgroundColor,
        w: el.clientWidth,
        h: el.clientHeight,
      };
    });
    expect(cs.borderWidth).toBe("0px");
    expect(cs.bg).toBe("rgba(0, 0, 0, 0)");
    // 点击热区保留：非零尺寸。
    expect(cs.w).toBeGreaterThan(0);
    expect(cs.h).toBeGreaterThan(0);
  }
  // 无障碍标签保留。
  await expect(add).toHaveAttribute("aria-label", "添加文件");
  await expect(remove).toHaveAttribute("aria-label", "移除选中项");
  await shot(page, "04-bare-buttons");
});

test("+/− 增删、派生 state 持久化、随机一轮不重复、回顺序无残留", async ({
  page,
}) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);
  await openPlaylist(page);

  // 头部两个真实按钮存在
  const add = page.getByTestId("playlist-add");
  const remove = page.getByTestId("playlist-remove");
  await expect(add).toBeVisible();
  await expect(remove).toBeVisible();
  await expect(add).toHaveText("+");
  await expect(remove).toHaveText("−");
  await shot(page, "01-playlist-buttons");

  // − 移除当前选中项（列表首项即当前播放项；无选中时回退当前项）
  await remove.click();
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(2);
  await expect
    .poll(() => persistedPlaylist(page, DIR), { timeout: 10000 })
    .toHaveLength(2);
  await shot(page, "02-playlist-removed");

  // + 弹窗选文件加回末尾（重新打开浮层：hover 离开后浮层自动关闭）
  await page
    .locator(".art-control[data-name='playlist']")
    .dispatchEvent("click");
  await page.evaluate((p) => {
    (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ = [p];
  }, `${DIR}/${EPS[0]}`);
  await page.getByTestId("playlist-add").click();
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(3);
  await expect
    .poll(() => persistedPlaylist(page, DIR), { timeout: 10000 })
    .toHaveLength(3);
  await shot(page, "03-playlist-added");

  // 循环连点 3 次到随机态（none → single → playlist → shuffle）
  // 先收起播放列表浮层，避免它盖住控制条。
  await page.keyboard.press("Escape");
  await page.mouse.move(600, 200);
  await page.waitForTimeout(400);
  const loopBtn = page.locator(".art-control[data-name='loop']");
  await expect(loopBtn).toHaveAttribute("data-loop-mode", "none");
  await loopBtn.click();
  await expect(loopBtn).toHaveAttribute("data-loop-mode", "single");
  await loopBtn.click();
  await expect(loopBtn).toHaveAttribute("data-loop-mode", "playlist");
  await loopBtn.click();
  await expect(loopBtn).toHaveAttribute("data-loop-mode", "shuffle");
  await shot(page, "04-shuffle-on");

  // 随机一轮不重复：起始当前项 C 已计入本轮；一轮内只有 len-1 次不重复转移，
  // 第 3 次 ended 必然开启新一轮（允许重复）。切集是异步 switchUrl，等「当前项
  // 指示点」移动后再读，避免读到上一首。
  // 当前项 = 正在播放的媒体。随机态下「−」可能已把当前项移出列表（#1858 的
  // currentIndex=-1），此时列表内无「●」行；video.src 在 switchUrl 过程中会多次
  // 改写、读数有竞态，故以 biaoyue.media.lastIndex 为准（playIndex 每次切集只写一次）。
  const currentName = () =>
    page.evaluate(() => {
      const raw = localStorage.getItem("biaoyue.media.lastIndex");
      if (!raw) return "";
      try {
        return (
          (JSON.parse(raw) as { path?: string }).path?.split("/").pop() ?? ""
        );
      } catch {
        return "";
      }
    });
  await page
    .locator(".art-control[data-name='playlist']")
    .dispatchEvent("click");
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(3);
  await page.waitForTimeout(300);
  const round = async (): Promise<string> => {
    const before = await currentName();
    await fireEnded(page);
    // 切集是异步 switchUrl：等 lastIndex 与 video.src 都稳定，且 lastIndex 已落盘。
    // 只比「与 before 不同」不够——首轮 before 为空串，playIndex 尚未落盘就会误过。
    await expect
      .poll(
        async () => {
          const a = await currentName();
          await page.waitForTimeout(150);
          const b = await currentName();
          return a !== b || !a ? "" : a;
        },
        { timeout: 10000 },
      )
      .not.toBe("");
    const out = await currentName();
    return out;
  };
  // 一轮：C 已播，两次 ended 得到 r1、r2，三者互不重复且都在列表内。
  // 起始项 C：切集尚未发生，video.src 稳定，直接读它。
  const start = await page.evaluate(
    () =>
      document.querySelector("video")?.getAttribute("src")?.split("/").pop() ??
      "",
  );
  const r1 = await round();
  const r2 = await round();
  const firstRound = [`${DIR}/${start}`, `${DIR}/${r1}`, `${DIR}/${r2}`];
  expect(new Set(firstRound).size).toBe(3);
  expect(firstRound.every((p) => EPS.some((n) => p === `${DIR}/${n}`))).toBe(
    true,
  );
  // 新一轮：结果仍在列表内，且实现排除当前项，故不等于 r2（不要求异于 r1/C）。
  const r3 = await round();
  expect(EPS.some((n) => `${DIR}/${n}` === `${DIR}/${r3}`)).toBe(true);
  expect(r3).not.toBe(r2);

  // 再点 1 次循环回到 none：顺序播放恢复，随机态无残留。
  // 先点回列表首项，让「下一项」确定落在列表内（none 档在列表尾会停下，
  // 若当前项恰好是尾项则不会推进，断言就失去意义）。
  if ((await page.getByTestId("playlist-item-name").count()) === 0) {
    await page
      .locator(".art-control[data-name='playlist']")
      .dispatchEvent("click");
  }
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(3);
  // 新契约下双击才切集：双击首项让 currentIndex 确定落在列表内。
  await page.locator('[data-testid="playlist-item-name"]').first().dblclick();
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  await page.mouse.move(600, 200);
  await page.waitForTimeout(400);
  await loopBtn.click();
  await expect(loopBtn).toHaveAttribute("data-loop-mode", "none");
  // 顺序恢复的下一项取自实际列表 DOM 顺序（remove + 弹窗加回后为 ep2, ep3, ep1），
  // 不是 EPS 的原始顺序。读 DOM 需浮层展开。
  await page
    .locator(".art-control[data-name='playlist']")
    .dispatchEvent("click");
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(3);
  const domNames = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="playlist-item-name"]',
      ),
    ).map((el) => el.textContent ?? ""),
  );
  const before = await savedMediaPath(page);
  const idx = domNames.findIndex((n) => `${DIR}/${n}` === before);
  await fireEnded(page);
  const expected = domNames[(idx + 1) % domNames.length];
  await expect
    .poll(() => savedMediaPath(page), { timeout: 10000 })
    .toBe(`${DIR}/${expected}`);
  await shot(page, "05-sequential-restored");
  expect(await loopMode(page)).not.toBe("shuffle");
});

test("重启后：当前视频不在持久化列表时，+ 能把它加回", async ({ page }) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);
  await page
    .locator(".art-control[data-name='playlist']")
    .dispatchEvent("click");
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(3, {
    timeout: 10000,
  });

  // 移除当前播放项 ep1，等派生 state 真正落盘（mock save_config → localStorage）
  await page.getByTestId("playlist-remove").click();
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(2);
  await expect
    .poll(() => persistedPlaylist(page, DIR), { timeout: 10000 })
    .toHaveLength(2);

  // 真重启：mock 的 __mock_config 经 initScript 回灌 load_config。
  // __biaoyue_media__ 也必须走 initScript：VideoPlayer 在启动恢复页签时即挂载，
  // 早于 reload 后的 setMedia；若届时扫描结果为空，hasOwnProperty 分支会用
  // 空扫描过滤持久化列表，把列表清成 0（mock 时序假象，非产品缺陷）。
  await page.addInitScript(
    (args) => {
      (window as unknown as Record<string, unknown>).__biaoyue_media__ =
        args.names.map((name: string) => ({
          path: `${args.dir}/${name}`,
          name,
          kind: "video",
          target: "",
        }));
    },
    { dir: DIR, names: EPS },
  );
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await setMedia(page);
  await openFirst(page);
  await page
    .locator(".art-control[data-name='playlist']")
    .dispatchEvent("click");
  // 恢复的是移除后的 2 项：当前 ep1 不在列表
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(2, {
    timeout: 10000,
  });

  // + 弹窗选「正在播放的 ep1」加回（旧「添加当前视频」语义已由弹窗选文件覆盖）
  await page.evaluate((p) => {
    (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ = [p];
  }, `${DIR}/${EPS[0]}`);
  await page.getByTestId("playlist-add").click();
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(3);
  const names = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="playlist-item-name"]',
      ),
    ).map((el) => el.textContent ?? ""),
  );
  expect(names).toContain("ep1.mp4");
  await expect
    .poll(() => persistedPlaylist(page, DIR), { timeout: 10000 })
    .toHaveLength(3);
});

test("[#1909] + 弹文件选择框：multiple + 媒体过滤，选中追加去重（A-4.1/A-4.2）", async ({
  page,
}) => {
  await installMediaStub(page);
  await boot(page);
  await setMedia(page);
  await openFirst(page);
  await openPlaylist(page);

  // A-4.1：点击 + 触发 dialog.open，参数 multiple=true 且带视频/音频过滤。
  await page.getByTestId("playlist-add").click();
  const dialogCalls = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_dialog_calls__?: unknown[] })
        .__biaoyue_dialog_calls__ ?? [],
  );
  expect(dialogCalls).toHaveLength(1);
  const opts = dialogCalls[0] as {
    multiple?: boolean;
    directory?: boolean;
    filters?: Array<{ extensions?: string[] }>;
  };
  expect(opts.multiple).toBe(true);
  expect(opts.directory).toBe(false);
  const exts = (opts.filters ?? []).flatMap((f) => f.extensions ?? []);
  expect(exts).toContain("mp4");
  expect(exts).toContain("mp3");
  await shot(page, "01-dialog-invoke");

  // A-4.2：选中 2 个新文件 → 追加到列表并持久化含新路径。
  await page.evaluate(
    (args) => {
      (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
        args.paths;
    },
    { paths: [`${DIR}/extra1.mp4`, `${DIR}/extra2.mp3`] },
  );
  await page.getByTestId("playlist-add").click();
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(5);
  await expect
    .poll(() => persistedPlaylist(page, DIR), { timeout: 10000 })
    .toHaveLength(5);
  const persisted = await persistedPlaylist(page, DIR);
  const persistedPaths = persisted.map((e) => (e as { path: string }).path);
  expect(persistedPaths).toContain(`${DIR}/extra1.mp4`);
  expect(persistedPaths).toContain(`${DIR}/extra2.mp3`);
  // 新路径必须登记 media 协议白名单，否则 media:// 404 播不动。
  const registered = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_registered_media__?: string[] })
        .__biaoyue_registered_media__ ?? [],
  );
  expect(registered).toContain(`${DIR}/extra1.mp4`);
  expect(registered).toContain(`${DIR}/extra2.mp3`);
  await shot(page, "02-added-to-list");

  // 重复路径跳过：再选 extra1 + 一个已在列表的 ep2，extra1 出现次数严格等于 1。
  await page.evaluate(
    (args) => {
      (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
        args.paths;
    },
    { paths: [`${DIR}/extra1.mp4`, `${DIR}/${EPS[1]}`] },
  );
  await page.getByTestId("playlist-add").click();
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(5);
  const names = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="playlist-item-name"]',
      ),
    ).map((el) => el.textContent ?? ""),
  );
  expect(names.filter((n) => n === "extra1.mp4")).toHaveLength(1);
  expect(names.filter((n) => n === "ep2.mp4")).toHaveLength(1);
  await shot(page, "03-duplicate-skip");

  // 取消（null）→ 列表零变化；dialog 仍被调用（证明走的是弹窗路径而非 no-op）。
  const callsBeforeCancel = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_dialog_calls__?: unknown[] })
        .__biaoyue_dialog_calls__?.length ?? 0,
  );
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ = null;
  });
  await page.getByTestId("playlist-add").click();
  const callsAfterCancel = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_dialog_calls__?: unknown[] })
        .__biaoyue_dialog_calls__?.length ?? 0,
  );
  expect(callsAfterCancel).toBe(callsBeforeCancel + 1);
  await expect(page.getByTestId("playlist-item-name")).toHaveCount(5);
  await expect
    .poll(() => persistedPlaylist(page, DIR), { timeout: 10000 })
    .toHaveLength(5);
  await shot(page, "04-cancel-nochange");
});
