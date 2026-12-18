/* 块模型（移植自 md-bundle packages/editor/src/block-model.ts）。
 *
 * 用 Lezer 语法树做块遍历，替代正则扫全文：CM6 的 markdown 解析器已经
 * 增量维护了语法树，块边界直接读树即可。
 *
 * `getBlocks()` 走文档树的顶层子节点，返回 `Block` 描述数组；
 * `getBlockAt()` 在该数组上二分查找。
 *
 * 重解析策略：编辑后对新 state 调 `getBlocks()` 即可——CM6 的增量解析
 * 只重解析改动区域，所以代价是 O(改动块数)，不是 O(文档)。首次调用会
 * 强制解析到文档末尾一次（见 `getBlocks` 内的 `ensureSyntaxTree`）。
 */
import type { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { resolveCalloutType } from "./callout-types";

// --- 块类型 ------------------------------------------------------------------

/**
 * 块的判别式，与 @lezer/markdown 的节点名一一对应。
 */
export type BlockType =
  | "paragraph"
  | "heading"
  | "blockquote"
  | "callout"
  | "list"
  | "task"
  | "fencedCode"
  | "codeBlock"
  | "table"
  | "thematicBreak"
  | "image"
  | "htmlBlock"
  | "yamlFrontMatter";

// --- 块接口 ------------------------------------------------------------------

/**
 * 文档中的一个顶层块。
 *
 * `from`/`to` 是文档偏移（0 起，`to` 不含）。
 * `node` 是 Lezer SyntaxNode，供定向装饰使用；类型记为 `unknown`，
 * 以免直接依赖 @lezer/common（不是本项目的直接依赖）。
 * `level` 仅在 `type === 'heading'` 时存在（1-6）。
 * `checked` 仅在 `type === 'task'` 时存在（全部勾选才为 true）。
 */
export interface Block {
  readonly from: number;
  readonly to: number;
  readonly type: BlockType;
  readonly node: unknown;
  readonly level?: number;
  readonly checked?: boolean;
}

// --- Lezer 节点名 → BlockType ------------------------------------------------

/**
 * Lezer markdown 节点名到 BlockType 的映射。只登记顶层块节点；
 * 行内节点（Emphasis 等）不是块。
 */
const BLOCK_TYPE_MAP: Record<string, BlockType> = {
  Paragraph: "paragraph",
  ATXHeading1: "heading",
  ATXHeading2: "heading",
  ATXHeading3: "heading",
  ATXHeading4: "heading",
  ATXHeading5: "heading",
  ATXHeading6: "heading",
  SetextHeading1: "heading",
  SetextHeading2: "heading",
  Blockquote: "blockquote",
  BulletList: "list",
  OrderedList: "list",
  FencedCode: "fencedCode",
  CodeBlock: "codeBlock",
  Table: "table",
  HorizontalRule: "thematicBreak",
  HTMLBlock: "htmlBlock",
  Image: "image",
};

/** 把 Lezer 节点解析成 BlockType；非块节点（Document、行内节点等）返回 null。 */
function resolveBlockType(node: { name: string }): BlockType | null {
  return BLOCK_TYPE_MAP[node.name] ?? null;
}

/** 从标题节点名取级别（ATXHeading1-6 / SetextHeading1-2），非标题返回 null。 */
function headingLevel(nodeName: string): number | null {
  if (nodeName.startsWith("ATXHeading")) {
    const level = Number(nodeName.slice("ATXHeading".length));
    if (level >= 1 && level <= 6) return level;
  }
  if (nodeName.startsWith("SetextHeading")) {
    const level = Number(nodeName.slice("SetextHeading".length));
    if (level >= 1 && level <= 2) return level;
  }
  return null;
}

/** 列表项文本是否以任务标记开头：`- [ ] ` / `1. [x] ` 等。 */
function isTaskItem(text: string): boolean {
  return /^\s*[-*+] \[[ xX]\] /.test(text) || /^\s*\d+\. \[[ xX]\] /.test(text);
}

/** 任务项是否已勾选（`[x]` / `[X]`）。 */
function isTaskChecked(text: string): boolean {
  return /^\s*(?:[-*+]|\d+\.) \[[xX]\] /.test(text);
}

/** 高亮块首行：`> [!TYPE]`（允许最多 3 个前导空格，与 Lezer 的引用块一致）。 */
const CALLOUT_HEAD_RE = /^\s{0,3}>\s*\[!([A-Za-z]+)\]/;

/**
 * 引用块是否其实是高亮块：首行是 `> [!TYPE]` 且类型合法。
 *
 * 不只看前缀：非法类型（如 `[!FOO]`）要落回普通引用块，否则手柄图标会对不上
 * 渲染端（`callout.ts` 同样按类型表判定）。
 */
function isCalloutText(text: string): boolean {
  const firstLine = text.split("\n")[0] ?? "";
  const match = CALLOUT_HEAD_RE.exec(firstLine);
  return match !== null && resolveCalloutType(match[1].toLowerCase()) !== null;
}

/** 遍历块子节点所需的最小结构（不直接依赖 @lezer/common）。 */
interface BlockChildNode {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  cursor(): {
    firstChild(): boolean;
    nextSibling(): boolean;
    readonly node: BlockChildNode;
  };
}

/**
 * 图片的属性块（`{width=…}`）与旧宽度注释（`<!--w=…-->`）是持久化用的，
 * 不算正文；带它们的独占行仍是图片块（D13）。
 */
const IMAGE_TRAILING_RE = /^(?:\{[^}]*\})?(?:<!--[\s\S]*?-->)?$/;

/**
 * 段落是否只含一张图片：`![alt](path)` 独占一行（可带属性块 / 宽度注释）。
 *
 * `Image` 在 @lezer/markdown 里是**行内**节点，所以独占一行的图片会被解析成
 * `Paragraph > Image`；只看顶层节点会把它误判成段落，手柄图标也随错（#649）。
 * 判定要求恰好一个 Image 子节点、其余子节点只有空白文本。
 */
function isImageOnlyParagraph(
  node: BlockChildNode,
  state: EditorState,
): boolean {
  const cursor = node.cursor();
  if (cursor.firstChild()) {
    let imageFrom = -1;
    let imageTo = -1;
    do {
      const child = cursor.node;
      if (child.name !== "Image") continue;
      if (imageFrom !== -1) return false;
      imageFrom = child.from;
      imageTo = child.to;
    } while (cursor.nextSibling());
    if (imageFrom !== -1) {
      const before = state.doc.sliceString(node.from, imageFrom).trim();
      const after = state.doc.sliceString(imageTo, node.to).trim();
      if (before === "" && IMAGE_TRAILING_RE.test(after)) return true;
    }
  }
  // 文本兜底：路径含空格时 CommonMark 解析不出 Image 节点（destination 中的
  // 空格非法），整段退化为纯文本段落——但真实文档（如中汽导出的视频嵌入）
  // 就是这种形态。按原文的宽松图片形态判定：`![alt](路径 含空格){属性}`。
  const raw = state.doc.sliceString(node.from, node.to);
  return LOOSE_IMAGE_LINE_RE.test(raw.trim());
}

/**
 * 宽松图片独占行：`![任意alt](任意目标){可选属性}`——目标允许空格（真实
 * 导出文档的资产路径含空格，CommonMark 拒绝解析成 Image 节点）。
 * 目标必须以 `)` 收尾且其后只允许属性块 / 旧宽度注释。
 */
const LOOSE_IMAGE_LINE_RE =
  /^!\[[^\]]*\]\([^)]+\)(?:\{[^}]*\})?(?:<!--[\s\S]*?-->)?$/;

// --- getBlocks ---------------------------------------------------------------

/**
 * 遍历 Lezer 语法树，返回所有顶层块（按 `from` 升序）。
 *
 * 用 `Tree.cursor()` 只进入 Document 的顶层子节点，不碰行内内容。
 * 标题块取级别；列表块若每个顶层项都是任务项，则归类为 `task`，
 * 且只有全部勾选时 `checked` 才为 true。
 */
export function getBlocks(state: EditorState): Block[] {
  const blocks: Block[] = [];
  // `syntaxTree()` 返回的是「当前已解析」的树：解析受时间预算约束，可能只覆盖
  // 文档前段。块遍历要求读到文档全部顶层节点，故先强制解析到文档末尾；超时
  // 时退回当前树，保持原有降级行为（不阻塞编辑）。
  const tree =
    ensureSyntaxTree(state, state.doc.length, 5000) ?? syntaxTree(state);

  // 游标停在文档根，只迭代顶层子节点。
  const cursor = tree.cursor();
  if (!cursor.firstChild()) return blocks;

  do {
    const block = classifyBlockNode(cursor.node, state);
    if (block !== null) {
      // 进入列表检查顶层 ListItem：全部是任务项才归为 task，
      // 全部勾选才 checked = true。
      if (block.type === "list") {
        const { finalType, checked } = listTaskState(
          block.node as BlockChildNode,
          state,
        );
        blocks.push({ ...block, type: finalType, checked });
        continue;
      }
      blocks.push(block);
    }
  } while (cursor.nextSibling());

  return blocks;
}

/**
 * 单个 Lezer 节点 → `Block`；非块节点返回 null。
 *
 * 从 `getBlocks` 抽出的公共分类逻辑，顶层与嵌套枚举（`getNestedBlocks`）共用，
 * 保证两层看到的块型一致（#917）。
 */
function classifyBlockNode(
  node: BlockChildNode,
  state: EditorState,
): Block | null {
  const type = resolveBlockType(node);
  if (type === null) return null;
  let level: number | undefined;
  let finalType = type;

  if (type === "heading") {
    const lvl = headingLevel(node.name);
    if (lvl !== null) level = lvl;
  } else if (type === "paragraph") {
    if (isImageOnlyParagraph(node, state)) finalType = "image";
  } else if (type === "blockquote") {
    if (isCalloutText(state.doc.sliceString(node.from, node.to))) {
      finalType = "callout";
    }
  }

  return {
    from: node.from,
    to: node.to,
    type: finalType,
    node,
    level,
  };
}

/** 列表容器的任务化判定：全部是任务项才归为 task，全部勾选才 checked = true。 */
function listTaskState(
  node: BlockChildNode,
  state: EditorState,
): { finalType: BlockType; checked?: boolean } {
  const listCursor = node.cursor();
  if (!listCursor.firstChild()) return { finalType: "list" };
  let allTask = true;
  let allChecked = true;
  let hasItems = false;

  do {
    const child = listCursor.node;
    if (child.name === "ListItem") {
      hasItems = true;
      const itemText = state.doc.sliceString(child.from, child.to);
      if (!isTaskItem(itemText)) {
        allTask = false;
      } else if (!isTaskChecked(itemText)) {
        allChecked = false;
      }
    }
  } while (listCursor.nextSibling());

  if (hasItems && allTask) {
    return { finalType: "task", checked: allChecked };
  }
  return { finalType: "list" };
}

/**
 * 容器块（引用块 / 列表）内部的嵌套块（#917）。
 *
 * - 引用块：全部直接子块（`> ` 之后的每一段都是可操作块）。
 * - 列表：每个 ListItem 里**除首段外**的子块——首段就是条目文本本身，
 *   已由列表容器手柄覆盖；嵌套列表 / 围栏 / 引用等结构块单独成手柄。
 * - 高亮块（callout）不拆：卡片是一个整体，内部拆手柄会破坏卡片语义。
 *
 * 嵌套一层为止；更深的容器由各自的子块在下一轮编辑时自然出现。
 */
export function getNestedBlocks(state: EditorState, container: Block): Block[] {
  if (
    container.type !== "blockquote" &&
    container.type !== "list" &&
    container.type !== "task"
  ) {
    return [];
  }
  const node = container.node as BlockChildNode | null;
  if (!node || typeof node.cursor !== "function") return [];

  const blocks: Block[] = [];
  const cursor = node.cursor();
  if (!cursor.firstChild()) return blocks;

  do {
    const child = cursor.node;
    if (container.type === "list" || container.type === "task") {
      if (child.name !== "ListItem") continue;
      const item = child.cursor();
      if (!item.firstChild()) continue;
      // ListMark 是标记符不是块；条目里第一个块级子节点若是 Paragraph，
      // 它就是条目文本本身（已由列表容器手柄覆盖），跳过。
      let seenBlock = false;
      do {
        const sub = item.node;
        if (sub.name === "ListMark") continue;
        const block = classifyBlockNode(sub, state);
        if (block === null) continue;
        // 嵌套列表与顶层同口径做任务化（#2831 对账 #6：中汽文档的二级任务
        // 列表此前被当成普通 list，手柄显示无序列表图标）。
        if (block.type === "list") {
          const { finalType, checked } = listTaskState(
            block.node as BlockChildNode,
            state,
          );
          blocks.push({ ...block, type: finalType, checked });
          seenBlock = true;
          continue;
        }
        if (!seenBlock && block.type === "paragraph") {
          seenBlock = true;
          continue;
        }
        seenBlock = true;
        blocks.push(block);
      } while (item.nextSibling());
      continue;
    }
    const block = classifyBlockNode(child, state);
    if (block !== null) blocks.push(block);
  } while (cursor.nextSibling());

  return blocks;
}

// --- getBlockAt --------------------------------------------------------------

/**
 * 二分查找包含 `pos` 的块。
 *
 * 返回 `[from, to)` 覆盖 `pos` 的块；空文档等无匹配情况返回 null。
 */
export function getBlockAt(pos: number, blocks: Block[]): Block | null {
  let lo = 0;
  let hi = blocks.length - 1;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const block = blocks[mid];

    if (pos < block.from) {
      hi = mid - 1;
    } else if (pos >= block.to) {
      lo = mid + 1;
    } else {
      return block;
    }
  }

  return null;
}
