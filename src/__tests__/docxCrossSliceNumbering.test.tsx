import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import JSZip from "jszip";
import DocxViewer, { __docxTestHooks } from "../components/Content/DocxViewer";
import { __resetDocxOutlineCountersForTests } from "../lib/docxRender";

/**
 * 跨片编号守卫（viewer-stream-open 1.3 / #3089）。
 *
 * 编号连续依赖两个不变量：
 * 1. 每片渲染的编号样式是 `:root { counter-reset: docx-num-… }`（`inWrapper:false`
 *    → 全文档共享 html 级 counter；若改回 wrapper，会变成每片容器 reset → 编号重启）；
 * 2. 片容器按 data-slice 顺序落位（DOM 顺序 = 文档顺序，CSS counter 才连续）。
 */

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
</Types>`;
const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
</Relationships>`;
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
</w:styles>`;
const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="0">
<w:multiLevelType w:val="multilevel"/>
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/></w:lvl>
<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2"/><w:lvlJc w:val="left"/></w:lvl>
</w:abstractNum>
<w:abstractNum w:abstractNumId="1">
<w:multiLevelType w:val="singleLevel"/>
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1"/><w:lvlJc w:val="left"/></w:lvl>
</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;
const SETTINGS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>`;
const DOC_OPEN = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`;

function numItem(text: string): string {
  return `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}
function numberedHeading(text: string): string {
  return `<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

async function buildSliceDocx(blocks: string[]): Promise<Uint8Array> {
  const zip = new JSZip();
  const common: Record<string, string> = {
    "[Content_Types].xml": CONTENT_TYPES,
    "_rels/.rels": ROOT_RELS,
    "word/_rels/document.xml.rels": DOC_RELS,
    "word/styles.xml": STYLES,
    "word/numbering.xml": NUMBERING,
    "word/settings.xml": SETTINGS,
  };
  for (const [name, content] of Object.entries(common)) zip.file(name, content);
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n${DOC_OPEN}<w:body>${blocks.join("")}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: "uint8array" });
}

const invokeMock = vi.fn();
const fetchMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
  convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}`,
}));

function installRequestIdleCallback(): void {
  const w = window as unknown as Record<string, unknown>;
  if (typeof w.requestIdleCallback === "function") return;
  w.requestIdleCallback = (cb: () => void) =>
    setTimeout(cb, 0) as unknown as number;
  w.cancelIdleCallback = (handle: number) => clearTimeout(handle);
}

beforeEach(() => {
  invokeMock.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  installRequestIdleCallback();
  __docxTestHooks.clearCache();
  __resetDocxOutlineCountersForTests();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>).requestIdleCallback;
  delete (window as unknown as Record<string, unknown>).cancelIdleCallback;
});

afterAll(async () => {
  // 排空 docx-preview 500ms tab-stop 定时器（同 docxStream.test.tsx）。
  await new Promise((resolve) => setTimeout(resolve, 600));
});

describe("跨片编号守卫（#3089）", () => {
  it("片 0/片 1 都挂 docx-num-* 类，且样式仍是 :root 全局 counter-reset（非按片容器 reset）", async () => {
    const slice0 = await buildSliceDocx([
      numberedHeading("Chapter One"),
      numItem("Item 1"),
      numItem("Item 2"),
    ]);
    const slice1 = await buildSliceDocx([
      numberedHeading("Next Chapter"),
      numItem("Item 3"),
    ]);
    fetchMock.mockImplementation(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => slice0.slice().buffer,
    }));
    invokeMock.mockImplementation(
      (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "get_file_info")
          return Promise.resolve({
            path: "",
            size: 1024,
            is_dir: false,
            modified: 0,
            created: null,
          });
        if (cmd === "read_docx_structure_document") return Promise.resolve([]);
        if (cmd === "docx_stream_manifest")
          return Promise.resolve({
            totalXmlBytes: 1,
            slices: [
              { index: 0, blockCount: 3, blockIndexStart: 0 },
              { index: 1, blockCount: 2, blockIndexStart: 3 },
            ],
          });
        if (cmd === "docx_stream_slice") {
          const index = Number(args?.index);
          const bytes = index === 0 ? slice0 : slice1;
          return Promise.resolve(
            bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength,
            ),
          );
        }
        return Promise.reject(new Error(`unexpected command ${cmd}`));
      },
    );

    const { container } = render(
      <DocxViewer filePath="/tmp/cross-slice-numbering.docx" />,
    );
    await waitFor(
      () => {
        expect(container.querySelector('[data-slice="1"]')).not.toBeNull();
      },
      { timeout: 4000 },
    );
    await waitFor(() => {
      expect(container.textContent).toContain("Item 3");
    });

    const slice0El = container.querySelector('[data-slice="0"]')!;
    const slice1El = container.querySelector('[data-slice="1"]')!;
    // 片 0 容器（.docx-body）包住片 1 子容器，按 closest 所属片过滤。
    const inSlice = (slice: string, selector: string) =>
      Array.from(container.querySelectorAll(selector)).filter(
        (el) =>
          el.closest(".docx-slice[data-slice]")?.getAttribute("data-slice") ===
          slice,
      );
    expect(inSlice("0", "p.docx-num-1-0").length).toBe(2);
    expect(inSlice("1", "p.docx-num-1-0").length).toBe(1);
    expect(inSlice("0", "p.docx-num-2-0").length).toBe(1);
    expect(inSlice("1", "p.docx-num-2-0").length).toBe(1);
    // DOM 顺序：片 0 在片 1 之前（CSS counter 跨片连续的前提）。
    expect(
      slice0El.compareDocumentPosition(slice1El) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const styleText = Array.from(
      container.querySelectorAll(".docx-styles style"),
    )
      .map((s) => s.textContent ?? "")
      .join("\n");
    expect(styleText).toMatch(/:root\s*\{[^}]*counter-reset:\s*docx-num-1-0 0/);
    expect(styleText).toContain("counter-increment: docx-num-1-0");
    expect(styleText).toContain("counter-increment: docx-num-2-0");
  });
});
