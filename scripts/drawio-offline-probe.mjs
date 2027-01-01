#!/usr/bin/env node
/**
 * drawio 编辑态离线探针（drawio-editing 4.1 / QG-6）。
 *
 * 目标：证明编辑态 + 保存态全程零远程请求（票面 AC「编辑态远程请求数严格等于 0」）。
 *
 * 做法：复用/启动 dev server（默认端口 1424），Playwright 自带 Chromium 打开应用，
 * 注入 e2e/mocks/tauri-mock.js，走「打开 .drawio → 编辑 → 拖形状 → ⌘S 保存 → 退出」
 * 全链，监听所有非本地 http(s) 请求并计数。
 *
 * 输出：markdown 报告落 `.artifacts/drawio-editing/offline-probe.md`（含请求清单与
 * 结论）；JSON 落同目录 `offline-probe-output.json`。退出码 0 = 零远程请求。
 *
 * 用法：node scripts/drawio-offline-probe.mjs [--port 1424]
 */
import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const ART_DIR = path.join(REPO_ROOT, ".artifacts/drawio-editing");

function parsePort(argv) {
  const i = argv.indexOf("--port");
  if (i !== -1 && argv[i + 1]) return Number(argv[i + 1]);
  const eq = argv.find((a) => a.startsWith("--port="));
  if (eq) return Number(eq.slice("--port=".length));
  return Number(process.env.PW_DEV_PORT ?? 1424);
}

const DEV_PORT = parsePort(process.argv.slice(2));
const APP_URL = `http://localhost:${DEV_PORT}`;
const APP_ORIGIN = new URL(APP_URL).origin;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function isReachable(url) {
  try {
    const res = await fetch(url, { method: "HEAD" });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * 端口归属校验（quality-gates §DQ-9 / AGENTS.md 并行 worktree 纪律）：
 * 复用前先确认该端口上的 dev server cwd 就是本 worktree，否则「改了代码
 * 测试结果不变 / 探针跑在兄弟 worktree 旧代码上」这类假绿无从察觉。
 */
function portBelongsToWorktree(port) {
  try {
    const pids = execFileSync("lsof", ["-ti", `:${port}`], { encoding: "utf8" })
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (pids.length === 0) return false;
    const cwd = execFileSync("lsof", ["-p", pids[0], "-a", "-d", "cwd", "-Fn"], {
      encoding: "utf8",
    });
    const m = cwd.match(/^n(.+)$/m);
    if (!m) return false;
    return path.resolve(m[1]) === REPO_ROOT;
  } catch {
    return false;
  }
}

async function ensureDevServer(port) {
  const url = `http://localhost:${port}`;
  if (await isReachable(url)) {
    if (!portBelongsToWorktree(port)) {
      throw new Error(
        `端口 ${port} 上的 dev server 不属于本 worktree（${REPO_ROOT}）；` +
          `请换 --port <空闲端口> 或先停掉该端口的旧监听，避免探针跑在旧代码上`,
      );
    }
    return { reused: true, kill: () => {} };
  }
  const child = spawn("npm", ["run", "dev"], {
    cwd: REPO_ROOT,
    detached: true,
    stdio: "ignore",
    env: { ...process.env, VITE_DEV_PORT: String(port) },
  });
  child.unref();
  for (let i = 0; i < 90; i += 1) {
    await sleep(500);
    if (await isReachable(url)) {
      return {
        reused: false,
        kill: () => {
          try {
            process.kill(-child.pid);
          } catch {
            /* 已退出则忽略 */
          }
        },
      };
    }
    if (child.exitCode !== null) break;
  }
  throw new Error(`dev server 启动失败：${url} 在 45s 内不可达`);
}

function isRemote(url) {
  if (!/^https?:\/\//i.test(url)) return false;
  return !url.startsWith(APP_ORIGIN);
}

async function main() {
  fs.mkdirSync(ART_DIR, { recursive: true });
  const devServer = await ensureDevServer(DEV_PORT);

  const remote = [];
  const consoleErrors = [];
  const cspViolations = [];
  const phases = [];

  let browser = null;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const mockJs = fs.readFileSync(
      path.join(REPO_ROOT, "e2e/mocks/tauri-mock.js"),
      "utf8",
    );
    await context.addInitScript({ content: mockJs });
    await context.addInitScript(() => {
      window.__drawio_csp__ = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        window.__drawio_csp__.push(e.violatedDirective || "unknown");
      });
    });

    const page = await context.newPage();
    page.on("request", (r) => {
      const url = r.url();
      if (isRemote(url)) remote.push({ phase: currentPhase, url });
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => consoleErrors.push(String(err)));

    let currentPhase = "boot";
    const mark = (p) => {
      currentPhase = p;
    };

    await page.goto(APP_URL, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="pane-header"]', {
      timeout: 10000,
    });

    mark("open-readonly");
    await page.evaluate((p) => {
      const w = window;
      w.__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
    }, "/Users/test/offline-probe.drawio");
    await page.getByTestId("drawio-edit-entry").waitFor({ timeout: 10000 });

    mark("enter-edit");
    await page.getByTestId("drawio-edit-entry").click();
    const frame = page.frameLocator('[data-testid="drawio-editor-frame"]');
    await frame
      .locator(".geDiagramContainer, .geGraphContainer")
      .first()
      .waitFor({
        timeout: 30000,
      });

    mark("edit-shape");
    const sidebar = frame.locator(".geSidebarContainer").first();
    await sidebar.waitFor({ timeout: 10000 });
    const shape = sidebar.locator(".geItem, .geShape").first();
    const shapeBox = await shape.boundingBox();
    const canvasBox = await frame
      .locator(".geDiagramContainer")
      .first()
      .boundingBox();
    await page.mouse.move(
      shapeBox.x + shapeBox.width / 2,
      shapeBox.y + shapeBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      canvasBox.x + canvasBox.width / 2,
      canvasBox.y + canvasBox.height / 2,
      { steps: 12 },
    );
    await page.mouse.up();
    await page.mouse.dblclick(
      canvasBox.x + canvasBox.width / 2,
      canvasBox.y + canvasBox.height / 2,
    );
    const cellEditor = frame
      .locator(".mxCellEditor textarea, .mxCellEditor")
      .first();
    await cellEditor.waitFor({ timeout: 5000 });
    await cellEditor.focus();
    await page.keyboard.type("离线探针顶点");
    await page.mouse.click(
      canvasBox.x + canvasBox.width * 0.9,
      canvasBox.y + canvasBox.height * 0.9,
    );

    mark("save");
    await page.keyboard.press("Meta+s");
    await page.getByTestId("drawio-editor-status").waitFor({ timeout: 8000 });
    await expectStatus(page, "已保存");

    mark("exit-edit");
    await page.getByTestId("drawio-editor-exit").click();
    await page
      .getByTestId("drawio-editor-host")
      .waitFor({ state: "detached", timeout: 5000 });

    const csp = await page.evaluate(() => window.__drawio_csp__ ?? []);
    cspViolations.push(...csp);

    phases.push(
      {
        phase: "boot",
        remote: remote.filter((r) => r.phase === "boot").length,
      },
      {
        phase: "open-readonly",
        remote: remote.filter((r) => r.phase === "open-readonly").length,
      },
      {
        phase: "enter-edit",
        remote: remote.filter((r) => r.phase === "enter-edit").length,
      },
      {
        phase: "edit-shape",
        remote: remote.filter((r) => r.phase === "edit-shape").length,
      },
      {
        phase: "save",
        remote: remote.filter((r) => r.phase === "save").length,
      },
      {
        phase: "exit-edit",
        remote: remote.filter((r) => r.phase === "exit-edit").length,
      },
    );

    await context.close();
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (!devServer.reused) devServer.kill();
  }

  const total = remote.length;
  const lines = [];
  lines.push("# drawio 编辑态离线探针（drawio-editing 4.1 / QG-6）");
  lines.push("");
  lines.push(`- 探针时间：${new Date().toISOString()}`);
  lines.push(`- 应用：${APP_URL}（dev server ${DEV_PORT}）`);
  lines.push(`- 夹具：\`/Users/test/offline-probe.drawio\`（mock 磁盘模型）`);
  lines.push(`- 路径：打开只读 → 编辑 → 拖形状输字 → ⌘S 保存 → 退出编辑`);
  lines.push("");
  lines.push("## 结论");
  lines.push("");
  lines.push(
    `- **编辑态 + 保存态远程请求总数：${total}**（严格等于 0 为通过）`,
  );
  lines.push(`- console error：${consoleErrors.length}`);
  lines.push(`- CSP 违规：${cspViolations.length}`);
  lines.push("");
  lines.push("## 分相计数");
  lines.push("");
  lines.push("| 阶段 | 远程请求数 |");
  lines.push("|---|---|");
  for (const p of phases) lines.push(`| ${p.phase} | ${p.remote} |`);
  lines.push("");
  lines.push("## 远程请求清单");
  lines.push("");
  if (remote.length === 0) {
    lines.push("（无）");
  } else {
    for (const r of remote) lines.push(`- [${r.phase}] ${r.url}`);
  }
  lines.push("");
  lines.push("## console error 清单");
  lines.push("");
  if (consoleErrors.length === 0) {
    lines.push("（无）");
  } else {
    for (const e of consoleErrors) lines.push(`- ${e}`);
  }
  lines.push("");
  lines.push("## CSP 违规清单");
  lines.push("");
  if (cspViolations.length === 0) {
    lines.push("（无）");
  } else {
    for (const c of cspViolations) lines.push(`- ${c}`);
  }
  lines.push("");

  const md = lines.join("\n");
  fs.writeFileSync(path.join(ART_DIR, "offline-probe.md"), md);
  fs.writeFileSync(
    path.join(ART_DIR, "offline-probe-output.json"),
    JSON.stringify(
      { total, phases, remote, consoleErrors, cspViolations },
      null,
      2,
    ),
  );
  console.log(md);

  if (total !== 0 || consoleErrors.length !== 0 || cspViolations.length !== 0) {
    process.exitCode = 1;
  }
}

async function expectStatus(page, text) {
  const status = page.getByTestId("drawio-editor-status");
  const deadline = Date.now() + 8000;
  let last = "";
  while (Date.now() < deadline) {
    last = (await status.textContent().catch(() => "")) ?? "";
    if (last.includes(text)) return;
    await sleep(100);
  }
  throw new Error(`状态未在 8s 内变为含「${text}」，最后为「${last}」`);
}

main().catch((err) => {
  console.error(`[drawio-offline-probe] 致命错误：${err?.message ?? err}`);
  process.exit(1);
});
