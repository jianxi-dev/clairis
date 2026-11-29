#!/usr/bin/env node
/**
 * 反棘轮：禁止把数据面的内容重新硬编码成「标识 + 文案/图标」的常量表。
 *
 * 扫描显式文件名单里的顶层数组常量。命中规则：数组元素是对象字面量，且同时
 * 含标识字段（id/key/target/value/command）与展示字段（label/title/icon/name），
 * 并至少有一个字符串值。基线只允许「不增加」：未登记常量或计数上涨即退 1；
 * 代码删除（计数下降或常量消失）通过。
 *
 * 用法：
 *   node scripts/check-surface-constants.mjs
 *   node scripts/check-surface-constants.mjs --baseline <path>
 *   node scripts/check-surface-constants.mjs --no-baseline <file...>   # fixture 测试
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const DEFAULT_BASELINE = "scripts/surface-constants-baseline.json";
const DEFAULT_FILES = [
  "src/editors/orchestration/block-convert.ts",
  "src/editors/orchestration/block-menu.ts",
  "src/lib/aiViewSpec.ts",
  "src/lib/shortcuts.ts",
];

const KEY_FIELD = /(?:^|[{,\s])(?:id|key|target|value|command)\s*:/m;
const DISPLAY_FIELD = /(?:^|[{,\s])(?:label|title|icon|name)\s*:/m;
const QUOTED = /:\s*["'`]/;

/** 找 `const NAME ... = [` 的数组块。 */
function arrayBlocks(source) {
  const blocks = [];
  const re = /(?:export\s+)?const\s+([A-Za-z0-9_]+)[^=]*=\s*\[/g;
  for (const match of source.matchAll(re)) {
    const open = match.index + match[0].length - 1;
    let depth = 0;
    let end = source.length - 1;
    for (let i = open; i < source.length; i += 1) {
      if (source[i] === "[") depth += 1;
      else if (source[i] === "]") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    blocks.push({
      name: match[1],
      line: source.slice(0, open).split("\n").length,
      text: source.slice(open, end + 1),
    });
  }
  return blocks;
}

/** 数组顶层元素里的对象字面量（跳过嵌套对象，避免重复计数）。 */
function topLevelObjects(text) {
  const objects = [];
  let arrayDepth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "[") {
      arrayDepth += 1;
      continue;
    }
    if (text[i] === "]") {
      arrayDepth -= 1;
      continue;
    }
    if (text[i] !== "{" || arrayDepth !== 1) continue;
    let depth = 0;
    let end = i;
    for (let j = i; j < text.length; j += 1) {
      if (text[j] === "{") depth += 1;
      else if (text[j] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = j;
          break;
        }
      }
    }
    objects.push(text.slice(i, end + 1));
    i = end;
  }
  return objects;
}

export function scanSource(source) {
  const rows = [];
  for (const block of arrayBlocks(source)) {
    const hits = topLevelObjects(block.text).filter(
      (object) =>
        KEY_FIELD.test(object) &&
        DISPLAY_FIELD.test(object) &&
        QUOTED.test(object),
    ).length;
    if (hits > 0) rows.push({ name: block.name, line: block.line, hits });
  }
  return rows;
}

function main() {
  const args = process.argv.slice(2);
  const noBaseline = args.includes("--no-baseline");
  const write = args.includes("--write");
  const baselineFlag = args.indexOf("--baseline");
  const baselinePath =
    baselineFlag >= 0
      ? resolve(process.cwd(), args[baselineFlag + 1] ?? DEFAULT_BASELINE)
      : resolve(ROOT, DEFAULT_BASELINE);
  const targets = args.filter(
    (arg, index) =>
      !arg.startsWith("--") &&
      (baselineFlag < 0 || index !== baselineFlag + 1),
  );
  const files = targets.length > 0 ? targets : DEFAULT_FILES;

  let baseline = null;
  if (!noBaseline && existsSync(baselinePath)) {
    baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  }

  const found = {};
  let failed = false;
  for (const file of files) {
    const abs = resolve(process.cwd(), file);
    if (!existsSync(abs)) {
      console.error(`❌ 扫描目标不存在: ${file}`);
      failed = true;
      continue;
    }
    const key = file;
    const rows = scanSource(readFileSync(abs, "utf8"));
    if (rows.length === 0) continue;
    found[key] = {};
    for (const row of rows) {
      found[key][row.name] = row.hits;
      const allowed = noBaseline ? 0 : (baseline?.files?.[key]?.[row.name] ?? 0);
      if (row.hits > allowed) {
        failed = true;
        console.error(
          `❌ ${file}:${row.line} ${row.name} 硬编码 ${row.hits} 项，基线 ${allowed} 项（禁止新增表面常量）`,
        );
      }
    }
  }

  if (write) {
    writeFileSync(
      baselinePath,
      `${JSON.stringify({ files: found }, null, 2)}\n`,
      "utf8",
    );
    console.log(`基线已写入 ${baselinePath}`);
    return;
  }
  if (failed) {
    console.error("修复：把文案/图标迁入数据面，或经评审后更新基线（只减不增）。");
    process.exitCode = 1;
    return;
  }
  console.log("✅ 反棘轮门禁通过");
}

main();
