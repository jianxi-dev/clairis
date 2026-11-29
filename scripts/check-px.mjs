#!/usr/bin/env node
/**
 * check-px.mjs — 样式层 px 字面量量化扫描器（px-literals-governance-v1 / 票 #1823）
 *
 * 本票只做 report-only 量化：剥离注释、按属性名分类，覆盖 src 下全部 CSS 并排除
 * src/styles/tokens.css（刻度定义源，纳入会造成「定义即违例」自指循环）。
 * 强制栅栏（总量/分类/新文件三判据）在票 #1825 接线，本脚本恒退 0。
 *
 * 用法：
 *   node scripts/check-px.mjs                  report-only 人读汇总，退 0
 *   node scripts/check-px.mjs --report           同上
 *   node scripts/check-px.mjs --report --json     只打印一个 JSON 对象，退 0
 *   node scripts/check-px.mjs --update-baseline   由真实树重生成 scripts/px-baseline.json
 *   node scripts/check-px.mjs --only=css          语义与默认一致（CSS 是唯一纳管面），
 *                                                 保留开关供 pre-commit 显式表达意图
 *   node scripts/check-px.mjs --selftest          在 os.tmpdir() 造夹具树自检，退 0/1
 *
 * 退出码：0 报告 / 1 自检失败 / 2 用法错误。
 */

import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, rmSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";

const ROOT = resolve(import.meta.dirname, "..");
const BASELINE_FILE = "scripts/px-baseline.json";
const BASELINE_VERSION = 1;
const SCAN_ROOT = "src";
const CSS_EXT = ".css";
const EXCLUDED_CSS = "src/styles/tokens.css";

// 分类按属性名精确匹配（design §2）。顺序：radius / border / size / spacing 优先，
// 其余落入 other；用 Set 精确匹配避免 padding-inline 误判成 padding 之外的属性。
const CLASSES = ["spacing", "radius", "size", "border", "other"];

const RADIUS_PROPS = new Set([
  "border-radius",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-left-radius",
  "border-bottom-right-radius",
]);

const BORDER_PROPS = new Set([
  "border-width",
  "border-top-width",
  "border-right-width",
  "border-bottom-width",
  "border-left-width",
]);

const SIZE_PROPS = new Set([
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "flex-basis",
]);

const SPACING_PROPS = new Set([
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "gap",
  "row-gap",
  "column-gap",
  "inset",
  "inset-top",
  "inset-right",
  "inset-bottom",
  "inset-left",
  "top",
  "right",
  "bottom",
  "left",
]);

function classify(prop) {
  const name = prop.trim().toLowerCase();
  if (RADIUS_PROPS.has(name)) return "radius";
  if (BORDER_PROPS.has(name)) return "border";
  if (SIZE_PROPS.has(name)) return "size";
  if (SPACING_PROPS.has(name)) return "spacing";
  return "other";
}

const USAGE = `用法：
  node scripts/check-px.mjs                  report-only 人读汇总，退 0
  node scripts/check-px.mjs --report           同上
  node scripts/check-px.mjs --report --json     只打印一个 JSON 对象，退 0
  node scripts/check-px.mjs --update-baseline   由真实树重生成 scripts/px-baseline.json
  node scripts/check-px.mjs --only=css          语义与默认一致（CSS 是唯一纳管面）
  node scripts/check-px.mjs --selftest          夹具树自检`;

function fail2(message) {
  console.error(`用法错误：${message}\n\n${USAGE}`);
  process.exit(2);
}

function parseArgs(argv) {
  const args = { report: false, json: false, updateBaseline: false, selftest: false, only: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--report") {
      args.report = true;
    } else if (arg === "--json") {
      args.json = true;
    } else if (arg === "--update-baseline") {
      args.updateBaseline = true;
    } else if (arg === "--selftest") {
      args.selftest = true;
    } else if (arg === "--only") {
      const value = argv[i + 1];
      if (!value) fail2("--only 需要一个值");
      i += 1;
      args.only = value;
    } else if (arg.startsWith("--only=")) {
      args.only = arg.slice("--only=".length);
    } else {
      fail2(`未知参数 ${arg}`);
    }
  }
  if (args.only !== null && args.only !== "css") {
    fail2(`未知 --only 值 ${args.only}（当前仅支持 css）`);
  }
  return args;
}

function toPosix(path) {
  return path.split("\\").join("/");
}

function walkFiles(dir, accept) {
  const out = [];
  const abs = resolve(ROOT, dir);
  if (!statSync(abs, { throwIfNoEntry: false })?.isDirectory()) return out;
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const path = join(abs, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      out.push(...walkFiles(relative(ROOT, path), accept));
    } else if (accept(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

/**
 * 剥离块注释。CSS 只有 /* 一种注释，但注释里常出现「4px」「8px 间距」等描述句，
 * 不剥会把文档算成代码。保留换行，让后续按行定位仍有意义。
 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
}

const PX_RE = /-?\d+(?:\.\d+)?px/g;

/**
 * 解析单个 CSS 文本，返回每处 px 命中的记录（值 / 属性 / 行号）。
 * 按行状态机：先剥注释，再逐行跟踪花括号深度。
 * - 声明块内（深度 > 0）收集 `prop: value;`，按属性名分类；
 * - at-rule 条件（`@media (max-width: 720px)`）里的 px 也计入，属性记为 at-rule
 *   名，分类 other——它们是真实的字面量，漏计会低估总量（design §1 实测对齐）。
 * 跨行声明用 buffer 累积，行号取声明起始行。
 */
function scanCssText(text) {
  const cleaned = stripComments(text);
  const hits = [];
  const lines = cleaned.split("\n");
  let depth = 0;
  let buffer = "";
  let bufferLine = 0;

  const collect = (chunk, prop, lineNo) => {
    for (const m of chunk.matchAll(PX_RE)) {
      hits.push({ value: m[0], prop, line: lineNo });
    }
  };

  const flush = () => {
    if (!buffer.trim()) {
      buffer = "";
      bufferLine = 0;
      return;
    }
    for (const decl of buffer.matchAll(/(^|[\s;{])([a-zA-Z-]+)\s*:\s*([^;{}]+)/g)) {
      collect(decl[3], decl[2], bufferLine);
    }
    buffer = "";
    bufferLine = 0;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;
    const atRule = line.match(/^\s*(@media|@container|@supports)\b([^{]*)\{/);
    if (atRule) {
      flush();
      collect(atRule[2], atRule[1], lineNo);
      depth += 1;
      continue;
    }
    for (let j = 0; j < line.length; j += 1) {
      const ch = line[j];
      if (ch === "{") {
        flush();
        depth += 1;
      } else if (ch === "}") {
        flush();
        depth = Math.max(0, depth - 1);
      } else if (ch === ";" && depth > 0) {
        if (!bufferLine) bufferLine = lineNo;
        buffer += ch;
        flush();
      } else {
        if (!bufferLine && depth > 0) bufferLine = lineNo;
        buffer += ch;
      }
    }
    buffer += "\n";
  }
  flush();
  return hits;
}

function emptyClassCounts() {
  return { spacing: 0, radius: 0, size: 0, border: 0, other: 0 };
}

function bump(map, key) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

/** 扫描真实树（或夹具树）的 CSS，返回聚合结果。 */
function scanTree(rootDir) {
  const files = walkFilesIn(rootDir);
  const byValue = new Map();
  const byClass = emptyClassCounts();
  const byValueClass = new Map();
  const perFile = new Map();
  let total = 0;

  for (const file of files) {
    const rel = toPosix(relative(rootDir, file));
    const text = readFileSync(file, "utf8");
    const hits = scanCssText(text);
    const fileCounts = emptyClassCounts();
    for (const hit of hits) {
      const cls = classify(hit.prop);
      bump(byValue, hit.value);
      byClass[cls] += 1;
      bump(byValueClass, `${hit.value}|${cls}`);
      fileCounts[cls] += 1;
      total += 1;
    }
    perFile.set(rel, { total: hits.length, byClass: fileCounts });
  }

  return {
    total,
    byValue: Object.fromEntries([...byValue.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    byClass,
    byValueClass: Object.fromEntries([...byValueClass.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    files: Object.fromEntries([...perFile.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    fileList: files.map((f) => toPosix(relative(rootDir, f))).sort(),
  };
}

function walkFilesIn(rootDir) {
  const out = [];
  const abs = resolve(rootDir, SCAN_ROOT);
  if (!statSync(abs, { throwIfNoEntry: false })?.isDirectory()) return out;
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "__tests__" || entry.name === "node_modules") continue;
        walk(path);
      } else if (entry.name.endsWith(CSS_EXT)) {
        const rel = toPosix(relative(rootDir, path));
        if (rel === EXCLUDED_CSS) continue;
        out.push(path);
      }
    }
  };
  walk(abs);
  return out;
}

function countTsInlinePx() {
  let total = 0;
  for (const file of walkFiles("src", (name) => /\.(ts|tsx)$/.test(name))) {
    const rel = toPosix(relative(ROOT, file));
    if (rel.includes("__tests__")) continue;
    const text = readFileSync(file, "utf8");
    const cleaned = stripComments(text).replace(/(^|[ \t])\/\/[^\n]*/g, "$1");
    total += (cleaned.match(PX_RE) ?? []).length;
  }
  return total;
}

function buildReport() {
  const css = scanTree(ROOT);
  return {
    version: BASELINE_VERSION,
    scope: {
      files: css.fileList,
      excluded: [EXCLUDED_CSS],
      ts: { total: countTsInlinePx() },
    },
    total: css.total,
    byValue: css.byValue,
    byClass: css.byClass,
    byValueClass: css.byValueClass,
    files: css.files,
  };
}

function printHuman(report) {
  console.log("px 量化扫描（report-only，票 #1823；强制栅栏在 #1825 接线）");
  console.log(`  范围：src/**/*.css，排除 ${EXCLUDED_CSS}（共 ${report.scope.files.length} 个文件）`);
  console.log(`  样式层 px 总量：${report.total}（去注释后；原始 grep 含注释会更高）`);
  console.log(`  TS/TSX 内联 px（仅报告，不计入总量）：${report.scope.ts.total}`);
  console.log(`  分类计数：${CLASSES.map((c) => `${c}=${report.byClass[c]}`).join(" ")}`);
  const values = Object.keys(report.byValue).length;
  console.log(`  不同取值：${values} 种`);
  console.log("  每文件：");
  for (const [file, info] of Object.entries(report.files)) {
    console.log(`    ${file}: ${info.total}`);
  }
}

function writeBaseline(report) {
  const payload = {
    version: BASELINE_VERSION,
    generatedAt: new Date().toISOString(),
    scope: report.scope,
    total: report.total,
    byValue: report.byValue,
    byClass: report.byClass,
    byValueClass: report.byValueClass,
    files: report.files,
  };
  writeFileSync(resolve(ROOT, BASELINE_FILE), `${JSON.stringify(payload, null, 2)}\n`);
}

// ── 自检 ───────────────────────────────────────────────────────────────────

function runSelftest() {
  const dir = join(tmpdir(), `check-px-selftest-${process.pid}`);
  mkdirSync(join(dir, "src/styles"), { recursive: true });
  mkdirSync(join(dir, "src/__tests__"), { recursive: true });
  const good = [
    ".a { padding: 4px; }",
    ".b { border-radius: 4px; }",
    "/* 注释里的 4px 不该计入 */",
    ".c { transform: translateY(8px); }",
    ".d { margin: 8px 4px; }",
  ].join("\n");
  writeFileSync(join(dir, "src/styles/a.css"), good);
  writeFileSync(join(dir, "src/styles/tokens.css"), ":root { --x: 4px; }\n");
  writeFileSync(join(dir, "src/__tests__/x.css"), ".t { padding: 4px; }\n");

  const result = scanTree(dir);
  const checks = [
    ["(a) padding: 4px → spacing", result.byValueClass["4px|spacing"] === 2],
    ["(b) border-radius: 4px → radius", result.byValueClass["4px|radius"] === 1],
    ["(c) 注释内 4px 不计入", result.byValue["4px"] === 3 && result.byValueClass["4px|spacing"] === 2],
    ["(d) transform: translateY(8px) → other", result.byValueClass["8px|other"] === 1],
    ["(e) tokens.css 被排除", !result.fileList.includes(EXCLUDED_CSS)],
    ["(f) __tests__ 被排除", !result.fileList.some((f) => f.includes("__tests__"))],
    ["(g) margin: 8px 4px 计两次", result.byValueClass["8px|spacing"] === 1 && result.byValueClass["4px|spacing"] === 2],
  ];
  let pass = true;
  for (const [label, ok] of checks) {
    console.log(`${ok ? "PASS" : "FAIL"} ${label}`);
    if (!ok) pass = false;
  }
  rmSync(dir, { recursive: true, force: true });
  process.exit(pass ? 0 : 1);
}

// ── 入口 ───────────────────────────────────────────────────────────────────

const args = parseArgs(process.argv.slice(2));

if (args.selftest) {
  runSelftest();
}

const report = buildReport();

if (args.json) {
  process.stdout.write(`${JSON.stringify(report)}\n`);
  process.exit(0);
}

if (args.updateBaseline) {
  writeBaseline(report);
  console.log(
    `已写入 ${BASELINE_FILE}：total=${report.total}，byClass=${JSON.stringify(report.byClass)}`,
  );
  process.exit(0);
}

printHuman(report);
process.exit(0);
