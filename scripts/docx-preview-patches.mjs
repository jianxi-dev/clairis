/**
 * `docx-preview@0.4.1` 构建期补丁（docx-large-doc-usability T2 / #3393 / #3374）。
 *
 * 动机：`renderAsync` 每片都重跑 `renderDefaultStyle` / `renderTheme` /
 * `renderStyles` / `renderNumbering` / `renderFontTable`，重新生成 ~190KB CSS
 * （含 styles/numbering/theme 的样式串与编号图片 data URL）。片 1+ 的样式写进
 * detached host，WebKit 从不解析，纯浪费；#3374 P0 实测每次挂载 ~13–14MB 瞬态
 * 分配，CSS 重生成是「每次渲染固定成本」主分量。
 *
 * 补丁给 `HtmlRenderer.render` 增加 `cachedStylesHtml` 选项（纯 CSS 文本）：
 * - 提供时跳过上述 5 个 CSS 生成方法，改为注入单个 `<style>${cachedStylesHtml}</style>`；
 * - 仍保留 `processStyles`（构建 `styleMap`，正文 `findStyle` / 分节 pageBreak 依赖）
 *   与 `prodessNumberings`（写 `styleMap` 的 numbering level，正文编号类名依赖），
 *   故正文渲染（编号 / 表格 / 图片 / 分节）与片 0 完全一致；
 * - 调用方（`src/lib/docxRender.ts`）片 0 渲染后快照 styleContainer 的 `<style>`
 *   文本，片 1+ 传入该快照。
 *
 * 幂等：命中旧实现才改写；`--check` 只校验不改写（供 vite 插件与 CI 断言）。
 * 严格：版本锁 0.4.1，pattern 缺失 / 部分应用 / 上游漂移 → 抛错退出非 0。
 *
 * 共享 node_modules 注意：`node_modules` 是指向共享 checkout 的 symlink，本补丁
 * 直接改写 `node_modules/docx-preview/dist/docx-preview.mjs`，对所有共用该 symlink
 * 的 worktree 生效（与 `scripts/excalidraw-patches.mjs` 同一模式）。补丁幂等且版本
 * 锁死，其他 worktree 重跑 `predev` / `postinstall` 会得到同一结果。
 *
 * ── #3464 分块渲染（docx-large-doc-usability T3）─────────────────────────────
 * 真机探针：首片挂载 `syncMs` 93–183ms（docx-preview 同步渲染 + sanitize/enhance/
 * anchors）+ `layoutMs` 32–69ms；缓存命中仅 3–24ms。根因是 `renderSections` →
 * `renderElements` 用 `elems.flatMap(e => this.renderElement(e))` 一次性同步
 * flatMap 整片 ~70 个顶层块，形成 100–180ms 长任务，阻塞滚动 / 绘制 / 输入。
 *
 * 补丁把 `renderSections` 改 async，并把循环里的 `this.renderElements(sect.elements,
 * contentElement)` 换成 `await this.renderElementsChunked(sect.elements, contentElement)`：
 * 逐块调用 `renderElement`（语义与原 flatMap 完全一致：数组拍平、null 跳过、
 * `into` 存在时 `isString(c) ? document.createTextNode(c) : c` 追加），累计同步
 * 工作超过 ~12ms 时在顶层块之间让出主线程（优先 `scheduler.yield()`，回退
 * `setTimeout(0)`）。让出点只在顶层块之间，故 `currentFootnoteIds` / `currentPart`
 * 等状态一致；渲染由 DocxViewer 的 renderChain 串行化，无并发交错。docx-preview
 * 构建的是 detached 节点、`renderAsync` 最后统一 append，让出不影响版面（占位
 * 「加载中…」仍覆盖渲染时长）。
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "..");

const DOCX_PREVIEW_VERSION = "0.4.1";
const DIST_FILE = path.join(
  ROOT,
  "node_modules/docx-preview/dist/docx-preview.mjs",
);
const TYPES_FILE = path.join(
  ROOT,
  "node_modules/docx-preview/dist/docx-preview.d.ts",
);

/** 版本锁：非 0.4.1 直接失败（pattern 未验证）。 */
function assertVersion() {
  const pkgPath = path.join(ROOT, "node_modules/docx-preview/package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (pkg.version !== DOCX_PREVIEW_VERSION) {
    throw new Error(
      `docx-preview 版本不是 ${DOCX_PREVIEW_VERSION}（实际 ${pkg.version}）：补丁 pattern 未验证，构建终止`,
    );
  }
  return pkg.version;
}

// ── 补丁点：HtmlRenderer.render 的样式生成段 ────────────────────────────────
// 旧实现（0.4.1 dist 行 2938-2948 + 2960-2961）：无条件重跑 5 个 CSS 生成方法。
// 新实现：`cachedStylesHtml` 为真值时跳过它们，注入调用方提供的纯 CSS 文本；
// 否则保持原行为（片 0 / 回退全量路径）。
const OLD_BLOCK = `        const result = [...this.renderDefaultStyle()];
        if (document.themePart) {
            result.push(...this.renderTheme(document.themePart));
        }
        if (document.stylesPart != null) {
            this.styleMap = this.processStyles(document.stylesPart.styles);
            result.push(...this.renderStyles(document.stylesPart.styles));
        }
        if (document.numberingPart) {
            this.prodessNumberings(document.numberingPart.domNumberings);
            result.push(...await this.renderNumbering(document.numberingPart.domNumberings));
        }`;

const NEW_BLOCK = `        const result = [];
        if (options.cachedStylesHtml) {
            // #3393 T2：复用片 0 样式快照，跳过 renderDefaultStyle / renderTheme /
            // renderStyles / renderNumbering / renderFontTable 的 CSS 重生成。
            // 仍构建 styleMap（findStyle / 分节 pageBreak）与处理编号 level
            // （正文编号类名），保证正文渲染与片 0 一致。
            if (document.stylesPart != null) {
                this.styleMap = this.processStyles(document.stylesPart.styles);
            }
            if (document.numberingPart) {
                this.prodessNumberings(document.numberingPart.domNumberings);
            }
            result.push(this.h({ tagName: "style", children: [options.cachedStylesHtml] }));
        }
        else {
            result.push(...this.renderDefaultStyle());
            if (document.themePart) {
                result.push(...this.renderTheme(document.themePart));
            }
            if (document.stylesPart != null) {
                this.styleMap = this.processStyles(document.stylesPart.styles);
                result.push(...this.renderStyles(document.stylesPart.styles));
            }
            if (document.numberingPart) {
                this.prodessNumberings(document.numberingPart.domNumberings);
                result.push(...await this.renderNumbering(document.numberingPart.domNumberings));
            }
        }`;

// 字体表（renderFontTable）在旧实现里独立于上面 5 块（`!options.ignoreFonts`）。
// 缓存路径也必须跳过它（否则仍会重生成 @font-face，虽然 ignoreFonts:true 时已跳过，
// 但缓存路径应显式一致）；非缓存路径保持原样。
const OLD_FONT = `        if (!options.ignoreFonts && document.fontTablePart)
            result.push(...await this.renderFontTable(document.fontTablePart));`;
const NEW_FONT = `        if (!options.cachedStylesHtml && !options.ignoreFonts && document.fontTablePart)
            result.push(...await this.renderFontTable(document.fontTablePart));`;

const PATCH_MARKER = "options.cachedStylesHtml";

// ── 补丁点：#3464 分块渲染 ──────────────────────────────────────────────────
// 旧实现（0.4.1 dist 行 2977）：`render()` 同步调用 `renderSections`。
// 新实现：`await` 它（renderSections 变 async）。
const OLD_RENDER_SECTIONS = `        var sectionElements = this.renderSections(document.documentPart.body);`;
const NEW_RENDER_SECTIONS = `        // #3464：renderSections 改 async（分块让出主线程），这里 await。
        var sectionElements = await this.renderSections(document.documentPart.body);`;

// 旧实现（0.4.1 dist 行 3144）：`renderSections(document)` 同步。
const OLD_RENDER_SECTIONS_SIG = `    renderSections(document) {`;
const NEW_RENDER_SECTIONS_SIG = `    async renderSections(document) {`;

// 旧实现（0.4.1 dist 行 3158）：整片顶层块一次同步 flatMap。
const OLD_RENDER_ELEMENTS_CALL = `                this.renderElements(sect.elements, contentElement);`;
const NEW_RENDER_ELEMENTS_CALL = `                // #3464：分块渲染，每 ~12ms 让出主线程，避免百毫秒级长任务卡滚动。
                await this.renderElementsChunked(sect.elements, contentElement);`;

// 新增方法：紧挨 `renderElements` 之后插入（语义与原 flatMap 一致，仅在顶层块间让出）。
const OLD_RENDER_ELEMENTS_METHOD = `    renderElements(elems, into) {
        if (elems == null)
            return null;
        var result = elems.flatMap(e => this.renderElement(e)).filter(e => e != null);
        if (into)
            result.forEach(c => into.appendChild(isString(c) ? document.createTextNode(c) : c));
        return result;
    }`;
const NEW_RENDER_ELEMENTS_METHOD = `    renderElements(elems, into) {
        if (elems == null)
            return null;
        var result = elems.flatMap(e => this.renderElement(e)).filter(e => e != null);
        if (into)
            result.forEach(c => into.appendChild(isString(c) ? document.createTextNode(c) : c));
        return result;
    }
    async renderElementsChunked(elems, into) {
        if (elems == null)
            return null;
        // #3464：与原 renderElements 的 flatMap 语义一致——数组拍平、null 跳过、
        // into 存在时字符串转文本节点后追加。逐块渲染，累计同步工作超过 ~12ms
        // 就在顶层块之间让出主线程（scheduler.yield 优先，回退 setTimeout）。
        var result = [];
        let lastYield = performance.now();
        for (const e of elems) {
            const rendered = this.renderElement(e);
            if (rendered == null)
                continue;
            for (const c of asArray(rendered)) {
                if (c == null)
                    continue;
                result.push(c);
                if (into)
                    into.appendChild(isString(c) ? document.createTextNode(c) : c);
            }
            if (performance.now() - lastYield > 12) {
                if (typeof scheduler !== "undefined" && typeof scheduler.yield === "function")
                    await scheduler.yield();
                else
                    await new Promise(r => setTimeout(r, 0));
                lastYield = performance.now();
            }
        }
        return result;
    }`;

const CHUNK_MARKER = "renderElementsChunked";

// 类型面：Options 接口补 `cachedStylesHtml?: string`（供调用方类型检查）。
// d.ts 用 CRLF 换行，故用正则（\r?\n）匹配，避免 LF/CRLF 漂移。
const TYPES_RE =
  /(    renderAltChunks: boolean;\r?\n)(    h: \(elemOrText: HElement \| Node \| string\) => Node; \/\/experimental, subject to change\r?\n\})/;
const TYPES_REPLACEMENT =
  "$1    cachedStylesHtml?: string; // #3393 T2：复用片 0 样式快照，跳过 CSS 重生成\r\n$2";

/** 应用补丁（幂等）。返回改写文件数。 */
export function applyPatches({ write = true } = {}) {
  assertVersion();
  const code = readFileSync(DIST_FILE, "utf8");
  let next = code;
  if (next.includes(OLD_BLOCK)) {
    next = next.replace(OLD_BLOCK, NEW_BLOCK);
    if (!next.includes(OLD_FONT)) {
      throw new Error(
        "docx-preview 补丁未命中 renderFontTable 段（版本变动？）：" +
          DIST_FILE,
      );
    }
    next = next.replace(OLD_FONT, NEW_FONT);
  } else if (!next.includes(PATCH_MARKER)) {
    throw new Error(
      "docx-preview 补丁未命中 renderAsync 样式生成段（版本变动？）：" +
        `${DIST_FILE}`,
    );
  }
  // #3464 分块渲染：四处替换，任一处缺失即视为上游漂移（除非已应用）。
  if (!next.includes(CHUNK_MARKER)) {
    const chunkPairs = [
      [
        OLD_RENDER_SECTIONS,
        NEW_RENDER_SECTIONS,
        "render() 调用 renderSections",
      ],
      [OLD_RENDER_SECTIONS_SIG, NEW_RENDER_SECTIONS_SIG, "renderSections 签名"],
      [
        OLD_RENDER_ELEMENTS_CALL,
        NEW_RENDER_ELEMENTS_CALL,
        "renderSections 内 renderElements 调用",
      ],
      [
        OLD_RENDER_ELEMENTS_METHOD,
        NEW_RENDER_ELEMENTS_METHOD,
        "renderElements 方法",
      ],
    ];
    for (const [oldText, newText, label] of chunkPairs) {
      if (!next.includes(oldText)) {
        throw new Error(
          `docx-preview 分块渲染补丁未命中${label}（版本变动？）：${DIST_FILE}`,
        );
      }
      next = next.replace(oldText, newText);
    }
  }
  if (write) writeFileSync(DIST_FILE, next);
  const changed = [path.relative(ROOT, DIST_FILE)];
  const typeChanged = patchTypes({ write });
  if (typeChanged) changed.push(path.relative(ROOT, TYPES_FILE));
  return { version: DOCX_PREVIEW_VERSION, changedFiles: changed };
}

/** 类型面补丁（幂等）。返回是否改写。 */
function patchTypes({ write }) {
  const types = readFileSync(TYPES_FILE, "utf8");
  if (types.includes("cachedStylesHtml")) return false;
  if (!TYPES_RE.test(types)) {
    throw new Error(
      "docx-preview 类型补丁未命中 Options 接口（版本变动？）：" + TYPES_FILE,
    );
  }
  if (write)
    writeFileSync(TYPES_FILE, types.replace(TYPES_RE, TYPES_REPLACEMENT));
  return true;
}

/** 严格断言补丁已就绪（不改写，只读校验）。 */
export function assertPatched() {
  const version = assertVersion();
  const code = readFileSync(DIST_FILE, "utf8");
  const residual = code.split(OLD_BLOCK).length - 1;
  const markerCount = code.split(PATCH_MARKER).length - 1;
  if (residual !== 0) {
    throw new Error(
      `docx-preview 样式复用补丁未就绪：旧实现残留 ${residual} 处（应为 0）`,
    );
  }
  if (markerCount < 2) {
    throw new Error(
      `docx-preview 样式复用补丁标记缺失（cachedStylesHtml 命中 ${markerCount} 处，应 ≥2）`,
    );
  }
  const types = readFileSync(TYPES_FILE, "utf8");
  if (!types.includes("cachedStylesHtml")) {
    throw new Error("docx-preview 类型面缺 cachedStylesHtml 选项");
  }
  // #3464：分块渲染补丁就绪校验（旧同步实现残留 0 + 新方法在位）。
  const chunkResidual =
    code.split(OLD_RENDER_ELEMENTS_CALL).length -
    1 +
    code.split(OLD_RENDER_SECTIONS_SIG).length -
    1;
  if (chunkResidual !== 0) {
    throw new Error(
      `docx-preview 分块渲染补丁未就绪：旧同步实现残留 ${chunkResidual} 处（应为 0）`,
    );
  }
  if (!code.includes(CHUNK_MARKER)) {
    throw new Error(
      `docx-preview 分块渲染补丁标记缺失（${CHUNK_MARKER} 未命中）`,
    );
  }
  return { version, residual, markerCount, chunkResidual };
}

/** CLI：`node scripts/docx-preview-patches.mjs [--check]` */
export function main(argv = process.argv.slice(2)) {
  const checkOnly = argv.includes("--check");
  if (checkOnly) {
    const report = assertPatched();
    console.log(
      `[docx-preview-patches] check OK（${report.version}）：样式复用补丁就绪（残留 ${report.residual}），分块渲染补丁就绪（残留 ${report.chunkResidual}）`,
    );
    return report;
  }
  const report = applyPatches({ write: true });
  console.log(
    `[docx-preview-patches] 已应用（${report.version}）：改写文件 ${report.changedFiles.length} 个`,
  );
  assertPatched();
  console.log("[docx-preview-patches] 补丁状态校验通过");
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
      `[docx-preview-patches] ${error instanceof Error ? error.message : error}`,
    );
    process.exit(1);
  }
}
