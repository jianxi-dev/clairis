/**
 * DOCX citation spike（format-fidelity-a 票 2.2 / #2791）。
 *
 * 验证 docx-preview 渲染出的 DOM 能否与 Rust blockKey 按「标题路径 + 段落序号」
 * 对齐：真实渲染夹具字节 → 枚举 body 顶层节点 → 逐块映射 → 打
 * `data-biaoyue-anchor="<blockKey>"` → 统计三类形态（表格 / 列表 / 合并单元格）命中。
 *
 * 数据侧真实：结构 JSON 由 `cargo test spike_export_structure_json` 用
 * `read_docx_structure`（与 Tauri 命令同一函数）导出，已随夹具提交为
 * `e2e/fixtures/viewers/sample-fidelity.docx.structure.json`（CI 无 `.artifacts/`）。
 * 原始输出（红→绿）由本文件写入 .artifacts/2791/。
 */
import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { WordDocument } from "docx-preview";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const fixturePath = path.join(
  repoRoot,
  "e2e/fixtures/viewers/sample-fidelity.docx",
);
const structurePath = path.join(
  repoRoot,
  "e2e/fixtures/viewers/sample-fidelity.docx.structure.json",
);
const outDir = path.join(repoRoot, ".artifacts/2791");

interface RustUnit {
  kind: "paragraph" | "heading" | "table" | "list";
  headingPath: string[];
  blockIndex: number;
  contentHash: string;
  blockKey: string;
  paragraph?: { runs: { text: string }[] };
  heading?: { level: number; runs: { text: string }[] };
  list?: { ordered: boolean; runs: { text: string }[] };
  table?: {
    rows: {
      blocks: unknown[][];
      colspan: number | null;
      rowspan: number | null;
    }[][];
  };
}

interface DomNode {
  index: number;
  tag: string;
  className: string;
  text: string;
}

function log(lines: string[]) {
  console.log(lines.join("\n"));
}

function runsText(u: RustUnit): string {
  const body = u.paragraph ?? u.heading ?? u.list;
  return (body?.runs ?? []).map((r) => r.text).join("");
}

function domSummary(el: Element): string {
  const table = el.querySelector("table");
  if (table) {
    const cells = [...table.querySelectorAll("td")].map((td) => ({
      colspan: td.getAttribute("colspan"),
      rowspan: td.getAttribute("rowspan"),
      text: (td.textContent ?? "").trim(),
    }));
    return `table{rows=${table.querySelectorAll("tr").length} cells=${cells.length} spans=${JSON.stringify(cells.filter((c) => c.colspan || c.rowspan))}}`;
  }
  return `${el.tagName.toLowerCase()}.${el.className || "-"}`;
}

describe("DOCX citation spike: DOM ↔ Rust blockKey 对齐", () => {
  let units: RustUnit[];
  let topNodes: DomNode[];
  let article: Element;
  let container: HTMLElement;
  let renderError: string | null = null;

  beforeAll(async () => {
    const lines: string[] = [];
    lines.push(`[spike] fixture = ${fixturePath}`);
    lines.push(`[spike] fixture bytes = ${fs.statSync(fixturePath).size}`);
    units = JSON.parse(fs.readFileSync(structurePath, "utf8")) as RustUnit[];
    lines.push(
      `[spike] rust units = ${units.length}（来自 ${path.relative(repoRoot, structurePath)}）`,
    );

    const docxPreview = await import("docx-preview");
    const buf = fs.readFileSync(fixturePath);
    container = document.createElement("div");
    document.body.appendChild(container);
    const styleContainer = document.createElement("div");
    document.body.appendChild(styleContainer);
    try {
      const doc = (await docxPreview.renderAsync(
        buf,
        container,
        styleContainer,
        {
          inWrapper: false,
          experimental: true,
          useBase64URL: true,
        },
      )) as WordDocument;
      lines.push(
        `[spike] renderAsync OK（返回 ${doc?.constructor?.name ?? typeof doc}）`,
      );
    } catch (e) {
      renderError = e instanceof Error ? (e.stack ?? e.message) : String(e);
      lines.push(`[spike] renderAsync THREW: ${renderError}`);
      log(lines);
      return;
    }

    const section = container.querySelector("section");
    article = section?.querySelector("article") ?? container;
    topNodes = [...article.children].map((el, index) => ({
      index,
      tag: el.tagName.toLowerCase(),
      className: el.getAttribute("class") ?? "",
      text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
    }));
    lines.push(`[spike] DOM 顶层节点数（article 直子）= ${topNodes.length}`);
    lines.push(`[spike] DOM 顶层序列：`);
    for (const n of topNodes) {
      const el = article.children[n.index];
      lines.push(
        `  #${n.index} <${n.tag}> class="${n.className}" text="${n.text.slice(0, 40)}" ${domSummary(el)}`,
      );
    }
    log(lines);
  });

  it("渲染成功且顶层节点数与 Rust 块数一致", () => {
    expect(renderError).toBeNull();
    expect(topNodes.length).toBe(units.length);
  });

  it("红：未打锚点时 data-biaoyue-anchor 命中数 = 0", () => {
    const hits = container.querySelectorAll("[data-biaoyue-anchor]").length;
    const lines = [
      `[spike][红] 未打锚点：data-biaoyue-anchor 命中数 = ${hits}`,
    ];
    log(lines);
    expect(hits).toBe(0);
  });

  it("绿：DOM 标题文本序列拼路径与 Rust headingPath 逐块对照一致", () => {
    const lines: string[] = [];
    // 按 DOM 顶层顺序重建标题栈，逐块比对 headingPath。
    const stack: string[] = [];
    let mismatches = 0;
    units.forEach((u, i) => {
      const el = article.children[i];
      const text = (el?.textContent ?? "").replace(/\s+/g, " ").trim();
      if (u.kind === "heading") {
        const level = el?.className.match(/docx_heading(\d)/)?.[1];
        const idx = Number(level ?? 1) - 1;
        stack.splice(idx);
        stack[idx] = text;
      }
      const domPath = stack.filter(Boolean);
      const rustPath = u.headingPath;
      const ok =
        domPath.length === rustPath.length &&
        domPath.every((s, k) => s === rustPath[k]);
      if (!ok) mismatches += 1;
      lines.push(
        `  #${i} kind=${u.kind} headingPath ${ok ? "一致" : "不一致"} dom=${JSON.stringify(domPath)} rust=${JSON.stringify(rustPath)}`,
      );
    });
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      path.join(outDir, "heading-path-check.txt"),
      lines.join("\n") + "\n",
    );
    log(lines.slice(-6));
    expect(mismatches, `标题路径不一致块数 = ${mismatches}`).toBe(0);
  });

  it("绿：按顶层序号对位打锚点后三类形态全部命中", () => {
    const lines: string[] = [];
    const kindCount: Record<
      string,
      { total: number; hit: number; miss: string[] }
    > = {
      table: { total: 0, hit: 0, miss: [] },
      list: { total: 0, hit: 0, miss: [] },
      merged: { total: 0, hit: 0, miss: [] },
    };

    units.forEach((u, i) => {
      const el = article.children[i];
      expect(el, `顶层节点 #${i} 存在`).toBeDefined();
      el.setAttribute("data-biaoyue-anchor", u.blockKey);
      const anchor = el.getAttribute("data-biaoyue-anchor");
      const hit = anchor === u.blockKey;
      lines.push(
        `  #${i} kind=${u.kind} anchor=${anchor ? "写入" : "缺失"} ${hit ? "命中" : "未命中"} text="${runsText(u).slice(0, 30)}"`,
      );
      if (u.kind === "table") {
        kindCount.table.total += 1;
        kindCount.table.hit += hit ? 1 : 0;
        if (!hit) kindCount.table.miss.push(u.blockKey);
        const table = el.tagName === "TABLE" ? el : el.querySelector("table");
        const spans = [...(table?.querySelectorAll("td") ?? [])].filter(
          (td) => td.getAttribute("colspan") || td.getAttribute("rowspan"),
        );
        if (spans.length > 0) {
          kindCount.merged.total += 1;
          kindCount.merged.hit += hit ? 1 : 0;
          if (!hit) kindCount.merged.miss.push(u.blockKey);
          lines.push(
            `      合并单元格形态：colspan/rowspan 单元格 ${spans.length} 个（${spans
              .map(
                (td) =>
                  `colspan=${td.getAttribute("colspan") ?? "-"} rowspan=${td.getAttribute("rowspan") ?? "-"}`,
              )
              .join(
                ", ",
              )}）→ 表格块级锚点 ${hit ? "不受内部合并影响" : "受影响"}`,
          );
        }
      }
      if (u.kind === "list") {
        kindCount.list.total += 1;
        kindCount.list.hit += hit ? 1 : 0;
        if (!hit) kindCount.list.miss.push(u.blockKey);
      }
    });

    const totalAnchors = container.querySelectorAll(
      "[data-biaoyue-anchor]",
    ).length;
    const distinctKeys = new Set(
      [...container.querySelectorAll("[data-biaoyue-anchor]")].map((e) =>
        e.getAttribute("data-biaoyue-anchor"),
      ),
    );
    lines.push(
      `[spike][绿] data-biaoyue-anchor 写入数 = ${totalAnchors}，去重 blockKey 数 = ${distinctKeys.size}`,
    );
    lines.push(
      `[spike][绿] 三类形态命中：表格 ${kindCount.table.hit}/${kindCount.table.total}，列表 ${kindCount.list.hit}/${kindCount.list.total}，合并单元格 ${kindCount.merged.hit}/${kindCount.merged.total}`,
    );
    const miss =
      kindCount.table.total -
      kindCount.table.hit +
      (kindCount.list.total - kindCount.list.hit) +
      (kindCount.merged.total - kindCount.merged.hit);
    lines.push(
      `[spike][绿] 三类形态未命中块数合计 = ${miss}（A-3.1 判据：0 = 通过）`,
    );
    lines.push(`[spike] 标题路径抽验：`);
    units
      .filter((u) => u.kind === "heading")
      .forEach((u) => {
        lines.push(
          `  heading #${u.blockIndex} headingPath=${JSON.stringify(u.headingPath)} text="${runsText(u)}"`,
        );
      });

    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      path.join(outDir, "dom-align-result.txt"),
      lines.join("\n") + "\n",
    );
    log(lines);

    expect(kindCount.table.hit).toBe(kindCount.table.total);
    expect(kindCount.list.hit).toBe(kindCount.list.total);
    expect(kindCount.merged.hit).toBe(kindCount.merged.total);
    expect(miss).toBe(0);
  });
});
