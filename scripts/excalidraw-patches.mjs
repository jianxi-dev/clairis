/**
 * `@excalidraw/excalidraw@0.18.1` 构建期补丁流水线（excalidraw-editor 1.1 / D2）。
 *
 * 目标：让官方编辑器在标月内**离线、零远程、CSP 零违规**（CSP 无 `unsafe-eval`）
 * 运行，且默认读路径不加载编辑 chunk。补丁直接作用于 `node_modules` 产物，
 * 由 `predev` / `prebuild` / `postinstall` 触发，并由 `vite.config.ts` 的插件在
 * dev / build 启动时做一次严格校验（`assertPatched`），pattern 缺失即失败。
 *
 * 五类补丁：
 *   1. 字体：`"./fonts/Xiaolai/…"` / `"./fonts/Liberation/…"` 字面量 → `"local:<family>"`
 *      （走系统字体回退；本地只打包 7 个拉丁字族，见 public/excalidraw-assets/fonts）。
 *   2. 去 CDN 字体回退：删掉 `…push(new URL(n, ASSETS_FALLBACK_URL)), n` 分支
 *      （否则离线环境会去 esm.sh 拉字体）。
 *   3. eval-free：改写 Emscripten 子集器 glue 的 3 处 `new Function` / `Function.apply`，
 *      满足 CSP 无 `unsafe-eval`。
 *   4. worker：pica / image-blob-reduce 的 `data:` URL worker → `blob:` URL worker
 *      （CSP `worker-src 'self' blob:`）。
 *   5. `browser-fs-access`：不打进包，改由 Vite alias 指向 `src/lib/excalidrawFileAccess.ts`
 *      （主机文件适配；1.1 只读，未调用时抛可读错误）。
 *
 * 幂等：重复执行不产生额外改写；`--check` 只校验不改写（供 vite 插件与 CI 断言）。
 * 严格：任一 pattern 计数与预期不符（缺失 / 部分应用 / 上游漂移）→ 抛错退出非 0。
 *
 * 参照 Phase 0 spike（`/private/tmp/opencode/excal-spike-harness/patch.mjs`，同一
 * 0.18.1 依赖、同一批已验证 regex）。
 */

import { readFileSync, writeFileSync, readdirSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "..");

const EXCALIDRAW_VERSION = "0.18.1";
// 只打 prod 产物：dev 下 vite.config.ts 把 `@excalidraw/excalidraw` 与其 CSS 别名到
// dist/prod（与 build 同码），不再加载未补丁的 dist/dev 美化版（其中 Emscripten
// glue 的 new Function 形态不同，无法按 prod 正则改写；prod 与交付物一致）。
const EX_DIRS = [
  path.join(
    ROOT,
    "node_modules/@excalidraw/excalidraw/dist/prod",
  ),
];
const PICA_DIR = path.join(ROOT, "node_modules/pica/dist");
const IBR_DIR = path.join(ROOT, "node_modules/image-blob-reduce/dist");

/** 不打包的字族：Xiaolai（12.67MB / 209 片）与 Liberation（GPL）。 */
const SKIPPED_FONT_FAMILIES = new Set(["Xiaolai", "Liberation"]);

/** 本地打包的 7 个拉丁字族（public/excalidraw-assets/fonts）。 */
export const LOCAL_FONT_FAMILIES = [
  "Assistant",
  "Cascadia",
  "ComicShanns",
  "Excalifont",
  "Lilita",
  "Nunito",
  "Virgil",
];

// ── 3 处 eval-free 改写（与 spike / Orca 同 regex）────────────────────────
// dev 产物（未压缩，带换行 + 真实变量名）与 prod 产物（压缩，`${A}` 形式）形态
// 不同，故每种给两条 regex；命中任一即算该处已改。
const EVAL_FREE_REWRITES = [
  [
    /new Function\("body",`return function \$\{\w+\}\(\) \{\s*"use strict";\s*return body\.apply\(this, arguments\);\s*\};\s*`\)\((\w+)\)/,
    "function(){return $1.apply(this,arguments)}",
  ],
  [
    /new Function\(\s*"body",\s*`return function \$\{\w+\}\(\) \{[^`]*`\s*\)\((\w+)\)/,
    "function(){return $1.apply(this,arguments)}",
  ],
  [
    /function (\w+)\((\w+)\)\{let \w+=\[\];for\(let \w+=1;[^;]*;\+\+\w+\)\w+\.push\(`a\$\{\w+\}`\);let (\w+)=`return function \$\{`dynCall_[^]*?new Function\("dynCall","rawFunction",\3\)\(\2,(\w+)\)\}/,
    "function $1($2){return function(...args){return $2($4,...args)}}",
  ],
  [
    /function (\w+)\((\w+)\)\{let \w+=\[\];for\(let \w+=1;[^;]*;\+\+\w+\)\w+\.push\(`a\$\{\w+\}`\);\s*let (\w+)=`return function \$\{`dynCall_[^]*?new Function\("dynCall", "rawFunction", \3\)\(\s*\2,\s*\4\s*\)\}/,
    "function $1($2){return function(...args){return $2($4,...args)}}",
  ],
  [
    /function (\w+)\((\w+),(\w+),(\w+),(\w+),(\w+)\)\{let \w+=\3\.length;\w+<2&&(\w+)\("argTypes array size mismatch[^]*?\["throwBindingError","invoker","fn","runDestructors","retType","classParam"\],\w+=\[\w+,\w+,\w+,(\w+),[^]*?\w+\(Function,\w+\)\.apply\(null,\w+\)\}/,
    (
      _,
      name,
      humanName,
      argTypes,
      classType,
      invoker,
      fn,
      throwBindingError,
      runDestructors,
    ) => {
      const retType = argTypes;
      return (
        `function ${name}(${humanName},${argTypes},${classType},${invoker},${fn}){` +
        `const count=${argTypes}.length;count<2&&${throwBindingError}("argTypes array size mismatch! Must at least get return value and 'this' types!");` +
        `const isClass=${argTypes}[1]!==null&&${classType}!==null,expected=count-2,returns=${argTypes}[0].name!=="void";` +
        `const needsStack=${argTypes}.some((type,index)=>index>0&&type!==null&&type.destructorFunction===void 0);` +
        `return function(...args){` +
        `args.length!==expected&&${throwBindingError}(\`function \${${humanName}} called with \${args.length} arguments, expected \${expected} args!\`);` +
        `const destructors=needsStack?[]:null,wired=[];` +
        `isClass&&wired.push(${argTypes}[1].toWireType(destructors,this));` +
        `for(let index=0;index<expected;++index)wired.push(${argTypes}[index+2].toWireType(destructors,args[index]));` +
        `const rv=${invoker}(${fn},...wired);` +
        `if(needsStack)${runDestructors}(destructors);` +
        `else for(let index=isClass?1:2;index<count;++index)${argTypes}[index].destructorFunction!==null&&${argTypes}[index].destructorFunction(wired[index-(isClass?1:2)]);` +
        `if(returns)return ${retType}[0].fromWireType(rv)}}`
      );
    },
  ],
  [
    /function (\w+)\((\w+),(\w+),(\w+),(\w+),(\w+)\)\{[^]*?argTypes array size mismatch[^]*?new_\(Function, (\w+)\)\.apply\(null, (\w+)\)\}/,
    (
      _,
      name,
      humanName,
      argTypes,
      classType,
      invoker,
      fn,
      throwBindingError,
      runDestructors,
    ) => {
      const retType = argTypes;
      return (
        `function ${name}(${humanName},${argTypes},${classType},${invoker},${fn}){` +
        `const count=${argTypes}.length;count<2&&${throwBindingError}("argTypes array size mismatch! Must at least get return value and 'this' types!");` +
        `const isClass=${argTypes}[1]!==null&&${classType}!==null,expected=count-2,returns=${argTypes}[0].name!=="void";` +
        `const needsStack=${argTypes}.some((type,index)=>index>0&&type!==null&&type.destructorFunction===void 0);` +
        `return function(...args){` +
        `args.length!==expected&&${throwBindingError}(\`function \${${humanName}} called with \${args.length} arguments, expected \${expected} args!\`);` +
        `const destructors=needsStack?[]:null,wired=[];` +
        `isClass&&wired.push(${argTypes}[1].toWireType(destructors,this));` +
        `for(let index=0;index<expected;++index)wired.push(${argTypes}[index+2].toWireType(destructors,args[index]));` +
        `const rv=${invoker}(${fn},...wired);` +
        `if(needsStack)${runDestructors}(destructors);` +
        `else for(let index=isClass?1:2;index<count;++index)${argTypes}[index].destructorFunction!==null&&${argTypes}[index].destructorFunction(wired[index-(isClass?1:2)]);` +
        `if(returns)return ${retType}[0].fromWireType(rv)}}`
      );
    },
  ],
];

/** 一处改写 = 一个 [pattern, replacement]；命中即记入 applied。 */
function rewriteEvalFree(code) {
  const applied = new Set();
  for (const [index, [pattern, replacement]] of EVAL_FREE_REWRITES.entries()) {
    if (pattern.test(code)) {
      code = code.replace(pattern, replacement);
      applied.add(index);
    }
  }
  return { code, applied };
}

const UNREACHABLE_EVAL = /\|\|Function\("return this"\)\(\)/g;
const EVAL = /\bFunction\(|\beval\(|\(Function,|\bFunction\.(apply|call)\(/;
const evaluatesStrings = (code) => EVAL.test(code.replace(UNREACHABLE_EVAL, ""));

const FONT_CDN_FALLBACK =
  /(\w+)\.push\(new URL\((\w+),(\w+)\.ASSETS_FALLBACK_URL\)\),(\w+)/;
const FONT_STRING = /"\.\/fonts\/([A-Za-z]+)\/([\w.-]+\.woff2)"/g;
const LOCAL_FONT_STRING = /"local:(Xiaolai|Liberation)"/g;
// 跳过字族的 metadata 标 `local:!0`：Excalidraw 对 `local:!0` 的家族不加
// FontFace 到 document.fonts；否则空 source 的 FontFace 会让 `document.fonts.load`
// 对包含该家族的回退链（Excalifont → Xiaolai, Segoe UI Emoji）抛 SyntaxError
// 「The source provided ('') could not be parsed as a value list.」。
const XIAOLAI_META_RE =
  /\[Un\.Xiaolai\]:\{metrics:\{[^}]*\},fallback:!0(,local:!0)?\}/g;
const LIBERATION_META_RE =
  /\[Ie\["Liberation Sans"\]\]:\{metrics:\{[^}]*\},serverSide:!0(,local:!0)?\}/g;
const markLocalMetadata = (code, re) =>
  code.replace(re, (match) =>
    match.includes(",local:!0")
      ? match
      : match.replace(/\}$/, ",local:!0}"),
  );
// `new Worker("data:text/javascript;base64,".concat(<ident>))` —— 变量名在压缩产物里
// 可能是 `code` / `r` / `n`，故按标识符通配；替换保留该标识符。
const DATA_URL_WORKER_RE =
  /new Worker\("data:text\/javascript;base64,"\.concat\((\w+)\)\)/g;
const BLOB_URL_WORKER_REPLACEMENT =
  'new Worker(URL.createObjectURL(new Blob([atob($1)],{type:"text/javascript"})))';

function listJsFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".js"))
    .map((f) => path.join(dir, f));
}

function assertVersion() {
  const pkgPath = path.join(
    ROOT,
    "node_modules/@excalidraw/excalidraw/package.json",
  );
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (pkg.version !== EXCALIDRAW_VERSION) {
    throw new Error(
      `@excalidraw/excalidraw 版本不是 ${EXCALIDRAW_VERSION}（实际 ${pkg.version}）：补丁 pattern 未验证，构建终止`,
    );
  }
  return pkg.version;
}

/**
 * 应用补丁（幂等）。返回计数与文件清单。
 * `write` 为 false 时只计算不落盘（`--check` / vite 插件）。
 */
export function applyPatches({ write = true } = {}) {
  const report = {
    version: assertVersion(),
    fontRewrites: 0,
    cdnFallbacks: 0,
    localMetadataPatched: 0,
    evalFreeApplied: [],
    picaWorkerRewrites: 0,
    ibrWorkerRewrites: 0,
    changedFiles: [],
  };

  const exFiles = EX_DIRS.flatMap((dir) => listJsFiles(dir));
  if (exFiles.length === 0) {
    throw new Error(`未找到 Excalidraw 产物（dist/prod）：依赖未安装？`);
  }

  for (const p of exFiles) {
    let code = readFileSync(p, "utf8");
    const before = code;

    code = code.replace(FONT_STRING, (m, family) => {
      if (SKIPPED_FONT_FAMILIES.has(family)) {
        report.fontRewrites += 1;
        return JSON.stringify(`local:${family}`);
      }
      return m;
    });

    const beforeMeta = code;
    code = markLocalMetadata(code, XIAOLAI_META_RE);
    code = markLocalMetadata(code, LIBERATION_META_RE);
    if (code !== beforeMeta) report.localMetadataPatched += 1;

    if (FONT_CDN_FALLBACK.test(code)) {
      code = code.replace(FONT_CDN_FALLBACK, "$1");
      report.cdnFallbacks += 1;
    }
    const rewritten = rewriteEvalFree(code);
    code = rewritten.code;
    rewritten.applied.forEach((i) => {
      if (!report.evalFreeApplied.includes(i)) report.evalFreeApplied.push(i);
    });

    if (write && code !== before) {
      writeFileSync(p, code);
      report.changedFiles.push(path.relative(ROOT, p));
    }
  }

  // pica + image-blob-reduce：data: worker → blob: worker（含压缩产物）。
  for (const [dir, label] of [
    [PICA_DIR, "pica"],
    [IBR_DIR, "ibr"],
  ]) {
    for (const p of listJsFiles(dir)) {
      let code = readFileSync(p, "utf8");
      if (!DATA_URL_WORKER_RE.test(code)) continue;
      DATA_URL_WORKER_RE.lastIndex = 0;
      let count = 0;
      code = code.replace(DATA_URL_WORKER_RE, (m, ident) => {
        count += 1;
        return BLOB_URL_WORKER_REPLACEMENT.replace("$1", ident);
      });
      DATA_URL_WORKER_RE.lastIndex = 0;
      if (write) {
        writeFileSync(p, code);
        report.changedFiles.push(path.relative(ROOT, p));
      }
      if (label === "pica") report.picaWorkerRewrites += count;
      else report.ibrWorkerRewrites += count;
    }
  }

  // 改写落盘后清掉 Vite 预打包缓存：dev 预打包若在补丁前生成，会继续提供未
  // 补丁的包（缓存 hash 只看 lockfile / config，不看 node_modules 文件内容）。
  if (write && report.changedFiles.length > 0) {
    rmSync(path.join(ROOT, "node_modules/.vite"), {
      recursive: true,
      force: true,
    });
  }

  return report;
}

/**
 * 严格断言产物已处于补丁后状态（不改写，只读校验）。
 * 任一 pattern 缺失 / 部分应用 / 上游漂移 → 抛错。
 */
export function assertPatched() {
  const version = assertVersion();
  const fail = (msg) => {
    throw new Error(`excalidraw 补丁未就绪：${msg}`);
  };

  const exFiles = EX_DIRS.flatMap((dir) => listJsFiles(dir));
  if (exFiles.length === 0) fail(`未找到 Excalidraw 产物（dist/prod 或 dist/dev）`);

  let localFontRefs = 0;
  let skippedFontRefs = 0;
  let cdnFallbackResidual = 0;
  let residualEvalFiles = 0;
  let xiaolaiMetaLocal = 0;
  let liberationMetaLocal = 0;
  for (const p of exFiles) {
    const code = readFileSync(p, "utf8");
    localFontRefs += (code.match(LOCAL_FONT_STRING) ?? []).length;
    skippedFontRefs += (code.match(FONT_STRING) ?? []).filter((m) =>
      SKIPPED_FONT_FAMILIES.has(m),
    ).length;
    // 跳过字族的 metadata 必须标 local:!0（否则空 source FontFace 触发 fonts.load 报错）。
    xiaolaiMetaLocal += (
      code.match(/\[Un\.Xiaolai\]:\{metrics:\{[^}]*\},fallback:!0,local:!0\}/g) ??
      []
    ).length;
    liberationMetaLocal += (
      code.match(
        /\[Ie\["Liberation Sans"\]\]:\{metrics:\{[^}]*\},serverSide:!0,local:!0\}/g,
      ) ?? []
    ).length;
    // CDN 回退：补丁后不应再有 `push(new URL(n, ASSETS_FALLBACK_URL))`。
    cdnFallbackResidual += (code.match(FONT_CDN_FALLBACK) ?? []).length;
    if (evaluatesStrings(code)) residualEvalFiles += 1;
  }
  if (xiaolaiMetaLocal !== 1 || liberationMetaLocal !== 1) {
    fail(
      `跳过字族 metadata 缺 local:!0（Xiaolai=${xiaolaiMetaLocal} / Liberation=${liberationMetaLocal}，各应为 1）`,
    );
  }

  // prod 产物 210 处：209 Xiaolai + 1 Liberation（dev 走 vite alias 同用 prod）。
  if (localFontRefs !== 210) {
    fail(
      `local: 字体引用数 ${localFontRefs} ≠ 210（Xiaolai 209 + Liberation 1）`,
    );
  }
  if (skippedFontRefs !== 0) {
    fail(`仍有 ${skippedFontRefs} 处 Xiaolai/Liberation 字面量未改写`);
  }
  if (cdnFallbackResidual !== 0) {
    fail(`仍有 ${cdnFallbackResidual} 处 CDN 字体回退未移除`);
  }
  if (residualEvalFiles !== 0) {
    fail(`仍有 ${residualEvalFiles} 个 Excalidraw 产物含 eval/Function 模式`);
  }

  // worker：data: worker 残留 = 0；blob: worker 存在。
  let dataWorkerResidual = 0;
  let blobWorkerRefs = 0;
  for (const dir of [PICA_DIR, IBR_DIR]) {
    for (const p of listJsFiles(dir)) {
      const code = readFileSync(p, "utf8");
      dataWorkerResidual += (code.match(DATA_URL_WORKER_RE) ?? []).length;
      DATA_URL_WORKER_RE.lastIndex = 0;
      blobWorkerRefs += (
        code.match(/URL\.createObjectURL\(new Blob\(\[atob\(\w+\)\]/g) ?? []
      ).length;
    }
  }
  DATA_URL_WORKER_RE.lastIndex = 0;
  if (dataWorkerResidual !== 0) {
    fail(`仍有 ${dataWorkerResidual} 处 data: URL worker 未改为 blob:`);
  }
  // pica 1 + image-blob-reduce 2（esm + umd 各 1）。
  if (blobWorkerRefs < 3) {
    fail(`blob: worker 引用数 ${blobWorkerRefs} < 3（pica 1 + ibr 2）`);
  }

  return {
    version,
    localFontRefs,
    cdnFallbackResidual,
    residualEvalFiles,
    dataWorkerResidual,
    blobWorkerRefs,
    xiaolaiMetaLocal,
    liberationMetaLocal,
  };
}

/** CLI：`node scripts/excalidraw-patches.mjs [--check]` */
export function main(argv = process.argv.slice(2)) {
  const checkOnly = argv.includes("--check");
  if (checkOnly) {
    const report = assertPatched();
    console.log(
      `[excalidraw-patches] check OK（${EXCALIDRAW_VERSION}）：` +
        `local 字体 ${report.localFontRefs} / CDN 残留 ${report.cdnFallbackResidual} / ` +
        `eval 残留 ${report.residualEvalFiles} / data-worker 残留 ${report.dataWorkerResidual} / ` +
        `blob-worker ${report.blobWorkerRefs} / 跳过字族 local:!0 ${report.xiaolaiMetaLocal}+${report.liberationMetaLocal}`,
    );
    return report;
  }
  const report = applyPatches({ write: true });
  console.log(
    `[excalidraw-patches] 已应用（${report.version}）：` +
      `字体 ${report.fontRewrites} / CDN ${report.cdnFallbacks} / ` +
      `eval-free ${report.evalFreeApplied.length} / ` +
      `pica ${report.picaWorkerRewrites} / ibr ${report.ibrWorkerRewrites}；` +
      `改写文件 ${report.changedFiles.length} 个`,
  );
  assertPatched();
  console.log("[excalidraw-patches] 补丁状态校验通过");
  return report;
}

// 直接执行（非被 import）时跑 CLI。
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  try {
    main();
  } catch (error) {
    console.error(
      `[excalidraw-patches] ${error instanceof Error ? error.message : error}`,
    );
    process.exit(1);
  }
}
