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
 * 应用 zh-CN 语言包补丁（幂等）。返回是否改写。
 * 已注入（`showFonts` 已存在）→ 直接返回 false。
 */
export function patchZhLocale({ write = true } = {}) {
  if (!existsSync(ZH_LOCALE_PATH)) {
    throw new Error(`zh-CN 语言包不存在：${ZH_LOCALE_PATH}`);
  }
  const code = readFileSync(ZH_LOCALE_PATH, "utf8");
  // 幂等标记：labels.showFonts 已注入则视为已打补丁。
  if (code.includes("showFonts:")) return false;

  let out = code;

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
  return { missing };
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
    cdnFallbacks: 0,
    localMetadataPatched: 0,
    evalFreeApplied: [],
    picaWorkerRewrites: 0,
    ibrWorkerRewrites: 0,
    boundTextReflowRewrites: 0,
    zhLocalePatched: false,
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

    // 椭圆 / 菱形 bound-text reflow 公式（excalidraw-editor-3 1.4）。
    if (BOUND_TEXT_REFLOW_OLD.test(code)) {
      BOUND_TEXT_REFLOW_OLD.lastIndex = 0;
      code = code.replace(BOUND_TEXT_REFLOW_OLD, BOUND_TEXT_REFLOW_NEW);
      BOUND_TEXT_REFLOW_OLD.lastIndex = 0;
      report.boundTextReflowRewrites += 1;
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

  // zh-CN 语言包补齐（excalidraw-editor-3 1.3）。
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

  // 椭圆 / 菱形 bound-text reflow 公式：旧实现残留 = 0（excalidraw-editor-3 1.4）。
  assertBoundTextReflow();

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

  // zh-CN 语言包：缺失键必须为 0（excalidraw-editor-3 1.3）。
  assertZhLocale();

  return {
    version,
    localFontRefs,
    cdnFallbackResidual,
    residualEvalFiles,
    dataWorkerResidual,
    blobWorkerRefs,
    xiaolaiMetaLocal,
    liberationMetaLocal,
    boundTextReflowResidual: 0,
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
        `blob-worker ${report.blobWorkerRefs} / 跳过字族 local:!0 ${report.xiaolaiMetaLocal}+${report.liberationMetaLocal} / ` +
        `bound-text reflow 残留 ${report.boundTextReflowResidual} / zh-CN 缺失键 0`,
    );
    return report;
  }
  const report = applyPatches({ write: true });
  console.log(
    `[excalidraw-patches] 已应用（${report.version}）：` +
      `字体 ${report.fontRewrites} / CDN ${report.cdnFallbacks} / ` +
      `eval-free ${report.evalFreeApplied.length} / ` +
      `pica ${report.picaWorkerRewrites} / ibr ${report.ibrWorkerRewrites} / ` +
      `bound-text reflow ${report.boundTextReflowRewrites} / ` +
      `zh-CN 语言包 ${report.zhLocalePatched ? "已补齐" : "已就绪"}；` +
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
