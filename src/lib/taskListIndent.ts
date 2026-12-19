/**
 * 任务列表缩进归一化：编辑态深度兜底与 Markdown 预览共用。
 *
 * 旧版 Tab 曾给任务行插入 6 空格/级；这种越过中间层的缩进 CommonMark 不认
 * （marked 会渲染成段落并显示字面 `- [ ]`，Lezer 也不把它放进列表树）。
 * 这里按缩进栈把每个实际层级归一到 2 空格，并给空任务项补一个注释占位，
 * 让编辑态与预览态得到同一深度和 checkbox。
 */
export interface TaskListNormalization {
  text: string;
  /** 0-based 行号 → 归一化嵌套深度（仅列表项行）。 */
  depthByLine: Map<number, number>;
}

const LIST_LINE_RE = /^([ \t]*)([-*+]|\d+\.)([ \t]+)(.*)$/;
const TASK_CONTENT_RE = /^\[([ xX])\](?:[ \t]+([\s\S]*))?$/;
// 围栏标记：3 个以上反引号或波浪线，可选 info 串。缩进不写死上限——开栏的
// 缩进由当前列表缩进栈决定（见下），这样 6 空格旧式任务下嵌套的围栏
// （`- [ ] a` / `      - [ ] b` / `      ```js`）也能被识别。
// 与 `src/editors/decorations/code.ts` 的 FENCE_OPEN_RE 形状一致（那里是编辑态
// 装饰判定「哪行开栏」的真相源，最多 3 空格缩进）：本模块额外允许「缩进等于
// 当前列表项缩进」的开栏，因为旧式 6 空格任务会把子项内容整体缩进 6 空格，
// CommonMark 里那仍是该列表项的围栏。两处对普通文档（≤3 空格）结论一致。
const FENCE_MARKER_RE = /^(`{3,}|~{3,})/;
const EMPTY_TASK_BODY = "<!-- -->";

interface FenceMarker {
  ch: string;
  len: number;
  indent: number;
}

/** 解析一行的围栏标记（开栏或闭栏）；不是围栏行返回 null。 */
function parseFenceMarker(line: string): FenceMarker | null {
  const indent = line.match(/^[ \t]*/)?.[0].length ?? 0;
  const marker = FENCE_MARKER_RE.exec(line.slice(indent));
  if (!marker) return null;
  return { ch: marker[1][0], len: marker[1].length, indent };
}

export function normalizeTaskListIndent(src: string): TaskListNormalization {
  const lines = src.split("\n");
  const depthByLine = new Map<number, number>();
  const stack: Array<{ raw: number; norm: number }> = [];
  let fence: { ch: string; len: number; indent: number } | null = null;

  // 围栏开栏允许的缩进：≤3 空格（CommonMark）或恰好等于当前列表项缩进
  // （旧式 6 空格任务把子项内容整体缩进，围栏跟随该缩进）。
  const fenceAllowed = (indent: number): boolean =>
    indent <= 3 || (stack.length > 0 && indent === stack[stack.length - 1].raw);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (fence) {
      const close = parseFenceMarker(line);
      if (
        close &&
        close.ch === fence.ch &&
        close.len >= fence.len &&
        close.indent <= fence.indent
      ) {
        fence = null;
      }
      // fence 内（含闭栏行）一律原样保留：不写 depthByLine、不改写缩进，
      // 否则 fence 内的 `- [ ] b` 会被当列表归一化，预览把它渲染成列表项
      // 而不是代码内容。
      continue;
    }
    if (line.trim() === "") continue;

    const open = parseFenceMarker(line);
    if (open && fenceAllowed(open.indent)) {
      fence = open;
      continue;
    }

    const match = LIST_LINE_RE.exec(line);
    if (!match) {
      // 顶格非列表（段落 / 标题 / 引用 / HTML 块）结束当前列表缩进上下文；
      // 缩进续行属于列表项内容，保留栈。
      if (!/^[ \t]/.test(line) || /^[ \t]*>/.test(line)) stack.length = 0;
      continue;
    }

    const rawIndent = match[1].length;
    while (stack.length > 0 && rawIndent < stack[stack.length - 1].raw) {
      stack.pop();
    }
    if (stack.length === 0) {
      stack.push({ raw: rawIndent, norm: rawIndent });
    } else if (rawIndent > stack[stack.length - 1].raw) {
      stack.push({
        raw: rawIndent,
        norm: stack[stack.length - 1].norm + 2,
      });
    }

    const top = stack[stack.length - 1];
    depthByLine.set(i, stack.length - 1);
    const normIndent = " ".repeat(top.norm);
    let content = match[4];
    const task = TASK_CONTENT_RE.exec(content);
    if (task) {
      const rest = (task[2] ?? "").trimStart();
      content =
        rest === ""
          ? `[${task[1]}] ${EMPTY_TASK_BODY}`
          : `[${task[1]}] ${rest}`;
    }
    const rebuilt = `${normIndent}${match[2]}${match[3]}${content}`;
    if (rebuilt !== line) lines[i] = rebuilt;
  }

  return { text: lines.join("\n"), depthByLine };
}
