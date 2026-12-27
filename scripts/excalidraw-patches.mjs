/**
 * `@excalidraw/excalidraw@0.18.1` 构建期补丁流水线（excalidraw-editor 1.1 / D2）。
 *
 * 目标：让官方编辑器在标月内**离线、零远程、CSP 零违规**（CSP 无 `unsafe-eval`）
 * 运行，且默认读路径不加载编辑 chunk。补丁直接作用于 `node_modules` 产物，
 * 由 `predev` / `prebuild` / `postinstall` 触发，并由 `vite.config.ts` 的插件在
 * dev / build 启动时做一次严格校验（`assertPatched`），pattern 缺失即失败。
 *
 * 五类补丁：
 *   1. 字体：`"./fonts/Liberation/…"` 字面量 → `"local:Liberation"`（走系统字体回退）；
 *      Xiaolai 自 1.3 起打包进 public/excalidraw-assets/fonts/Xiaolai/，URL 保持官方
 *      `./fonts/Xiaolai/<file>`（见上方 XIAOLAI_FONT_FILES）。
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

/** 不打包的字族：Liberation（GPL）。Xiaolai 自 excalidraw-editor-4 1.3 起打包。 */
const SKIPPED_FONT_FAMILIES = new Set(["Liberation"]);

/** 本地打包的字族（public/excalidraw-assets/fonts）：7 个拉丁字族 + Xiaolai（手绘 / CJK 回退）。 */
export const LOCAL_FONT_FAMILIES = [
  "Assistant",
  "Cascadia",
  "ComicShanns",
  "Excalifont",
  "Lilita",
  "Nunito",
  "Virgil",
  "Xiaolai",
];

// ── 1.3 手绘字体真实生效（excalidraw-editor-4 1.3 / A-3.1 D3）──────────────
// 官方「手绘」字体 = Excalifont（fontFamily 5），中文走回退链 `bo(5) = [Xiaolai,
// Segoe UI Emoji]`。1.1 把 Xiaolai 当「不打包字族」：URL 改写为 `local:Xiaolai`
// 且 metadata 标 `local:!0`，官方 `fontFacesLoader` / `loadFontFaces` 对
// `local:!0` 家族跳过 FontFace 注册与 CSS 注入 → 中文回退落到系统字体，点「手绘」
// 无字形变化。1.3 把 209 片 Xiaolai woff2 打包进 public/excalidraw-assets/fonts/Xiaolai/，
// 并恢复官方 URL + 去掉 `local:!0`，让官方切片 FontFace 注册 / unicode-range 加载生效。
//
// 逐片替换：把 `var <id>="local:Xiaolai"` 还原为官方 `./fonts/Xiaolai/<file>`。
// 顺序必须与官方产物声明序一致（每片 unicode-range 不同，错配会让字形落到错误
// 切片 / 加载失败）。官方声明序取自 dev 产物（未压缩，带 `// fonts/Xiaolai/<file>`
// 注释）的注释序；prod 压缩后变量名被 minify，但声明序与 dev 一致。
const XIAOLAI_FONT_FILES = listXiaolaiFontFiles();
const XIAOLAI_LOCAL_STRING = /"local:Xiaolai"/g;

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
// Xiaolai 自 1.3 起打包并恢复官方 URL（见上方 XIAOLAI_FONT_FILES）：metadata 用
// 官方原样（`fallback:!0`，无 `local:!0`），让官方切片 FontFace 注册 / 加载生效。
// Liberation 仍跳过打包，metadata 标 `local:!0`（否则空 source 的 FontFace 会让
// `document.fonts.load` 对含该家族的回退链抛 SyntaxError）。
const XIAOLAI_META_SELECTABLE_PATCHED =
  /\[Un\.Xiaolai\]:\{metrics:\{[^}]*\},local:!0,[^}]*\}/g;
const XIAOLAI_META_OFFICIAL =
  "[Un.Xiaolai]:{metrics:{unitsPerEm:1e3,ascender:880,descender:-144,lineHeight:1.15},fallback:!0}";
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

/**
 * 1.3 手绘字体：Xiaolai 209 片 woff2 的**官方声明序**（excalidraw-editor-4 1.3）。
 *
 * prod chunk 已压缩（变量名 minify），但声明序与 dev 产物一致；dev 产物未压缩，
 * 每片带 `// fonts/Xiaolai/<file>` 注释，故从 dev 产物抽注释序作为权威顺序。
 * 顺序必须与 prod 声明序逐片对应（每片 unicode-range 不同），否则字形落到错误切片。
 */
function listXiaolaiFontFiles() {
  const devDir = path.join(
    ROOT,
    "node_modules/@excalidraw/excalidraw/dist/dev",
  );
  const devFiles = listJsFiles(devDir);
  for (const p of devFiles) {
    const code = readFileSync(p, "utf8");
    const re = /\/\/ fonts\/Xiaolai\/(Xiaolai-Regular-[a-f0-9]+\.woff2)\nvar \w+ = "local:Xiaolai"/g;
    const files = [];
    let m;
    while ((m = re.exec(code)) !== null) files.push(m[1]);
    if (files.length > 0) return files;
  }
  // 回落：目录字典序（dev 产物缺失时；顺序可能不对应 unicode-range，仅兜底）。
  const dir = path.join(ROOT, "public/excalidraw-assets/fonts/Xiaolai");
  if (!existsSync(dir)) {
    throw new Error("未找到 Xiaolai 字体资源（public/excalidraw-assets/fonts/Xiaolai）");
  }
  return readdirSync(dir)
    .filter((f) => f.endsWith(".woff2"))
    .sort();
}

// ── 6. 椭圆 / 菱形绑定文字 reflow 公式（excalidraw-editor-3 1.4 / A-4.1 A-4.2）
// 官方 0.18.1 的 bound-text 最大宽高公式（chunk-K2UTITRG.js 的 `Tt` / `Ar`）：
//   Tt = (e,t) => {let{width:n}=e; … return e.type==="ellipse"
//     ? Math.round(n/2*Math.sqrt(2))-Se*2
//     : e.type==="diamond" ? Math.round(n/2)-Se*2 : n-Se*2}
//   Ar 同构，把 width 换成 height。
// 对 100x50 容器：椭圆 maxW=61 / maxH=25，菱形 maxW=40 / maxH=15。已放得下的
// 4 字中文（64x20，fontSize 16 / fontFamily 3）在双击进入文字编辑时被官方按
// 更小的 maxW/maxH 重排成两行，并把容器撑大（椭圆高 71 / 菱形高 100）。
// 修法：椭圆 / 菱形改用与矩形一致的 `n - Se*2`（即 `width - 2*padding` /
// `height - 2*padding`），已放得下的文字保持单行、容器尺寸不变。
// 幂等：命中即替换，替换后不再出现旧公式；`assertPatched` 校验残留 = 0。
const BOUND_TEXT_REFLOW_OLD =
  /e\.type==="ellipse"\?Math\.round\(n\/2\*Math\.sqrt\(2\)\)-Se\*2:e\.type==="diamond"\?Math\.round\(n\/2\)-Se\*2:n-Se\*2/g;
const BOUND_TEXT_REFLOW_NEW = "n-Se*2";
// 旧公式的两个特征串（用于严格断言残留 = 0）。
const BOUND_TEXT_REFLOW_RESIDUAL_RES = [
  /Math\.round\(n\/2\*Math\.sqrt\(2\)\)-Se\*2/g,
  /Math\.round\(n\/2\)-Se\*2/g,
];

/** 应用椭圆 / 菱形 bound-text reflow 补丁（幂等）。返回改写次数。 */
export function patchBoundTextReflow({ write = true } = {}) {
  const exFiles = EX_DIRS.flatMap((dir) => listJsFiles(dir));
  if (exFiles.length === 0) {
    throw new Error(`未找到 Excalidraw 产物（dist/prod）：依赖未安装？`);
  }
  let rewrites = 0;
  for (const p of exFiles) {
    let code = readFileSync(p, "utf8");
    if (!BOUND_TEXT_REFLOW_OLD.test(code)) continue;
    BOUND_TEXT_REFLOW_OLD.lastIndex = 0;
    code = code.replace(BOUND_TEXT_REFLOW_OLD, BOUND_TEXT_REFLOW_NEW);
    BOUND_TEXT_REFLOW_OLD.lastIndex = 0;
    rewrites += 1;
    if (write) writeFileSync(p, code);
  }
  return { rewrites };
}

/** 严格断言 bound-text reflow 公式已改为矩形口径（残留旧公式 = 0）。 */
export function assertBoundTextReflow() {
  const exFiles = EX_DIRS.flatMap((dir) => listJsFiles(dir));
  if (exFiles.length === 0) {
    throw new Error(`未找到 Excalidraw 产物（dist/prod）：依赖未安装？`);
  }
  let residual = 0;
  for (const p of exFiles) {
    const code = readFileSync(p, "utf8");
    for (const re of BOUND_TEXT_REFLOW_RESIDUAL_RES) {
      residual += (code.match(re) ?? []).length;
      re.lastIndex = 0;
    }
  }
  if (residual !== 0) {
    throw new Error(
      `椭圆 / 菱形 bound-text reflow 公式仍有 ${residual} 处旧实现（应为 0）`,
    );
  }
  return { residual };
}

// ── 6.1 椭圆 / 菱形 bound-text 垂直居中（excalidraw-editor-4 1.6 / A-6.1 A-6.2）
// 1.4 把 `Tt` / `Ar`（bound-text 最大宽高）改成矩形口径 `n - Se*2`，已放得下的
// 文字保持单行、容器不再被撑大。但 bound text 的锚点 `Ra`（getContainerCoords）
// 仍按椭圆 / 菱形内接矩形内缩：
//   Ra = (e) => { let t=Se, n=Se;
//     return e.type==="ellipse" && (t+=e.width/2*(1-Math.sqrt(2)/2),
//                                   n+=e.height/2*(1-Math.sqrt(2)/2)),
//            e.type==="diamond" && (t+=e.width/4, n+=e.height/4),
//            {x:e.x+t, y:e.y+n} }
// `R2`（computeBoundTextPosition）以 `r = Ra(e)` 为文字框左上角，再
// `s = r.y + (o/2 - t.height/2)`（o = Ar = height-2*padding）。对 100x50 容器：
//   椭圆锚点内缩 7.32px → 文字中心 y 比容器中心下移 7.32px；
//   菱形锚点内缩 12.5px → 下移 12.5px。
// 预览走存储的 text.x / text.y（居中），双击编辑触发 `R2` 重算 → 文字下移错位。
// 修法：`Ra` 不再对椭圆 / 菱形内缩，统一用 `{x:e.x+Se, y:e.y+Se}`（与矩形一致），
// 使文字中心 = 容器中心（偏移 0）。1.4 的 `Tt` / `Ar` 矩形口径保留：文字仍单行、
// 容器 100x50 不变。幂等：命中即替换；`assertPatched` 校验残留 = 0。
const BOUND_TEXT_ANCHOR_OLD =
  "Ra=e=>{let t=Se,n=Se;return e.type===\"ellipse\"&&(t+=e.width/2*(1-Math.sqrt(2)/2),n+=e.height/2*(1-Math.sqrt(2)/2)),e.type===\"diamond\"&&(t+=e.width/4,n+=e.height/4),{x:e.x+t,y:e.y+n}}";
const BOUND_TEXT_ANCHOR_NEW = "Ra=e=>{let t=Se,n=Se;return{x:e.x+t,y:e.y+n}}";
// 旧锚点的特征串（用于严格断言残留 = 0）。
const BOUND_TEXT_ANCHOR_RESIDUAL_RES = [
  /t\+=e\.width\/2\*\(1-Math\.sqrt\(2\)\/2\),n\+=e\.height\/2\*\(1-Math\.sqrt\(2\)\/2\)/g,
  /e\.type==="diamond"&&\(t\+=e\.width\/4,n\+=e\.height\/4\)/g,
];

/** 应用椭圆 / 菱形 bound-text 锚点补丁（幂等）。返回改写次数。 */
export function patchBoundTextAnchor({ write = true } = {}) {
  const exFiles = EX_DIRS.flatMap((dir) => listJsFiles(dir));
  if (exFiles.length === 0) {
    throw new Error(`未找到 Excalidraw 产物（dist/prod）：依赖未安装？`);
  }
  let rewrites = 0;
  for (const p of exFiles) {
    let code = readFileSync(p, "utf8");
    if (!code.includes(BOUND_TEXT_ANCHOR_OLD)) continue;
    code = code.replace(BOUND_TEXT_ANCHOR_OLD, BOUND_TEXT_ANCHOR_NEW);
    rewrites += 1;
    if (write) writeFileSync(p, code);
  }
  return { rewrites };
}

/** 严格断言 bound-text 锚点已改为矩形口径（残留旧内缩 = 0）。 */
export function assertBoundTextAnchor() {
  const exFiles = EX_DIRS.flatMap((dir) => listJsFiles(dir));
  if (exFiles.length === 0) {
    throw new Error(`未找到 Excalidraw 产物（dist/prod）：依赖未安装？`);
  }
  let residual = 0;
  for (const p of exFiles) {
    const code = readFileSync(p, "utf8");
    for (const re of BOUND_TEXT_ANCHOR_RESIDUAL_RES) {
      residual += (code.match(re) ?? []).length;
      re.lastIndex = 0;
    }
  }
  if (residual !== 0) {
    throw new Error(
      `椭圆 / 菱形 bound-text 锚点仍有 ${residual} 处旧内缩实现（应为 0）`,
    );
  }
  return { residual };
}

// ── 6.5 字体族：系统本地字体可选（excalidraw-editor-3 1.9 / A-9.1 A-9.2）
// 官方 0.18.1 把 Xiaolai（fontFamily=100）标 `fallback:!0`，字体选择器
// （index.js 的 `Ry`）按 `!serverSide && !fallback` 过滤，故小赖字体不可选；
// 且官方无本地字体枚举 / 注册通路（`register` 只认 `Ie` / `Un` 常量）。
// 修法（构建期补丁，离线零远程）：
//   a) 注入 `registerLocalFont` / `localFontCssFamily` 运行期通路：宿主把
//      `list_system_fonts` 的结果注入，官方注册表按数字 id 收录，选择器与画布
//      都能按该 id 渲染（本地字体走系统已安装字族，无网络请求）；
//   b) `ea`（fontFamily → CSS font-family 串）在查完 `Ie` 后查本地字体注册表。
// 1.3（excalidraw-editor-4）撤销 1.9 的 Xiaolai 独立可选改动：Xiaolai 回到官方
// `fallback:!0`（选择器不出现独立「小赖字体 / Xiaolai」项），手绘字体的 CJK
// 回退链 `bo(5) = [Xiaolai, Segoe UI Emoji]` 保留（官方原样）。
// 幂等：每处替换前检测补丁标记，已注入则跳过；`assertPatched` 校验残留 = 0。

const EA_OFFICIAL =
  "ea=({fontFamily:e})=>{for(let[t,n]of Object.entries(Ie))if(n===e)return`${t}${bo(n).map(r=>`, ${r}`).join(\"\")}`;return Tn}";
const EA_WITH_LOCAL =
  "ea=({fontFamily:e})=>{for(let[t,n]of Object.entries(Ie))if(n===e)return`${t}${bo(n).map(r=>`, ${r}`).join(\"\")}`;return ne.localFontCssFamily(e)||Tn}";
// 1.9 的 ea（含 Un 分支）→ 1.3 目标（去 Un 分支，保留本地字体桥）。
const EA_19 =
  "ea=({fontFamily:e})=>{let n=Object.entries(Un).find(([,t])=>t===e);if(n)return n[0];for(let[t,n]of Object.entries(Ie))if(n===e)return`${t}${bo(n).map(r=>`, ${r}`).join(\"\")}`;return ne.localFontCssFamily(e)||Tn}";

const BO_OFFICIAL =
  "bo=e=>{switch(e){case Ie.Excalifont:return[Mn,Tn];default:return[Tn]}}";
// 1.9 的 bo（含 Un.Xiaolai 分支）→ 官方原样。
const BO_19 =
  "bo=e=>{switch(e){case Ie.Excalifont:case Un.Xiaolai:return[Mn,Tn];default:return[Tn]}}";

const B7_OFFICIAL = "B7=e=>Object.keys(Ie).includes(e)?Ie[e]:Ft";
const B7_19 =
  "B7=e=>Object.keys(Ie).includes(e)?Ie[e]:Object.keys(Un).includes(e)?Un[e]:Ft";

// 运行期本地字体通路：在 `static getAllFamilies` 后追加两个静态方法。
// `registerLocalFont({id,name,localized})` 把宿主枚举的系统字体按数字 id 收录；
// `localFontCssFamily(id)` 供 `ea` 查 CSS 族名。
const LOCAL_FONT_BRIDGE_ANCHOR = "static getAllFamilies(){return Array.from(ne.registered.keys())}";
const LOCAL_FONT_BRIDGE = `${LOCAL_FONT_BRIDGE_ANCHOR}static registerLocalFont(t){let n=t.id,r=t.name,o=t.localized||r;if(!Number.isFinite(n)||n<1e3||!r)return ne.registered;let i=ne.registered.get(n);return i||ne.registered.set(n,{metadata:{metrics:{unitsPerEm:1e3,ascender:886,descender:-374,lineHeight:1.25},local:!0,name:r,localized:o},fontFaces:[]}),ne.registered}static localFontCssFamily(t){let n=ne.registered.get(t);return n?.metadata?.name||null}`;

// 选择器（index.js 的 `Ry`）：Xiaolai 显示「小赖字体 / Xiaolai」；本地字体显示
// metadata.localized（宿主注入的本地化族名）。补丁点：列表项 text 与 filter。
const PICKER_ITEM_OLD =
  'text:M[0]?.fontFace?.family??"Unknown"';
// 上一次迭代留下的带守卫形态（幂等重跑时一并收敛为无守卫形态）。
const PICKER_ITEM_GUARDED =
  'text:R.localized??(R.name!=="Xiaolai"?R.name:void 0)??M[0]?.fontFace?.family??"Unknown"';
const PICKER_ITEM_NEW =
  'text:R.localized??R.name??M[0]?.fontFace?.family??"Unknown"';

// 选择器排序（excalidraw-editor-4 1.2 / A-2.1）：官方 `Ry` 按
// `text.toLowerCase()` 升序，拉丁字族（Excalifont / Nunito / Cascadia…）排在
// 中文字族（小赖 / 苹方-简 / 宋体-简）之前。改为「含 CJK 的显示名整体在前，
// 组内仍按字典序」，并补 value 兜底使顺序稳定（同字典序时按注册表 id）。
// CJK 判定覆盖官方 `Ie` / `Un` 常量名与宿主注入的 `localized`（本地化名）。
const PICKER_SORT_OLD =
  ".sort((k,R)=>k.text.toLowerCase()>R.text.toLowerCase()?1:-1)";
const PICKER_SORT_NEW =
  '.sort((k,R)=>{const a=k.text.toLowerCase(),b=R.text.toLowerCase(),ak=/[\\u2e80-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff]/.test(a),bk=/[\\u2e80-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff]/.test(b);if(ak!==bk)return ak?-1:1;if(a>b)return 1;if(a<b)return-1;const av=k.value,bv=R.value;return av>bv?1:av<bv?-1:0})';

// 场景字族分组（excalidraw-editor-4 1.2 / A-2.1 补强）：官方把「本场景在用字族」
// 固定钉在第一组（sceneFonts），再按字典序排 availableFonts。当场景用默认
// Excalifont（fontFamily 5）时，Excalifont 是拉丁字族却被钉进 scene 组，排在
// 所有中文字族之前，违反「全部中文条目索引 < 全部英文条目索引」。
// 修法：scene 组只保留「在用且显示名含 CJK」的字族；拉丁在用字族（Excalifont /
// Nunito / Comic Shanns…）落回 available 组，按同一 CJK-first 比较器排到中文之后。
// `f`/`b` 是过滤前分组，`w`/`S` 是搜索过滤后分组，两处同口径。
const PICKER_SCENE_CJK = "[\\u2e80-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff]";
const PICKER_F_OLD = "f=Ar(()=>u.filter(k=>h.has(k.value)),[u,h])";
const PICKER_F_NEW = `f=Ar(()=>u.filter(k=>h.has(k.value)&&/${PICKER_SCENE_CJK}/.test(k.text)),[u,h])`;
const PICKER_B_OLD =
  "b=Ar(()=>u.filter(k=>!h.has(k.value)&&(c||!k.deprecated)),[u,h,c])";
const PICKER_B_NEW = `b=Ar(()=>u.filter(k=>(!h.has(k.value)||!/${PICKER_SCENE_CJK}/.test(k.text))&&(c||!k.deprecated)),[u,h,c])`;
const PICKER_W_OLD = "w=Ar(()=>x.filter(k=>h.has(k.value)),[x,h])";
const PICKER_W_NEW = `w=Ar(()=>x.filter(k=>h.has(k.value)&&/${PICKER_SCENE_CJK}/.test(k.text)),[x,h])`;
const PICKER_S_OLD = "S=Ar(()=>x.filter(k=>!h.has(k.value)),[x,h])";
const PICKER_S_NEW = `S=Ar(()=>x.filter(k=>!h.has(k.value)||!/${PICKER_SCENE_CJK}/.test(k.text)),[x,h])`;

// index.js：暴露 `registerLocalFont` 模块导出（宿主 `registerSystemFontFamilies`
// 调用）。官方字体注册表类（`br` / `Qf` / `Nn` / `ne`）未导出，故在 index.js
// 包一层模块级导出，委托给 `br.registerLocalFont`。
const INDEX_BRIDGE_ANCHOR = 'IM.displayName="Excalidraw";';
const INDEX_BRIDGE =
  'IM.displayName="Excalidraw";var __biaoyueRegisterLocalFont=(f)=>br.registerLocalFont(f);';

/** 应用字体族补丁（幂等）。返回各 pattern 命中次数。 */
export function patchFontFamilies({ write = true } = {}) {
  const exFiles = EX_DIRS.flatMap((dir) => listJsFiles(dir));
  if (exFiles.length === 0) {
    throw new Error(`未找到 Excalidraw 产物（dist/prod）：依赖未安装？`);
  }
  const report = {
    xiaolaiMeta: 0,
    ea: 0,
    bo: 0,
    b7: 0,
    localBridge: 0,
    pickerItem: 0,
    pickerSort: 0,
    pickerSceneCjk: 0,
    changedFiles: [],
  };
  for (const p of exFiles) {
    let code = readFileSync(p, "utf8");
    const before = code;

    // 1.3：Xiaolai metadata 回到官方 `fallback:!0`（撤销 1.9 独立可选）。
    if (XIAOLAI_META_SELECTABLE_PATCHED.test(code)) {
      XIAOLAI_META_SELECTABLE_PATCHED.lastIndex = 0;
      code = code.replace(XIAOLAI_META_SELECTABLE_PATCHED, XIAOLAI_META_OFFICIAL);
      XIAOLAI_META_SELECTABLE_PATCHED.lastIndex = 0;
      report.xiaolaiMeta += 1;
    }
    // 1.3：ea 去掉 1.9 的 Un 分支（保留本地字体桥）。
    if (code.includes(EA_19)) {
      code = code.replace(EA_19, EA_WITH_LOCAL);
      report.ea += 1;
    } else if (code.includes(EA_OFFICIAL) && !code.includes("ne.localFontCssFamily")) {
      code = code.replace(EA_OFFICIAL, EA_WITH_LOCAL);
      report.ea += 1;
    }
    // 1.3：bo 回到官方原样（去掉 Un.Xiaolai 分支）。
    if (code.includes(BO_19)) {
      code = code.replace(BO_19, BO_OFFICIAL);
      report.bo += 1;
    }
    // 1.3：B7 回到官方原样（去掉 Un 名称反查）。
    if (code.includes(B7_19)) {
      code = code.replace(B7_19, B7_OFFICIAL);
      report.b7 += 1;
    }
    if (code.includes(LOCAL_FONT_BRIDGE_ANCHOR) && !code.includes("registerLocalFont")) {
      code = code.replace(LOCAL_FONT_BRIDGE_ANCHOR, LOCAL_FONT_BRIDGE);
      report.localBridge += 1;
    }

    if (write && code !== before) {
      writeFileSync(p, code);
      report.changedFiles.push(path.relative(ROOT, p));
    }
  }

  // index.js：选择器列表项显示名（Xiaolai / 本地字体）+ 本地字体注册导出。
  const indexPath = path.join(EX_DIRS[0], "index.js");
  if (existsSync(indexPath)) {
    let code = readFileSync(indexPath, "utf8");
    const before = code;
    if (code.includes(PICKER_ITEM_GUARDED)) {
      code = code.replace(PICKER_ITEM_GUARDED, PICKER_ITEM_NEW);
      report.pickerItem += 1;
    } else if (code.includes(PICKER_ITEM_OLD)) {
      code = code.replace(PICKER_ITEM_OLD, PICKER_ITEM_NEW);
      report.pickerItem += 1;
    }
    if (code.includes(PICKER_SORT_OLD)) {
      code = code.replace(PICKER_SORT_OLD, PICKER_SORT_NEW);
      report.pickerSort += 1;
    }
    // 场景字族分组：拉丁在用字族不再钉在 scene 组（A-2.1）。四处同口径替换。
    for (const [oldStr, newStr] of [
      [PICKER_F_OLD, PICKER_F_NEW],
      [PICKER_B_OLD, PICKER_B_NEW],
      [PICKER_W_OLD, PICKER_W_NEW],
      [PICKER_S_OLD, PICKER_S_NEW],
    ]) {
      if (code.includes(oldStr)) {
        code = code.replace(oldStr, newStr);
        report.pickerSceneCjk += 1;
      }
    }
    if (code.includes(INDEX_BRIDGE_ANCHOR) && !code.includes("__biaoyueRegisterLocalFont")) {
      code = code.replace(INDEX_BRIDGE_ANCHOR, INDEX_BRIDGE);
      report.indexBridge = (report.indexBridge ?? 0) + 1;
    }
    // 把包装函数加进 export{...}（模块命名空间才能拿到）。
    if (code.includes("__biaoyueRegisterLocalFont") && !code.includes(" as registerLocalFont")) {
      code = code.replace("export{", "export{__biaoyueRegisterLocalFont as registerLocalFont,");
      report.indexBridgeExport = (report.indexBridgeExport ?? 0) + 1;
    }
    if (write && code !== before) {
      writeFileSync(indexPath, code);
      report.changedFiles.push(path.relative(ROOT, indexPath));
    }
  }

  return report;
}

/** 严格断言字体族补丁已就绪（残留旧实现 = 0）。 */
export function assertFontFamilies() {
  const exFiles = EX_DIRS.flatMap((dir) => listJsFiles(dir));
  if (exFiles.length === 0) {
    throw new Error(`未找到 Excalidraw 产物（dist/prod）：依赖未安装？`);
  }
  let xiaolaiOfficialMeta = 0;
  let xiaolaiSelectableResidual = 0;
  let residualEa = 0;
  let residualBo = 0;
  let residualB7 = 0;
  let bridge = 0;
  for (const p of exFiles) {
    const code = readFileSync(p, "utf8");
    // 1.3：Xiaolai metadata 必须是官方 `fallback:!0`（无 local:!0 / name / localized）。
    xiaolaiOfficialMeta += (code.match(
      /\[Un\.Xiaolai\]:\{metrics:\{[^}]*\},fallback:!0\}/g,
    ) ?? []).length;
    xiaolaiSelectableResidual += (code.match(
      /\[Un\.Xiaolai\]:\{metrics:\{[^}]*\},local:!0/g,
    ) ?? []).length;
    if (code.includes(EA_19)) residualEa += 1;
    if (code.includes(BO_19)) residualBo += 1;
    if (code.includes(B7_19)) residualB7 += 1;
    if (code.includes("registerLocalFont") && code.includes("localFontCssFamily")) {
      bridge += 1;
    }
  }
  const indexPath = path.join(EX_DIRS[0], "index.js");
  const indexCode = existsSync(indexPath)
    ? readFileSync(indexPath, "utf8")
    : "";
  const pickerPatched = indexCode.includes(PICKER_ITEM_NEW);
  const pickerSortPatched = indexCode.includes(PICKER_SORT_NEW);
  const pickerSceneCjkPatched = [
    PICKER_F_NEW,
    PICKER_B_NEW,
    PICKER_W_NEW,
    PICKER_S_NEW,
  ].every((s) => indexCode.includes(s));
  const pickerSceneCjkResidual = [
    PICKER_F_OLD,
    PICKER_B_OLD,
    PICKER_W_OLD,
    PICKER_S_OLD,
  ].reduce((n, s) => n + (indexCode.includes(s) ? 1 : 0), 0);
  const indexBridge =
    indexCode.includes("__biaoyueRegisterLocalFont") &&
    indexCode.includes(" as registerLocalFont");
  if (xiaolaiOfficialMeta !== 1 || xiaolaiSelectableResidual !== 0) {
    throw new Error(
      `Xiaolai metadata 未回到官方 fallback:!0（官方 ${xiaolaiOfficialMeta} 处 / 1.9 可选残留 ${xiaolaiSelectableResidual} 处）`,
    );
  }
  if (residualEa !== 0 || residualBo !== 0 || residualB7 !== 0) {
    throw new Error(
      `字体族映射补丁残留（ea=${residualEa} bo=${residualBo} B7=${residualB7}）`,
    );
  }
  if (bridge !== 1) {
    throw new Error(`本地字体桥未注入（registerLocalFont/localFontCssFamily=${bridge}）`);
  }
  if (!pickerPatched) {
    throw new Error(`字体选择器显示名补丁未命中（index.js）`);
  }
  if (!pickerSortPatched) {
    throw new Error(`字体选择器中文优先排序补丁未命中（index.js）`);
  }
  if (pickerSceneCjkResidual !== 0 || !pickerSceneCjkPatched) {
    throw new Error(
      `字体选择器场景字族 CJK 分组补丁未就绪（残留 ${pickerSceneCjkResidual} / 命中 ${pickerSceneCjkPatched}）`,
    );
  }
  if (!indexBridge) {
    throw new Error(`本地字体注册导出未注入（index.js registerLocalFont）`);
  }
  return {
    xiaolaiOfficialMeta,
    xiaolaiSelectableResidual,
    residualEa,
    residualBo,
    residualB7,
    bridge,
    pickerPatched,
    pickerSortPatched,
    pickerSceneCjkPatched,
    pickerSceneCjkResidual,
    indexBridge,
  };
}

// ── 7. zh-CN 语言包补齐（excalidraw-editor-3 1.3 / A-3.1 A-3.2）────────────
// 官方 0.18.1 的 zh-CN 产物（dist/prod/locales/zh-CN-LNUGB5OW.js）相对英文默认
// 词典（dist/prod/chunk-6U3AYISY.js 的 B 默认导出）缺 81 个顶层键 / 91 个含嵌套
// 键，官方 i18n 对缺失键回落英文，导致编辑态出现 "Show font picker" 等英文残留。
// 官方组件无自定义词典 prop，故在构建期把中文翻译注入 zh-CN chunk。
// 幂等：注入前检测标记键（`showFonts` 等）是否已存在，已存在则不重复注入。
const ZH_LOCALE_FILE = "zh-CN-LNUGB5OW.js";
const ZH_LOCALE_PATH = path.join(
  ROOT,
  "node_modules/@excalidraw/excalidraw/dist/prod/locales",
  ZH_LOCALE_FILE,
);

/** 已存在 section 的缺失顶层键（section -> {key: 中文}）。 */
const ZH_MISSING = {
  labels: {
    changeStroke: "更改描边颜色",
    changeBackground: "更改背景颜色",
    arrowhead_crowfoot_many: "鸦脚（多个）",
    arrowhead_crowfoot_one: "鸦脚（单个）",
    arrowhead_crowfoot_one_or_many: "鸦脚（一个或多个）",
    more_options: "更多选项",
    arrowtypes: "箭头类型",
    arrowtype_sharp: "尖箭头",
    arrowtype_round: "圆角箭头",
    arrowtype_elbowed: "弯折箭头",
    clearCanvas: "清空画布",
    toggleGrid: "切换网格",
    loadScene: "从文件加载绘图",
    showFonts: "显示字体选择器",
    theme: "主题",
    followUs: "关注我们",
    discordChat: "Discord 聊天",
    zoomToFitViewport: "缩放以适应视口",
    zoomToFitSelection: "缩放以适应选区",
    zoomToFit: "缩放以适应所有元素",
    installPWA: "在本地安装 Excalidraw（PWA）",
    autoResize: "启用文字自动调整大小",
    imageCropping: "图片裁剪",
    unCroppedDimension: "未裁剪尺寸",
    copyElementLink: "复制对象链接",
    linkToElement: "链接到对象",
    wrapSelectionInFrame: "将选区包裹进画框",
  },
  buttons: { copyLink: "复制链接", systemMode: "跟随系统" },
  errors: {
    saveLibraryError:
      "无法保存素材库到存储。请将素材库保存到本地文件，以免丢失更改。",
  },
  hints: {
    dismissSearch: "按 Escape 关闭搜索",
    arrowTool:
      "点击开始绘制多个点，拖拽绘制单条直线。再次按下 {{arrowShortcut}} 可切换箭头类型。",
    createFlowchart: "按住 CtrlOrCmd 与方向键创建流程图",
    enterCropEditor: "双击图片或按 ENTER 裁剪图片",
    leaveCropEditor: "点击图片外或按 ENTER 或 ESCAPE 完成裁剪",
  },
  helpDialog: {
    createFlowchart: "从通用元素创建流程图",
    navigateFlowchart: "浏览流程图",
    cropStart: "裁剪图片",
    cropFinish: "完成图片裁剪",
  },
  stats: {
    shapes: "形状",
    fullTitle: "画布与形状属性",
    generalStats: "常规",
    elementProperties: "形状属性",
  },
  toast: {
    copyToClipboardAsSvg:
      "已将 {{exportSelection}} 作为 SVG 复制到剪贴板\n({{exportColorScheme}})",
    elementLinkCopied: "链接已复制到剪贴板",
  },
};

/** labels 内嵌套对象（link / lineEditor）的缺失键。 */
const ZH_NESTED_LABELS = {
  link: { hint: "输入或粘贴链接", goToElement: "跳转到目标元素" },
  lineEditor: { editArrow: "编辑箭头" },
};

// ── 7.1 字体分类按钮中文提示（excalidraw-editor-4 1.4 / A-4.1 D4）──────────
// 官方文字属性面板字体分类按钮（index.js 的 `Uy`）文案取
// `g("labels.handDrawn"|"labels.normal"|"labels.code")`，无硬编码英文。
//
// 根因（G1 真机 + 运行时探针定位）：`Uy` 是**模块级静态求值**
// （`var Uy=[{text:g("labels.handDrawn"),...}]`），而官方 locale 是异步加载的
// （`$s` 里 `Ks=await import('./locales/<code>.json')`）。模块加载时 `Ks` 仍为
// 初始 `{}`，`g()` 回落 en 默认词典 → 按钮文案为 Hand-drawn / Normal / Code。
// 同面板的 `showFonts` 在**渲染时**求值（locale 已加载），故显示中文——这正是
// 「同一面板有的中文有的英文」的原因。
//
// 修法：把 en 默认词典（chunk-6U3AYISY.js 的 `labels`）这三个键一并改为中文，
// 使静态求值（回落 en）与 zh-CN locale（异步加载）两条路径都为中文；同时把
// zh-CN locale 的值纠正为工票要求口径（手绘 / 正常 / 代码）。`assertZhLocale()`
// 逐值断言两处词典，英文残留 = 0。
const ZH_FONT_CATEGORY_LABELS = {
  handDrawn: "手绘",
  normal: "正常",
  code: "代码",
};
/** 字体分类按钮提示的英文原值（用于残留断言，精确大小写取自官方 en 词典）。 */
const FONT_CATEGORY_EN_RESIDUAL = ["Hand-drawn", "Normal", "Code"];
const EN_CHUNK_FILE = "chunk-6U3AYISY.js";

/** zh-CN 文件整段缺失的 section（英文默认词典有、zh-CN 无对应变量）。 */
const ZH_MISSING_SECTIONS = {
  element: {
    rectangle: "矩形",
    diamond: "菱形",
    ellipse: "椭圆",
    arrow: "箭头",
    line: "直线",
    freedraw: "自由绘制",
    text: "文字",
    image: "图片",
    group: "分组",
    frame: "画框",
    magicframe: "线框图转代码",
    embeddable: "嵌入网页",
    selection: "选择",
    iframe: "IFrame",
  },
  elementLink: {
    title: "链接到对象",
    desc: "点击画布上的形状或粘贴链接。",
    notFound: "画布上未找到链接的对象。",
  },
  quickSearch: { placeholder: "快速搜索" },
  search: {
    title: "在画布上查找",
    noMatch: "未找到匹配项……",
    singleResult: "个结果",
    multipleResults: "个结果",
    placeholder: "在画布上查找文字……",
  },
  shareDialog: { or: "或" },
  fontList: {
    badge: { old: "旧" },
    sceneFonts: "此绘图中",
    availableFonts: "可用字体",
    empty: "未找到字体",
  },
  userList: {
    empty: "未找到用户",
    hint: {
      text: "点击用户以关注",
      followStatus: "你正在关注该用户",
      inCall: "用户正在语音通话",
      micMuted: "用户的麦克风已静音",
      isSpeaking: "用户正在说话",
    },
  },
  commandPalette: {
    title: "命令面板",
    shortcuts: { select: "选择", confirm: "确认", close: "关闭" },
    recents: "最近使用",
    search: {
      placeholder: "搜索菜单、命令，发现隐藏功能",
      noMatch: "没有匹配的命令……",
    },
    itemNotAvailable: "命令不可用……",
    shortcutHint: "命令面板请使用 {{shortcut}}",
  },
};

/** 把字符串编码为 JS 字面量：先转义反斜杠 / 引号 / 换行，再把非 ASCII → \uXXXX。 */
function zhEscape(value) {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (ch === "\\") out += "\\\\";
    else if (ch === '"') out += '\\"';
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 128) out += ch;
    else out += "\\u" + code.toString(16).toUpperCase().padStart(4, "0");
  }
  return out;
}

function zhString(value) {
  return `"${zhEscape(value)}"`;
}

/** 把嵌套对象（值为字符串或更深一层对象）编码为 JS 对象字面量。 */
function zhObject(value) {
  const parts = Object.entries(value).map(([k, v]) => {
    const val = typeof v === "string" ? zhString(v) : zhObject(v);
    return `${k}:${val}`;
  });
  return `{${parts.join(",")}}`;
}

/** 在 `var <name>={` 的对象字面量闭合 `}` 前追加键值（幂等由调用方保证）。 */
function appendToObjLiteral(code, varName, addition) {
  const decl = new RegExp(`(?<![\\w$.])${varName}=\\{`);
  const match = decl.exec(code);
  if (!match) {
    throw new Error(`zh-CN 补丁：未找到 ${varName}={ 声明`);
  }
  const start = code.indexOf("{", match.index);
  let depth = 0;
  let end = -1;
  for (let i = start; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) throw new Error(`zh-CN 补丁：${varName} 对象未闭合`);
  return code.slice(0, end) + addition + code.slice(end);
}

/**
 * 应用 en 默认词典字体分类按钮提示补丁（幂等）。
 *
 * 官方 `Uy`（字体分类按钮数组）在模块级静态求值 `g("labels.handDrawn")`，
 * 而 locale 异步加载，故模块加载时 `Ks={}` → 回落 en 默认词典。把 en 词典
 * （chunk-6U3AYISY.js）的这三个键改为中文，静态求值路径即为中文。
 * 值已为中文则不改写。
 */
export function patchEnFontCategoryLabels({ write = true } = {}) {
  const p = path.join(
    ROOT,
    "node_modules/@excalidraw/excalidraw/dist/prod",
    EN_CHUNK_FILE,
  );
  if (!existsSync(p)) {
    throw new Error(`en 默认词典不存在：${p}`);
  }
  let code = readFileSync(p, "utf8");
  const before = code;
  for (const [key, value] of Object.entries(ZH_FONT_CATEGORY_LABELS)) {
    const re = new RegExp(`(?<![\\w$.])${key}:"((?:[^"\\\\]|\\\\.)*)"`);
    const m = re.exec(code);
    if (!m) continue;
    let decoded;
    try {
      decoded = JSON.parse(`"${m[1]}"`);
    } catch {
      decoded = m[1];
    }
    if (decoded !== value) {
      code = code.replace(re, `${key}:${zhString(value)}`);
    }
  }
  if (write && code !== before) writeFileSync(p, code);
  return code !== before;
}

/**
 * 应用 zh-CN 语言包补丁（幂等）。返回是否改写。
 * 已注入（`showFonts` 已存在）→ 直接返回 false。
 */
export function patchZhLocale({ write = true } = {}) {
  if (!existsSync(ZH_LOCALE_PATH)) {
    throw new Error(`zh-CN 语言包不存在：${ZH_LOCALE_PATH}`);
  }
  const code = readFileSync(ZH_LOCALE_PATH, "utf8");

  let out = code;

  // 0) 字体分类按钮提示键（excalidraw-editor-4 1.4 / A-4.1 D4）：
  //    官方 zh-CN 已含 handDrawn / normal / code，但值为「手写 / 普通 / 代码」，
  //    与工票要求的「手绘 / 正常 / 代码」不一致（用户反馈「提示还是英文」的
  //    根因是这组键未纳入补丁断言，值漂移不会被 --check 捕获）。此处把值纠正为
  //    工票要求中文；缺失时补齐。幂等：值已正确则不改写。
  //    独立于下方 `showFonts` 幂等标记：1.3 已注入过的语言包也要能纠正这组值。
  for (const [key, value] of Object.entries(ZH_FONT_CATEGORY_LABELS)) {
    const re = new RegExp(`(?<![\\w$.])${key}:"((?:[^"\\\\]|\\\\.)*)"`);
    const m = re.exec(out);
    if (!m) {
      out = appendToObjLiteral(out, "t", `,${key}:${zhString(value)}`);
      continue;
    }
    let decoded;
    try {
      decoded = JSON.parse(`"${m[1]}"`);
    } catch {
      decoded = m[1];
    }
    if (decoded !== value) {
      out = out.replace(re, `${key}:${zhString(value)}`);
    }
  }

  // 幂等标记：labels.showFonts 已注入则视为 1.3 补丁已完成，跳过后续注入。
  if (code.includes("showFonts:")) {
    if (write && out !== code) writeFileSync(ZH_LOCALE_PATH, out);
    return out !== code;
  }

  // 1) labels 内嵌套 link / lineEditor
  for (const [key, mapping] of Object.entries(ZH_NESTED_LABELS)) {
    const re = new RegExp(`(?<![\\w$])${key}:\\{`);
    const m = re.exec(out);
    if (!m) throw new Error(`zh-CN 补丁：未找到 labels.${key}:{`);
    const start = out.indexOf("{", m.index);
    let depth = 0;
    let end = -1;
    for (let i = start; i < out.length; i += 1) {
      const ch = out[i];
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) throw new Error(`zh-CN 补丁：labels.${key} 未闭合`);
    const addition = "," + Object.entries(mapping)
      .map(([k, v]) => `${k}:${zhString(v)}`)
      .join(",");
    out = out.slice(0, end) + addition + out.slice(end);
  }

  // 2) labels 顶层追加（锚点：labels 对象以 prompt:"Prompt"} 收尾）
  const labelsTail = 'prompt:"Prompt"},a={';
  if (!out.includes(labelsTail)) {
    throw new Error("zh-CN 补丁：labels 收尾锚点 prompt:\"Prompt\"},a={ 未找到");
  }
  const labelsAddition = "," + Object.entries(ZH_MISSING.labels)
    .map(([k, v]) => `${k}:${zhString(v)}`)
    .join(",");
  out = out.replace(labelsTail, `prompt:"Prompt"${labelsAddition}},a={`);

  // 3) 其它已存在 section 追加（按 zh 默认导出 F 映射的变量定位）
  const fMap = zhParseMap(out, "F");
  for (const key of [
    "buttons",
    "errors",
    "hints",
    "helpDialog",
    "stats",
    "toast",
  ]) {
    const varName = fMap[key];
    if (!varName) throw new Error(`zh-CN 补丁：F 映射缺 ${key}`);
    const addition = "," + Object.entries(ZH_MISSING[key])
      .map(([k, v]) => `${k}:${zhString(v)}`)
      .join(",");
    out = appendToObjLiteral(out, varName, addition);
  }

  // 4) 整段缺失 section 注入 F 映射（F={labels:t,...}）
  const sectionsAddition = Object.entries(ZH_MISSING_SECTIONS)
    .map(([k, v]) => `${k}:${zhObject(v)}`)
    .join(",");
  const fAnchor = "F={labels:t,";
  if (!out.includes(fAnchor)) {
    throw new Error("zh-CN 补丁：F={labels:t, 锚点未找到");
  }
  out = out.replace(fAnchor, `F={labels:t,${sectionsAddition},`);

  // 5) fontList 需作为**命名导出**（英文默认 `G as fontList`）：官方 `g()` 用
  //    `Ks.fontList.sceneFonts` 查表，中文 chunk 原先只在默认导出 F 映射里内联，
  //    命名导出缺 `fontList` → 运行时回落英文（字体选择器分组标题英文）。
  //    把内联 fontList 提取为 `var G={...};` 并补 `G as fontList` 导出。
  const fontListInline =
    /fontList:\{badge:\{old:"[^"]*"\},sceneFonts:"[^"]*",availableFonts:"[^"]*",empty:"[^"]*"\}/;
  const fontListMatch = out.match(fontListInline);
  if (!fontListMatch) {
    throw new Error("zh-CN 补丁：未找到内联 fontList 对象");
  }
  const fontListLiteral = fontListMatch[0].replace(/^fontList:/, "");
  out = out.replace(fontListInline, "fontList:G");
  // F 与 t / a / o 等同属一个 `var t={...},F={...}` 声明链，故把 G 作为同一
  // var 链的新变量插入（`var t={...},G={...},F={...}`），不能另起语句。
  out = out.replace(
    "F={labels:t,",
    `G=${fontListLiteral},F={labels:t,`,
  );
  if (!out.includes(" as fontList")) {
    out = out.replace("export{", "export{G as fontList,");
  }

  if (write) writeFileSync(ZH_LOCALE_PATH, out);
  return true;
}

/** 解析 `X={k:v,...}` 顶层映射（值可能为变量名或内联对象字面量）。 */
function zhParseMap(code, varName) {
  const re = new RegExp(`(?<![\\w$.])${varName}=\\{`);
  const m = re.exec(code);
  if (!m) throw new Error(`zh-CN 补丁：未找到 ${varName}={`);
  const start = code.indexOf("{", m.index);
  let depth = 0;
  let end = -1;
  for (let i = start; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) throw new Error(`zh-CN 补丁：${varName} 未闭合`);
  const body = code.slice(start + 1, end);
  const map = {};
  let cur = "";
  let d = 0;
  let inStr = false;
  let esc = false;
  const parts = [];
  for (const ch of body) {
    if (inStr) {
      cur += ch;
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      cur += ch;
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(") d += 1;
    else if (ch === "}" || ch === "]" || ch === ")") d -= 1;
    if (ch === "," && d === 0) {
      parts.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur);
  for (const part of parts) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    map[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return map;
}

/**
 * 严格断言 zh-CN 语言包已补齐（不改写，只读校验）。
 * 逐 section 对比英文默认词典（chunk 的 B 映射）与 zh-CN（F 映射），
 * 缺失键数必须为 0，否则抛错。
 */
export function assertZhLocale() {
  if (!existsSync(ZH_LOCALE_PATH)) {
    throw new Error(`zh-CN 语言包不存在：${ZH_LOCALE_PATH}`);
  }
  const zhCode = readFileSync(ZH_LOCALE_PATH, "utf8");
  const chunkPath = path.join(
    ROOT,
    "node_modules/@excalidraw/excalidraw/dist/prod/chunk-6U3AYISY.js",
  );
  const enCode = readFileSync(chunkPath, "utf8");

  const enObjs = zhCollectObjects(enCode);
  const enMap = zhParseMap(enCode, "B");
  const zhObjs = zhCollectObjects(zhCode);
  const zhMap = zhParseMap(zhCode, "F");

  let missing = 0;
  const missingKeys = [];
  for (const [section, enVar] of Object.entries(enMap)) {
    const enFlat = zhFlat(enObjs[enVar]);
    const zhValue = zhMap[section];
    const zhFlatMap = zhValue
      ? zhValue.startsWith("{")
        ? zhFlatLiteral(zhValue)
        : zhFlat(zhObjs[zhValue])
      : {};
    for (const key of Object.keys(enFlat)) {
      if (!(key in zhFlatMap)) {
        missing += 1;
        if (missingKeys.length < 20) missingKeys.push(`${section}.${key}`);
      }
    }
  }
  if (missing !== 0) {
    throw new Error(
      `zh-CN 语言包仍有 ${missing} 个缺失键（示例：${missingKeys.join(", ")}）`,
    );
  }

  // 字体分类按钮中文提示（excalidraw-editor-4 1.4 / A-4.1 D4）：
  // 逐值断言 labels.handDrawn / normal / code 为中文，且英文原值残留 = 0。
  const zhLabels = zhFlat(zhObjs[zhMap.labels] ?? "{}");
  let fontCategoryResidual = 0;
  const fontCategoryWrong = [];
  for (const [key, expected] of Object.entries(ZH_FONT_CATEGORY_LABELS)) {
    const actual = zhLabels[key];
    if (actual === undefined) {
      fontCategoryWrong.push(`${key}=缺失`);
      continue;
    }
    // actual 是原始字面量（含引号 / \u 转义），解码后与期望中文比对。
    let decoded;
    try {
      decoded = JSON.parse(actual);
    } catch {
      decoded = actual;
    }
    if (decoded !== expected) {
      fontCategoryWrong.push(`${key}=${decoded}(期望 ${expected})`);
    }
  }
  // 英文残留按「值」精确匹配（`code:"Code"` 形态），避免 `convertToCode` /
  // `hexCode` 等键名子串误报。
  for (const [key, en] of Object.entries({
    handDrawn: "Hand-drawn",
    normal: "Normal",
    code: "Code",
  })) {
    const re = new RegExp(`${key}:"${en}"`, "g");
    fontCategoryResidual += (zhCode.match(re) ?? []).length;
  }
  if (fontCategoryWrong.length > 0 || fontCategoryResidual !== 0) {
    throw new Error(
      `zh-CN 字体分类按钮提示未就绪（值不符 ${fontCategoryWrong.join(", ") || "无"}；` +
        `英文残留 ${fontCategoryResidual} 处，应为 0）`,
    );
  }

  // en 默认词典（chunk-6U3AYISY.js）：`Uy` 模块级静态求值回落 en，故也必须为中文。
  const enLabels = zhFlat(enObjs[enMap.labels] ?? "{}");
  const enWrong = [];
  for (const [key, expected] of Object.entries(ZH_FONT_CATEGORY_LABELS)) {
    const actual = enLabels[key];
    if (actual === undefined) {
      enWrong.push(`${key}=缺失`);
      continue;
    }
    let decoded;
    try {
      decoded = JSON.parse(actual);
    } catch {
      decoded = actual;
    }
    if (decoded !== expected) {
      enWrong.push(`${key}=${decoded}(期望 ${expected})`);
    }
  }
  if (enWrong.length > 0) {
    throw new Error(
      `en 默认词典字体分类按钮提示未就绪（${enWrong.join(", ")}）`,
    );
  }
  return { missing, fontCategoryResidual, enFontCategoryOk: enWrong.length === 0 };
}

/** 收集 `X={...}` 顶层对象字面量（X 为单标识符）。 */
function zhCollectObjects(code) {
  const objs = {};
  const re = /(?<![\w$.])([A-Za-z_$][\w$]*)=\{/g;
  let m;
  while ((m = re.exec(code)) !== null) {
    const start = code.indexOf("{", m.index);
    let depth = 0;
    let end = -1;
    for (let i = start; i < code.length; i += 1) {
      const ch = code[i];
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end >= 0) objs[m[1]] = code.slice(start, end + 1);
  }
  return objs;
}

/** 把对象字面量（含嵌套）展开为 `key` / `key.sub` 扁平映射，值为原始字面量。 */
function zhFlat(literal) {
  const out = {};
  const body = literal.slice(1, -1);
  for (const [k, v] of zhParseEntries(body)) {
    if (v.startsWith("{")) {
      for (const [sk, sv] of Object.entries(zhFlat(v))) {
        out[`${k}.${sk}`] = sv;
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

function zhFlatLiteral(literal) {
  return zhFlat(literal);
}

/** 解析对象 body 的顶层键值对（值保留原始字面量）。 */
function zhParseEntries(body) {
  const parts = [];
  let cur = "";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (const ch of body) {
    if (inStr) {
      cur += ch;
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      cur += ch;
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(") depth += 1;
    else if (ch === "}" || ch === "]" || ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur);
  const entries = [];
  for (const part of parts) {
    const m = /^\s*([A-Za-z_$][\w$]*):(.*)$/s.exec(part);
    if (m) entries.push([m[1], m[2]]);
  }
  return entries;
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
    xiaolaiFontRestored: 0,
    cdnFallbacks: 0,
    localMetadataPatched: 0,
    evalFreeApplied: [],
    picaWorkerRewrites: 0,
    ibrWorkerRewrites: 0,
    boundTextReflowRewrites: 0,
    boundTextAnchorRewrites: 0,
    zhLocalePatched: false,
    enFontCategoryPatched: false,
    fontFamilies: null,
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

    // 1.3：Xiaolai URL 从 `local:Xiaolai` 还原为官方 `./fonts/Xiaolai/<file>`
    //（按官方声明序逐片对应；见 listXiaolaiFontFiles）。
    if (XIAOLAI_LOCAL_STRING.test(code)) {
      XIAOLAI_LOCAL_STRING.lastIndex = 0;
      let index = 0;
      code = code.replace(XIAOLAI_LOCAL_STRING, () => {
        const file = XIAOLAI_FONT_FILES[index];
        index += 1;
        return JSON.stringify(`./fonts/Xiaolai/${file}`);
      });
      XIAOLAI_LOCAL_STRING.lastIndex = 0;
      if (index !== XIAOLAI_FONT_FILES.length) {
        throw new Error(
          `Xiaolai 字体片数不匹配：产物含 ${index} 处 local:Xiaolai，打包 ${XIAOLAI_FONT_FILES.length} 片`,
        );
      }
      report.xiaolaiFontRestored = index;
    }

    const beforeMeta = code;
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

    // 椭圆 / 菱形 bound-text reflow 公式（excalidraw-editor-3 1.4）。
    if (BOUND_TEXT_REFLOW_OLD.test(code)) {
      BOUND_TEXT_REFLOW_OLD.lastIndex = 0;
      code = code.replace(BOUND_TEXT_REFLOW_OLD, BOUND_TEXT_REFLOW_NEW);
      BOUND_TEXT_REFLOW_OLD.lastIndex = 0;
      report.boundTextReflowRewrites += 1;
    }

    // 椭圆 / 菱形 bound-text 锚点垂直居中（excalidraw-editor-4 1.6）。
    if (code.includes(BOUND_TEXT_ANCHOR_OLD)) {
      code = code.replace(BOUND_TEXT_ANCHOR_OLD, BOUND_TEXT_ANCHOR_NEW);
      report.boundTextAnchorRewrites += 1;
    }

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

  // 字体族：小赖字体可选 + 本地字体注册通路（excalidraw-editor-3 1.9）。
  report.fontFamilies = patchFontFamilies({ write });

  // 字体分类按钮提示：en 默认词典（Uy 静态求值回落）+ zh-CN locale（异步加载）。
  report.enFontCategoryPatched = patchEnFontCategoryLabels({ write });
  report.zhLocalePatched = patchZhLocale({ write });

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
  let xiaolaiFontRefs = 0;
  let cdnFallbackResidual = 0;
  let residualEvalFiles = 0;
  let xiaolaiMetaOfficial = 0;
  let xiaolaiMetaLocal = 0;
  let liberationMetaLocal = 0;
  for (const p of exFiles) {
    const code = readFileSync(p, "utf8");
    localFontRefs += (code.match(LOCAL_FONT_STRING) ?? []).length;
    skippedFontRefs += (code.match(FONT_STRING) ?? []).filter((m) =>
      SKIPPED_FONT_FAMILIES.has(m),
    ).length;
    // 1.3：Xiaolai 209 片 URL 已还原为官方 `./fonts/Xiaolai/<file>`。
    xiaolaiFontRefs += (code.match(/\.\/fonts\/Xiaolai\//g) ?? []).length;
    // Xiaolai metadata 回到官方 `fallback:!0`（无 local:!0）。
    xiaolaiMetaOfficial += (
      code.match(/\[Un\.Xiaolai\]:\{metrics:\{[^}]*\},fallback:!0\}/g) ?? []
    ).length;
    xiaolaiMetaLocal += (
      code.match(/\[Un\.Xiaolai\]:\{metrics:\{[^}]*\},local:!0/g) ?? []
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
  // 1.3：Xiaolai metadata 官方 fallback:!0 恰 1 处，且无 1.9 的 local:!0 残留。
  if (xiaolaiMetaOfficial !== 1 || xiaolaiMetaLocal !== 0) {
    fail(
      `Xiaolai metadata 未回到官方 fallback:!0（官方 ${xiaolaiMetaOfficial} / local 残留 ${xiaolaiMetaLocal}）`,
    );
  }
  if (liberationMetaLocal !== 1) {
    fail(`Liberation metadata 缺 local:!0（${liberationMetaLocal} 处，应为 1）`);
  }

  // prod 产物：`local:` 引用仅 Liberation 1 处（Xiaolai 已还原为官方 URL）。
  if (localFontRefs !== 1) {
    fail(`local: 字体引用数 ${localFontRefs} ≠ 1（仅 Liberation）`);
  }
  // Xiaolai 209 片 URL 还原（dev 走 vite alias 同用 prod）。
  if (xiaolaiFontRefs !== XIAOLAI_FONT_FILES.length) {
    fail(
      `Xiaolai 字体 URL 数 ${xiaolaiFontRefs} ≠ ${XIAOLAI_FONT_FILES.length}（打包片数）`,
    );
  }
  if (skippedFontRefs !== 0) {
    fail(`仍有 ${skippedFontRefs} 处 Liberation 字面量未改写`);
  }
  if (cdnFallbackResidual !== 0) {
    fail(`仍有 ${cdnFallbackResidual} 处 CDN 字体回退未移除`);
  }
  if (residualEvalFiles !== 0) {
    fail(`仍有 ${residualEvalFiles} 个 Excalidraw 产物含 eval/Function 模式`);
  }

  // 椭圆 / 菱形 bound-text reflow 公式：旧实现残留 = 0（excalidraw-editor-3 1.4）。
  assertBoundTextReflow();

  // 椭圆 / 菱形 bound-text 锚点：旧内缩残留 = 0（excalidraw-editor-4 1.6）。
  assertBoundTextAnchor();

  // 字体族：小赖字体可选 + 本地字体桥（excalidraw-editor-3 1.9）。
  assertFontFamilies();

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

  // zh-CN 语言包：缺失键必须为 0（excalidraw-editor-3 1.3）；
  // 字体分类按钮提示中文、英文残留 = 0（excalidraw-editor-4 1.4）。
  const zhLocale = assertZhLocale();

  return {
    version,
    localFontRefs,
    xiaolaiFontRefs,
    cdnFallbackResidual,
    residualEvalFiles,
    dataWorkerResidual,
    blobWorkerRefs,
    xiaolaiMetaOfficial,
    xiaolaiMetaLocal,
    liberationMetaLocal,
    boundTextReflowResidual: 0,
    boundTextAnchorResidual: 0,
    zhLocaleMissing: zhLocale.missing,
    fontCategoryResidual: zhLocale.fontCategoryResidual,
    enFontCategoryOk: zhLocale.enFontCategoryOk,
  };
}

/** CLI：`node scripts/excalidraw-patches.mjs [--check]` */
export function main(argv = process.argv.slice(2)) {
  const checkOnly = argv.includes("--check");
  if (checkOnly) {
    const report = assertPatched();
    console.log(
      `[excalidraw-patches] check OK（${EXCALIDRAW_VERSION}）：` +
        `local 字体 ${report.localFontRefs} / Xiaolai 字体 ${report.xiaolaiFontRefs} / ` +
        `CDN 残留 ${report.cdnFallbackResidual} / ` +
        `eval 残留 ${report.residualEvalFiles} / data-worker 残留 ${report.dataWorkerResidual} / ` +
        `blob-worker ${report.blobWorkerRefs} / Xiaolai metadata 官方 ${report.xiaolaiMetaOfficial} / ` +
        `Liberation local:!0 ${report.liberationMetaLocal} / ` +
        `bound-text reflow 残留 ${report.boundTextReflowResidual} / ` +
        `bound-text 锚点残留 ${report.boundTextAnchorResidual} / ` +
        `zh-CN 缺失键 ${report.zhLocaleMissing} / ` +
        `字体分类按钮中文提示就绪（zh-CN 英文残留 ${report.fontCategoryResidual} + en 词典 ${report.enFontCategoryOk ? "就绪" : "未就绪"}） / ` +
      `本地字体桥就绪 + 选择器中文优先排序就绪 + 场景字族 CJK 分组就绪`,
    );
    return report;
  }
  const report = applyPatches({ write: true });
  console.log(
    `[excalidraw-patches] 已应用（${report.version}）：` +
      `字体 ${report.fontRewrites} / Xiaolai 还原 ${report.xiaolaiFontRestored} / ` +
      `CDN ${report.cdnFallbacks} / ` +
      `eval-free ${report.evalFreeApplied.length} / ` +
      `pica ${report.picaWorkerRewrites} / ibr ${report.ibrWorkerRewrites} / ` +
      `bound-text reflow ${report.boundTextReflowRewrites} / ` +
      `bound-text 锚点 ${report.boundTextAnchorRewrites} / ` +
      `字体族 ${report.fontFamilies.xiaolaiMeta}/${report.fontFamilies.ea}/` +
      `${report.fontFamilies.bo}/${report.fontFamilies.b7}/${report.fontFamilies.localBridge}/` +
      `${report.fontFamilies.pickerItem}/${report.fontFamilies.pickerSort}/` +
      `${report.fontFamilies.pickerSceneCjk} / ` +
      `zh-CN 语言包 ${report.zhLocalePatched ? "已补齐" : "已就绪"} / ` +
      `en 词典字体分类 ${report.enFontCategoryPatched ? "已纠正" : "已就绪"}；` +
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
