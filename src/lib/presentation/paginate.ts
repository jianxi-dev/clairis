import { FRONTMATTER_RE } from "../frontmatter";

/**
 * 演示分页（markdown-presentation change 任务 1）。
 *
 * 纯函数：输入 Markdown 源 → 输出有序幻灯片数组。不改写入参、不碰 DOM /
 * store、不执行任何脚本，零副作用。
 *
 * 分页规则（固定规则，非用户可配置，见 design.md D1）：
 * - 主规则：顶层 thematic break（CommonMark：一行内 ≥3 个 `-` / `*` / `_`，
 *   可含空格 / 制表符，无其他字符）为分页符，其位置切分为「上一张结束 /
 *   下一张开始」。
 * - 代码围栏内（``` 或 ~~~ 界定）的 `---` **不**分页：逐行跟踪围栏开合，
 *   含 ≤3 空格缩进、语言信息串、同字符且长度不小于开头的闭合行。
 * - frontmatter 不参与分页：先按 `FRONTMATTER_RE` 剥离（与 `renderMarkdown`
 *   同源），避免把属性块的 `---` 误当分页符。
 * - 空页丢弃：切片 trim 后为空则丢弃；连续分隔符 / 首尾分隔符产生的空页
 *   一并丢弃。
 * - 空心文档（剥离 frontmatter 后纯空白）→ 1 页（空正文），保证调用方
 *   始终拿到非空序列；入口层负责「无可演示内容」判定。
 * - `index` 从 0 递增。
 */

/** 一张幻灯片：序号 + 该页 Markdown 源（不含分隔符）。 */
export interface PresentationSlide {
  index: number;
  markdown: string;
}

/** 顶层 thematic break：`-` / `*` / `_` 三种，≥3 个，可含空格 / 制表符。 */
const THEMATIC_BREAK_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** 围栏开场：≤3 空格缩进 + ≥3 个反引号或波浪号，可带语言信息串。 */
const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})/;

/**
 * 把 Markdown 源切分为幻灯片序列。
 *
 * 规则见文件头注释。纯函数，不修改入参。
 */
export function paginateSlides(markdown: string): PresentationSlide[] {
  // frontmatter 不参与分页（与 renderMarkdown 的剥离同源）。
  const body = markdown.replace(FRONTMATTER_RE, "");
  const lines = body.split("\n");

  const slides: PresentationSlide[] = [];
  let current: string[] = [];

  // 围栏状态：记录围栏字符与开头长度；null 表示不在围栏内。
  let fenceChar = "";
  let fenceLen = 0;

  const flush = () => {
    const text = current.join("\n").trim();
    current = [];
    if (text === "") return;
    slides.push({ index: slides.length, markdown: text });
  };

  for (const line of lines) {
    const openMatch = FENCE_OPEN_RE.exec(line);
    if (fenceChar === "") {
      // 不在围栏内：先判围栏开场，再判分页符。
      if (openMatch) {
        fenceChar = openMatch[2][0];
        fenceLen = openMatch[2].length;
        current.push(line);
        continue;
      }
      if (THEMATIC_BREAK_RE.test(line)) {
        flush();
        continue;
      }
      current.push(line);
      continue;
    }

    // 在围栏内：仅识别同字符、长度不小于开头的闭合行。
    // fenceChar 为 ` 或 ~，均非正则元字符，可直接插入。
    const closeMatch = new RegExp(
      `^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`,
    ).exec(line);
    if (closeMatch) {
      fenceChar = "";
      fenceLen = 0;
    }
    current.push(line);
  }

  flush();

  // 空心文档（剥离 frontmatter 后纯空白）→ 1 页空正文，保证非空序列。
  if (slides.length === 0) {
    return [{ index: 0, markdown: "" }];
  }
  return slides;
}
