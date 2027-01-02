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
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import DocxViewer, {
  __docxTestHooks,
} from "../../components/Content/DocxViewer";
import {
  __parseCssColorForTests,
  __resetDocxOutlineCountersForTests,
  alignDocxTocLines,
  applyDocxAnchors,
  applyDocxTableInfo,
  buildDocxOutline,
  enhanceDocxLayout,
  markDocxHeadingNodes,
  markDocxThemeColors,
  sanitizeDocxDom,
  type DocxStructureUnit,
  type DocxTableInfo,
} from "../../lib/docxRender";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 本文件在 src/__tests__/components/ 下，仓库根需回三级。
const repoRoot = path.resolve(__dirname, "../../..");
const fixturePath = path.join(
  repoRoot,
  "e2e/fixtures/viewers/sample-fidelity.docx",
);
const fixtureBytes = new Uint8Array(fs.readFileSync(fixturePath));
const fixtureBase64 = Buffer.from(fixtureBytes).toString("base64");
const structure = JSON.parse(
  fs.readFileSync(
    path.join(
      repoRoot,
      "e2e/fixtures/viewers/sample-fidelity.docx.structure.json",
    ),
    "utf8",
  ),
) as Array<{ blockKey: string }>;

const invokeMock = vi.fn();
const fetchMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
  convertFileSrc: (path: string) =>
    `asset://localhost/${encodeURIComponent(path)}`,
}));

function bytesResponse(bytes: Uint8Array, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as Response;
}

function mockAssetFetch() {
  fetchMock.mockImplementation(async (input: unknown) => {
    const url = String(input);
    if (!url.startsWith("asset://localhost/")) {
      throw new Error(`unexpected fetch ${url}`);
    }
    return bytesResponse(fixtureBytes);
  });
}

function readBase64CallCount(): number {
  return invokeMock.mock.calls.filter(([cmd]) => cmd === "read_file_base64")
    .length;
}

/** 让 invoke 按命令返回：元信息走小体积（正常路径），字节走夹具，结构走夹具快照，其余拒绝。 */
function mockDocxFixture() {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === "get_file_info")
      return Promise.resolve({
        path: "",
        size: 1024,
        is_dir: false,
        modified: 0,
        created: null,
      });
    // 旧传输路径留在 mock 中仅用于红色基线渲染到断言处；新实现不得触达。
    if (cmd === "read_file_base64") return Promise.resolve(fixtureBase64);
    if (cmd === "read_docx_structure_document")
      return Promise.resolve(structure);
    return Promise.reject(new Error(`unexpected command ${cmd}`));
  });
}

/** 让 jsdom 返回标题 ::before 的 computed content（按标题纯文本索引；未列出的返回 none）。 */
function mockDocxHeadingBefore(contents: Record<string, string>): void {
  const original = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation(
    (el: Element, pseudo?: string | null) => {
      if (pseudo === "::before") {
        const key = (el.textContent ?? "").trim();
        return { content: contents[key] ?? "none" } as CSSStyleDeclaration;
      }
      return original(el, pseudo);
    },
  );
}

function paragraphUnit(
  blockIndex: number,
  text: string,
  blockKey: string,
): DocxStructureUnit {
  return {
    kind: "paragraph",
    headingPath: [],
    blockIndex,
    contentHash: `p-${blockIndex}`,
    blockKey,
    paragraph: { runs: [{ text }] },
  };
}

function headingStructureUnit(
  text: string,
  level: number,
  blockIndex: number,
): DocxStructureUnit {
  return {
    kind: "heading",
    headingPath: [text],
    blockIndex,
    contentHash: `h-${blockIndex}`,
    blockKey: `heading:${text}:${blockIndex}:h-${blockIndex}`,
    heading: { level, runs: [{ text }] },
  };
}

beforeEach(() => {
  invokeMock.mockReset();
  fetchMock.mockReset();
  mockAssetFetch();
  vi.stubGlobal("fetch", fetchMock);
  __docxTestHooks.clearCache();
  __resetDocxOutlineCountersForTests();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// docx-preview 在模块层挂了延时任务（computePixelToPoint），会在测试环境
// 拆除后才触达 document → vitest 记为 uncaught exception 拦下整轮退出码。
// 在 afterAll 里让墙钟走完该定时器（1.1s > 库内部 1s 延时），环境存活期内
// 它触达完毕，不再越界。
afterAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 1100));
});

// docx-preview 内部有延迟定时器（computePixelToPoint）读 document：若在
// vitest 拆掉 jsdom 环境之后才触发会抛 ReferenceError（unhandled error，
// 拦掉整条 npm test 门禁）。收尾时等定时器在环境存活期内触达完毕。
afterAll(async () => {
  await new Promise((r) => setTimeout(r, 1100));
});

describe("DocxViewer docx-preview 只读渲染", () => {
  it("取字节走 asset URL fetch + 结构锚点命令，不调用 read_file_base64", async () => {
    mockDocxFixture();
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
        structure.length,
      );
    });
    expect(readBase64CallCount()).toBe(0);
    expect(fetchMock).toHaveBeenCalled();
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).startsWith("asset://localhost/"),
      ),
    ).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("read_docx_structure_document", {
      path: "/tmp/a.docx",
    });
  });

  it("锚点 blockKey 与结构快照逐块一致", async () => {
    mockDocxFixture();
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
        structure.length,
      );
    });
    const anchors = Array.from(
      container.querySelectorAll("[data-biaoyue-anchor]"),
    ).map((el) => el.getAttribute("data-biaoyue-anchor"));
    expect(anchors).toEqual(structure.map((u) => u.blockKey));
  });

  it("渲染出标题 / 编号列表 / 表格 / 页眉页脚文本", async () => {
    mockDocxFixture();
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    expect(container.textContent).toContain("First level item alpha");
    expect(container.textContent).toContain(
      "Merged header across three columns",
    );
    expect(container.textContent).toContain("Fidelity Fixture Header");
    expect(container.textContent).toContain("Confidential draft");
    // 编号段落由 docx-preview 生成 p.docx-num-*（非 ol/ul）
    expect(container.querySelector("p[class*='docx-num-']")).not.toBeNull();
    // 合并单元格 colspan / rowspan
    expect(container.querySelector("td[colspan]")).not.toBeNull();
    expect(container.querySelector("td[rowspan]")).not.toBeNull();
  });

  it("本地嵌入图渲染为本地通路（data: 或 blob:，#3500 起浏览器走 blob:）", async () => {
    mockDocxFixture();
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      const img = container.querySelector("img");
      const src = img?.getAttribute("src") ?? "";
      expect(src.startsWith("data:") || src.startsWith("blob:")).toBe(true);
    });
  });

  it("只读：无 contenteditable、无 CM6 编辑器、无文本输入控件", async () => {
    mockDocxFixture();
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("无 script / iframe / link / object / embed / on* 属性", async () => {
    mockDocxFixture();
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("link")).toBeNull();
    expect(container.querySelector("object, embed")).toBeNull();
    const withEventAttr = container.querySelectorAll(
      "[onload], [onclick], [onerror]",
    );
    expect(withEventAttr).toHaveLength(0);
  });

  it("路径切换时清掉旧文档，不残留旧渲染产物", async () => {
    mockDocxFixture();
    const { container, rerender } = render(
      <DocxViewer filePath="/tmp/a.docx" />,
    );
    await waitFor(() => {
      expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
        structure.length,
      );
    });
    invokeMock.mockRejectedValue(
      "不是有效的 Word 文档（缺少 word/document.xml）",
    );
    rerender(<DocxViewer filePath="/tmp/b.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("不是有效的 Word 文档");
    });
    expect(container.textContent).not.toContain("Sample Fidelity Document");
  });

  it("读取失败显示可读错误态", async () => {
    invokeMock.mockRejectedValue(
      "不是有效的 Word 文档（缺少 word/document.xml）",
    );
    const { container } = render(<DocxViewer filePath="/tmp/bad.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("不是有效的 Word 文档");
    });
    expect(
      container.querySelector('[data-testid="docx-viewer-content"]'),
    ).toBeNull();
  });

  it("无路径显示占位，不发起读取", () => {
    const { container } = render(<DocxViewer filePath={null} />);
    expect(container.textContent).toContain("文件路径缺失");
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("超过 64 MB 的文件显示过大提示，且不读取字节", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_file_info")
        return Promise.resolve({
          path: "/tmp/big.docx",
          size: 65 * 1024 * 1024,
          is_dir: false,
          modified: 0,
          created: null,
        });
      return Promise.reject(new Error(`unexpected command ${cmd}`));
    });
    const { container } = render(<DocxViewer filePath="/tmp/big.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("超过预览上限 64 MB");
    });
    expect(container.textContent).toContain("65.0 MB");
    expect(invokeMock).toHaveBeenCalledWith("get_file_info", {
      path: "/tmp/big.docx",
    });
    expect(invokeMock).not.toHaveBeenCalledWith("read_file_base64", {
      path: "/tmp/big.docx",
    });
    expect(invokeMock).not.toHaveBeenCalledWith(
      "read_docx_structure_document",
      { path: "/tmp/big.docx" },
    );
    expect(readBase64CallCount()).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // #3041：33MB docx 不再被前端 16MB 上限拒绝（上限与 Rust MAX_ZIP_FILE_BYTES
  // 对齐为 64MB）；仍读取字节 + 结构并进入渲染态。
  it("33 MB 的 docx 不再被拒绝，进入渲染态", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_file_info")
        return Promise.resolve({
          path: "/tmp/huge.docx",
          size: 33 * 1024 * 1024,
          is_dir: false,
          modified: 0,
          created: null,
        });
      if (cmd === "read_docx_structure_document")
        return Promise.resolve(structure);
      return Promise.reject(new Error(`unexpected command ${cmd}`));
    });
    const { container } = render(<DocxViewer filePath="/tmp/huge.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("Sample Fidelity Document");
    });
    expect(container.textContent).not.toContain("文档过大");
    expect(
      container.querySelector('[data-testid="docx-viewer-content"]'),
    ).not.toBeNull();
    expect(fetchMock).toHaveBeenCalled();
  });

  it("asset 读取失败（文件不存在/无权限）显示可读错误，不出现渲染容器", async () => {
    mockDocxFixture();
    fetchMock.mockResolvedValue(bytesResponse(new Uint8Array([1]), 404));
    const { container } = render(<DocxViewer filePath="/tmp/missing.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("无法读取文件");
    });
    expect(container.textContent).toContain("文件不存在或无权限");
    expect(
      container.querySelector('[data-testid="docx-viewer-content"]'),
    ).toBeNull();
    expect(readBase64CallCount()).toBe(0);
  });

  it("asset fetch 网络异常显示可读错误，不触发 read_file_base64", async () => {
    mockDocxFixture();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const { container } = render(
      <DocxViewer filePath="/tmp/unreadable.docx" />,
    );
    await waitFor(() => {
      expect(container.textContent).toContain("无法读取文件");
    });
    expect(
      container.querySelector('[data-testid="docx-viewer-content"]'),
    ).toBeNull();
    expect(readBase64CallCount()).toBe(0);
  });

  it("非 Tauri 环境显示既有降级文案且不发请求", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(
      window,
      "__TAURI_INTERNALS__",
    );
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    try {
      const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
      await waitFor(() => {
        expect(container.textContent).toContain("无法预览：非桌面环境");
      });
      expect(invokeMock).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      if (descriptor) {
        Object.defineProperty(window, "__TAURI_INTERNALS__", descriptor);
      }
    }
  });

  it("非字符串异常（Error 对象）显示其 message，而非兜底文案", async () => {
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "get_file_info")
        return Promise.resolve({
          path: "/tmp/bad.docx",
          size: 1024,
          is_dir: false,
          modified: 0,
          created: null,
        });
      return Promise.reject(new Error("boom"));
    });
    const { container } = render(<DocxViewer filePath="/tmp/bad.docx" />);
    await waitFor(() => {
      expect(container.textContent).toContain("boom");
    });
    expect(container.textContent).not.toContain("无法预览：文档渲染失败");
  });
});

describe("docxRender 净化与锚点", () => {
  it("净化：清危险标签 / on* / 远程图片与外部链接，保留本地 data: 图", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <section class="docx"><article>
        <p onclick="alert(1)">ok</p>
        <script>window.__x = 1</script>
        <iframe src="https://evil.example/x"></iframe>
        <link rel="stylesheet" href="https://evil.example/a.css">
        <object data="x"></object><embed src="x">
        <img src="https://evil.example/p.png">
        <img src="data:image/png;base64,AAAA">
        <a href="https://evil.example" target="_blank">remote</a>
        <a href="#local">anchor</a>
      </article></section>`;
    sanitizeDocxDom(host);
    expect(
      host.querySelector("script, iframe, link, object, embed"),
    ).toBeNull();
    expect(host.querySelector("p")?.getAttribute("onclick")).toBeNull();
    const imgs = Array.from(host.querySelectorAll("img"));
    expect(imgs[0].hasAttribute("src")).toBe(false);
    expect(imgs[1].getAttribute("src")).toMatch(/^data:/);
    const links = Array.from(host.querySelectorAll("a"));
    expect(links[0].hasAttribute("href")).toBe(false);
    expect(links[0].hasAttribute("target")).toBe(false);
    expect(links[1].getAttribute("href")).toBe("#local");
  });

  it("锚点：块数相等按 blockIndex 对位", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<section class="docx"><article><p>a</p><p>b</p></article></section>';
    const unit = (
      blockIndex: number,
      contentHash: string,
      blockKey: string,
    ): DocxStructureUnit => ({
      kind: "paragraph",
      headingPath: [],
      blockIndex,
      contentHash,
      blockKey,
    });
    expect(
      applyDocxAnchors(host, [unit(1, "b", "k1"), unit(0, "a", "k0")]),
    ).toBe(2);
    const anchors = Array.from(
      host.querySelectorAll("[data-biaoyue-anchor]"),
    ).map((el) => el.getAttribute("data-biaoyue-anchor"));
    expect(anchors).toEqual(["k0", "k1"]);
  });

  it("锚点：多 section 分片展平全部 article 直子（#3419）", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <section class="docx"><article><p>a</p><p>b</p></article></section>
      <section class="docx"><article><p>c</p></article></section>`;
    const anchors = applyDocxAnchors(host, [
      paragraphUnit(0, "a", "k0"),
      paragraphUnit(1, "b", "k1"),
      paragraphUnit(2, "c", "k2"),
    ]);
    expect(anchors).toBe(3);
    expect(
      Array.from(host.querySelectorAll("[data-biaoyue-anchor]")).map((el) =>
        el.getAttribute("data-biaoyue-anchor"),
      ),
    ).toEqual(["k0", "k1", "k2"]);
  });

  it("锚点：分页多出的空 <p> 按文本跳过并对齐（#3419 slice 99）", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <section class="docx"><article>
        <p></p><p>a</p><p></p><p>b</p>
      </article></section>`;
    const anchors = applyDocxAnchors(host, [
      paragraphUnit(0, "a", "k0"),
      paragraphUnit(1, "b", "k1"),
    ]);
    expect(anchors).toBe(2);
    expect(
      Array.from(host.querySelectorAll("[data-biaoyue-anchor]")).map((el) =>
        el.getAttribute("data-biaoyue-anchor"),
      ),
    ).toEqual(["k0", "k1"]);
  });

  it("锚点：文本无法证明对位时返回 0（不打锚点）", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<section class="docx"><article><p>x</p><p>y</p></article></section>';
    // 单元无文本（runs 空），无法与 DOM 文本对位。
    expect(
      applyDocxAnchors(host, [
        {
          kind: "paragraph",
          headingPath: [],
          blockIndex: 0,
          contentHash: "a",
          blockKey: "k0",
        },
      ]),
    ).toBe(0);
    expect(host.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(0);
  });

  it("锚点：真机多出的非空顶层块被跳过且顺序对位（#3462）", () => {
    // WKWebView 同片多出 3 个非空块（前 / 中 / 尾），dom=6 > units=3。
    const host = document.createElement("div");
    host.innerHTML = `
      <section class="docx"><article>
        <p>前言残留</p>
        <p>a</p>
        <p>中间夹块</p>
        <p>b</p>
        <p>c</p>
        <p>尾部残留</p>
      </article></section>`;
    const anchors = applyDocxAnchors(host, [
      paragraphUnit(0, "a", "k0"),
      paragraphUnit(1, "b", "k1"),
      paragraphUnit(2, "c", "k2"),
    ]);
    expect(anchors).toBe(3);
    expect(
      Array.from(host.querySelectorAll("[data-biaoyue-anchor]")).map((el) =>
        el.getAttribute("data-biaoyue-anchor"),
      ),
    ).toEqual(["k0", "k1", "k2"]);
    expect(host.querySelector('[data-biaoyue-anchor="k0"]')?.textContent).toBe(
      "a",
    );
  });

  it("锚点：8 个额外空 <p> 散布任意位置仍全部对位（#3462）", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <section class="docx"><article>
        <p></p><p></p><p>a</p><p></p><p>b</p><p></p><p></p><p>c</p><p></p><p></p><p></p>
      </article></section>`;
    const anchors = applyDocxAnchors(host, [
      paragraphUnit(0, "a", "k0"),
      paragraphUnit(1, "b", "k1"),
      paragraphUnit(2, "c", "k2"),
    ]);
    expect(anchors).toBe(3);
    expect(
      Array.from(host.querySelectorAll("[data-biaoyue-anchor]")).map((el) =>
        el.getAttribute("data-biaoyue-anchor"),
      ),
    ).toEqual(["k0", "k1", "k2"]);
  });

  it("锚点：段落被拆成两个 DOM 子节点时锚到首节点并继续对位（#3462）", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <section class="docx"><article>
        <p>前</p>
        <p>拆出的一部</p><p>分文本</p>
        <p>后</p>
      </article></section>`;
    const anchors = applyDocxAnchors(host, [
      paragraphUnit(0, "前", "k0"),
      paragraphUnit(1, "拆出的一部分文本", "k1"),
      paragraphUnit(2, "后", "k2"),
    ]);
    expect(anchors).toBe(3);
    const nodes = Array.from(host.querySelectorAll("[data-biaoyue-anchor]"));
    expect(nodes.map((el) => el.getAttribute("data-biaoyue-anchor"))).toEqual([
      "k0",
      "k1",
      "k2",
    ]);
    expect(nodes[1].textContent).toBe("拆出的一部");
    expect(nodes[2].textContent).toBe("后");
  });

  it("锚点：额外块与表格混排时表格仍按 tagName 对位（#3462）", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <section class="docx"><article>
        <p>夹块</p>
        <p>a</p>
        <table><tr><td>t</td></tr></table>
        <p>夹块2</p>
        <p>b</p>
      </article></section>`;
    const tableUnit = (
      blockIndex: number,
      blockKey: string,
    ): DocxStructureUnit => ({
      kind: "table",
      headingPath: [],
      blockIndex,
      contentHash: `t-${blockIndex}`,
      blockKey,
      table: { autoWidth: true, layout: null, borders: {} },
    });
    const anchors = applyDocxAnchors(host, [
      paragraphUnit(0, "a", "k0"),
      tableUnit(1, "kt"),
      paragraphUnit(2, "b", "k2"),
    ]);
    expect(anchors).toBe(3);
    expect(host.querySelector('[data-biaoyue-anchor="kt"]')?.tagName).toBe(
      "TABLE",
    );
    expect(
      Array.from(host.querySelectorAll("[data-biaoyue-anchor]")).map((el) =>
        el.getAttribute("data-biaoyue-anchor"),
      ),
    ).toEqual(["k0", "kt", "k2"]);
  });

  it("锚点：容器内含片 1+ 子容器时只对位本容器 section（#3442）", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <section class="docx"><article>
        <p><span>1</span><span> 引言 1</span></p><p>b</p><p>c</p>
      </article></section>
      <div class="docx-slice" data-slice="1">
        <section class="docx"><article><p>x</p><p>y</p></article></section>
      </div>`;
    const anchors = applyDocxAnchors(host, [
      paragraphUnit(0, "1 引言1", "k0"),
      paragraphUnit(1, "b", "k1"),
      paragraphUnit(2, "c", "k2"),
    ]);
    expect(anchors).toBe(3);
    expect(
      Array.from(host.querySelectorAll("[data-biaoyue-anchor]")).map((el) =>
        el.getAttribute("data-biaoyue-anchor"),
      ),
    ).toEqual(["k0", "k1", "k2"]);
    const slice1 = host.querySelector<HTMLElement>(
      '.docx-slice[data-slice="1"]',
    );
    expect(slice1!.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(0);
  });

  it("锚点：片 1+ 宿主自己的 section 仍全部对位（#3442）", () => {
    const slice1 = document.createElement("div");
    slice1.className = "docx-slice";
    slice1.setAttribute("data-slice", "1");
    slice1.innerHTML = `
      <section class="docx"><article><p>a</p><p>b</p></article></section>
      <section class="docx"><article><p>c</p></article></section>`;
    const anchors = applyDocxAnchors(slice1, [
      paragraphUnit(3, "a", "k3"),
      paragraphUnit(4, "b", "k4"),
      paragraphUnit(5, "c", "k5"),
    ]);
    expect(anchors).toBe(3);
    expect(
      Array.from(slice1.querySelectorAll("[data-biaoyue-anchor]")).map((el) =>
        el.getAttribute("data-biaoyue-anchor"),
      ),
    ).toEqual(["k3", "k4", "k5"]);
  });

  it("锚点：空白差异不阻断文本对位（#3442：runs 拼接 vs DOM 分 span）", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <section class="docx"><article>
        <p><span>1</span><span> 引言 1</span></p>
        <p></p>
        <p>b</p>
      </article></section>`;
    const anchors = applyDocxAnchors(host, [
      paragraphUnit(0, "1 引言1", "k0"),
      paragraphUnit(1, "b", "k1"),
    ]);
    expect(anchors).toBe(2);
    expect(
      Array.from(host.querySelectorAll("[data-biaoyue-anchor]")).map((el) =>
        el.getAttribute("data-biaoyue-anchor"),
      ),
    ).toEqual(["k0", "k1"]);
  });
});

describe("markDocxHeadingNodes 标题编号（#3419）", () => {
  it("有 heading.number 时写 data-biaoyue-heading-num；无 number 不写", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p data-biaoyue-anchor="heading:甲:0:h0">甲</p>
      <p data-biaoyue-anchor="heading:乙:1:h1">乙</p>
    </article></section>`;
    markDocxHeadingNodes(host, [
      {
        kind: "heading",
        headingPath: ["甲"],
        blockIndex: 0,
        contentHash: "h0",
        blockKey: "heading:甲:0:h0",
        heading: { level: 2, runs: [{ text: "甲" }], number: "21.2.4.1" },
      },
      {
        kind: "heading",
        headingPath: ["乙"],
        blockIndex: 1,
        contentHash: "h1",
        blockKey: "heading:乙:1:h1",
        heading: { level: 2, runs: [{ text: "乙" }] },
      },
    ]);
    expect(
      host
        .querySelector('[data-biaoyue-anchor="heading:甲:0:h0"]')
        ?.getAttribute("data-biaoyue-heading-num"),
    ).toBe("21.2.4.1");
    expect(
      host
        .querySelector('[data-biaoyue-anchor="heading:乙:1:h1"]')
        ?.hasAttribute("data-biaoyue-heading-num"),
    ).toBe(false);
  });
});

describe("enhanceDocxLayout 版面增强", () => {
  it("缺省页边距补回、左对齐正文改两端对齐；标题 / 居中 / 目录行保持原样", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx" style="width: 595pt"><article>
      <p id="body" style="text-align: left">正文段落</p>
      <p id="center" style="text-align: center">居中标题</p>
      <p id="heading" class="docx_heading1">一级标题</p>
      <p id="toc"><span class="docx-tab-stop"> </span><span>1</span></p>
    </article></section>`;
    enhanceDocxLayout(host);
    const section = host.querySelector("section.docx") as HTMLElement;
    expect(section.style.padding).toBe("72pt 90pt");
    expect((host.querySelector("#body") as HTMLElement).style.textAlign).toBe(
      "justify",
    );
    expect((host.querySelector("#center") as HTMLElement).style.textAlign).toBe(
      "center",
    );
    expect(
      (host.querySelector("#heading") as HTMLElement).style.textAlign,
    ).not.toBe("justify");
    expect((host.querySelector("#toc") as HTMLElement).style.textAlign).toBe(
      "",
    );
  });

  it("已声明 padding 的多页 section 不覆盖原边距，后续页同样应用对齐", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx" style="padding: 10pt 20pt"><article>
      <p id="p1" style="text-align: left">第一页</p>
    </article></section>
    <section class="docx" style="width: 595pt"><article>
      <p id="p2" style="text-align: left">第二页</p>
    </article></section>`;
    enhanceDocxLayout(host);
    const sections = host.querySelectorAll<HTMLElement>("section.docx");
    expect(sections[0].style.padding).toBe("10pt 20pt");
    expect(sections[1].style.padding).toBe("72pt 90pt");
    expect((host.querySelector("#p1") as HTMLElement).style.textAlign).toBe(
      "justify",
    );
    expect((host.querySelector("#p2") as HTMLElement).style.textAlign).toBe(
      "justify",
    );
  });

  // #3473：enhanceDocxLayout 不再读 getComputedStyle（33MB 文档数千段强制样式
  // 解析是 postMs 主要来源）。用探针断言它根本不被调用。
  it("两端对齐只读内联 text-align，不调用 getComputedStyle", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p id="left" style="text-align: left">左对齐</p>
      <p id="none">未声明</p>
      <p id="center" style="text-align: center">居中</p>
    </article></section>`;
    const spy = vi.spyOn(window, "getComputedStyle");
    enhanceDocxLayout(host);
    expect(spy).not.toHaveBeenCalled();
    expect((host.querySelector("#left") as HTMLElement).style.textAlign).toBe(
      "justify",
    );
    expect((host.querySelector("#none") as HTMLElement).style.textAlign).toBe(
      "justify",
    );
    expect((host.querySelector("#center") as HTMLElement).style.textAlign).toBe(
      "center",
    );
    spy.mockRestore();
  });
});

describe("#3519 目录行 / 图片块标记与对齐", () => {
  function tocHost(): HTMLElement {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p id="toc"><span>标题</span><span><span class="docx-tab-stop"> </span></span><span>12</span></p>
      <p id="img"><span><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt=""></span></p>
      <p id="mixed">说明<span><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt=""></span></p>
      <p id="plain">正文段落</p>
    </article></section>`;
    return host;
  }

  it("enhanceDocxLayout 标记目录行与纯图片段落，含图+文字不标记", () => {
    const host = tocHost();
    enhanceDocxLayout(host);
    expect(host.querySelector("#toc")?.hasAttribute("data-docx-toc-line")).toBe(
      true,
    );
    expect(
      host.querySelector("#img")?.hasAttribute("data-docx-image-block"),
    ).toBe(true);
    expect(
      host.querySelector("#mixed")?.hasAttribute("data-docx-image-block"),
    ).toBe(false);
    expect(
      host.querySelector("#plain")?.hasAttribute("data-docx-image-block"),
    ).toBe(false);
    // 目录行不参与两端对齐；纯图片段落写内联 center 兜底（#3528）。
    expect((host.querySelector("#toc") as HTMLElement).style.textAlign).toBe(
      "",
    );
    expect((host.querySelector("#img") as HTMLElement).style.textAlign).toBe(
      "center",
    );
  });

  function mockRangeRight(right: number): () => void {
    const proto = Range.prototype as unknown as {
      getBoundingClientRect?: () => DOMRect;
    };
    const original = proto.getBoundingClientRect;
    proto.getBoundingClientRect = () => rect(right);
    return () => {
      if (original) proto.getBoundingClientRect = original;
      else delete proto.getBoundingClientRect;
    };
  }

  function rect(right: number): DOMRect {
    return {
      right,
      width: 0,
      left: 0,
      top: 0,
      bottom: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  }

  it("alignDocxTocLines 用行右缘与页码右缘的缺口写 --docx-toc-space", () => {
    const host = tocHost();
    enhanceDocxLayout(host);
    const line = host.querySelector("#toc") as HTMLElement;
    vi.spyOn(line, "getBoundingClientRect").mockImplementation(() => rect(700));
    const restore = mockRangeRight(276);
    try {
      alignDocxTocLines(host);
    } finally {
      restore();
    }
    const tab = line.querySelector(".docx-tab-stop") as HTMLElement;
    expect(tab.style.getPropertyValue("--docx-toc-space")).toBe("424px");
    expect(tab.textContent).toBe("\u00a0");
  });

  it("alignDocxTocLines 缺口小数向下取整，避免亚像素溢出触发换行", () => {
    const host = tocHost();
    enhanceDocxLayout(host);
    const line = host.querySelector("#toc") as HTMLElement;
    vi.spyOn(line, "getBoundingClientRect").mockImplementation(() =>
      rect(700.8),
    );
    const restore = mockRangeRight(276.2);
    try {
      alignDocxTocLines(host);
    } finally {
      restore();
    }
    expect(
      (
        line.querySelector(".docx-tab-stop") as HTMLElement
      ).style.getPropertyValue("--docx-toc-space"),
    ).toBe("424px");
  });

  it("enhanceDocxLayout 标记表格单元格内的纯图片段落", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <table><tr><td><p id="tdimg"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt=""></p></td></tr></table>
    </article></section>`;
    enhanceDocxLayout(host);
    const tdimg = host.querySelector("#tdimg") as HTMLElement;
    expect(tdimg.hasAttribute("data-docx-image-block")).toBe(true);
    expect(tdimg.style.textAlign).toBe("center");
  });

  it("alignDocxTocLines 在 jsdom 零几何下不写属性（无操作）", () => {
    const host = tocHost();
    enhanceDocxLayout(host);
    alignDocxTocLines(host);
    expect(
      (
        host.querySelector(".docx-tab-stop") as HTMLElement
      ).style.getPropertyValue("--docx-toc-space"),
    ).toBe("");
  });

  it("alignDocxTocLines 缺口为负时收敛到 0，页码不越过行右缘", () => {
    const host = tocHost();
    enhanceDocxLayout(host);
    const line = host.querySelector("#toc") as HTMLElement;
    vi.spyOn(line, "getBoundingClientRect").mockImplementation(() => rect(300));
    const restore = mockRangeRight(500);
    try {
      alignDocxTocLines(host);
    } finally {
      restore();
    }
    expect(
      (
        line.querySelector(".docx-tab-stop") as HTMLElement
      ).style.getPropertyValue("--docx-toc-space"),
    ).toBe("0px");
  });

  // #3528：SS26 目录行 tab 与页码在同一 run（同一 span），旧实现按
  // last.contains(tab) 跳过整行。这里断言同 run 结构也写 --docx-toc-space。
  it("alignDocxTocLines 同 run（tab 与页码同 span）仍写 --docx-toc-space", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p id="toc"><span>1. Collection Overview</span><span><span class="docx-tab-stop"> </span>3</span></p>
    </article></section>`;
    enhanceDocxLayout(host);
    const line = host.querySelector("#toc") as HTMLElement;
    vi.spyOn(line, "getBoundingClientRect").mockImplementation(() => rect(700));
    const restore = mockRangeRight(276);
    try {
      alignDocxTocLines(host);
    } finally {
      restore();
    }
    expect(
      (
        line.querySelector(".docx-tab-stop") as HTMLElement
      ).style.getPropertyValue("--docx-toc-space"),
    ).toBe("424px");
  });

  // tab 之后无内容（tab 是行内最后一个元素）时不右推，避免撑出空白尾部。
  it("alignDocxTocLines tab 后无内容时不写 --docx-toc-space", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p id="toc"><span>标题</span><span><span class="docx-tab-stop"> </span></span></p>
    </article></section>`;
    enhanceDocxLayout(host);
    const line = host.querySelector("#toc") as HTMLElement;
    vi.spyOn(line, "getBoundingClientRect").mockImplementation(() => rect(700));
    const restore = mockRangeRight(700);
    try {
      alignDocxTocLines(host);
    } finally {
      restore();
    }
    expect(
      (
        line.querySelector(".docx-tab-stop") as HTMLElement
      ).style.getPropertyValue("--docx-toc-space"),
    ).toBe("");
  });
});

describe("DocxViewer 缩放工具条", () => {
  it("preview-scale 放大 .docx-body（含缩放条），不产生第二个查看器", async () => {
    mockDocxFixture();
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
        structure.length,
      );
    });
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="viewer-zoom-bar"]'),
      ).not.toBeNull();
    });
    // 用原生事件驱动 App 级 preview-scale 通道。
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    await waitFor(() => {
      const body = container.querySelector(".docx-body") as HTMLElement;
      expect(parseFloat(body.style.zoom)).toBeCloseTo(1.1, 2);
    });
    expect(
      container.querySelector('[data-testid="viewer-zoom-value"]')?.textContent,
    ).toBe("110%");
  });
});

describe("docx 表格样式 / 深色主题 / 大纲", () => {
  function tableUnit(info: DocxTableInfo): DocxStructureUnit {
    return {
      kind: "table",
      headingPath: [],
      blockIndex: 0,
      contentHash: "t-0",
      blockKey: "table::0:t-0",
      table: info,
    };
  }

  it("用 Rust 下发的 units[].table 把网格线 / auto 宽度写回表格 DOM", () => {
    const info: DocxTableInfo = {
      autoWidth: true,
      layout: null,
      borders: {
        top: { none: false, css: "0.5pt solid #000000", color: "#000000" },
        left: { none: false, css: "0.5pt solid #000000", color: "#000000" },
        bottom: { none: false, css: "0.5pt solid #000000", color: "#000000" },
        right: { none: false, css: "0.5pt solid #000000", color: "#000000" },
        insideH: { none: false, css: "0.5pt solid #000000", color: "#000000" },
        insideV: { none: false, css: "0.5pt solid #000000", color: "#000000" },
      },
    };
    const host = document.createElement("div");
    host.innerHTML =
      "<table><tbody><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></tbody></table>";
    applyDocxTableInfo(host, [tableUnit(info)]);
    const table = host.querySelector("table") as HTMLTableElement;
    expect(table.getAttribute("data-docx-table-autowidth")).toBe("true");
    const cells = Array.from(host.querySelectorAll("td")) as HTMLElement[];
    // 内部横向 / 纵向网格线均补齐（docx-preview 原本漏掉 insideH/insideV）。
    expect(cells[0].style.borderBottom).toContain("solid");
    expect(cells[0].style.borderRight).toContain("solid");
    expect(cells[1].style.borderRight).toContain("solid");
  });

  it("固定布局表格写回 tableLayout=fixed，不标记 auto 宽度", () => {
    const info: DocxTableInfo = {
      autoWidth: false,
      layout: "fixed",
      borders: {},
    };
    const host = document.createElement("div");
    host.innerHTML = "<table><tbody><tr><td>A</td></tr></tbody></table>";
    applyDocxTableInfo(host, [tableUnit(info)]);
    const table = host.querySelector("table") as HTMLTableElement;
    expect(table.getAttribute("data-docx-table-autowidth")).toBeNull();
    expect(table.style.tableLayout).toBe("fixed");
  });

  it("深色主题标记浅底 / 深字 / 深边框节点（不改亮色主题行为）", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article><table><tr>
      <td style="background-color: rgb(241, 241, 241); color: rgb(0, 0, 0); border-top: 0.5pt solid rgb(0, 0, 0)">表头</td>
    </tr></table></article></section>`;
    const td = host.querySelector("td") as HTMLElement;
    markDocxThemeColors(host);
    expect(td.getAttribute("data-docx-light-bg")).toBe("true");
    expect(td.getAttribute("data-docx-dark-fg")).toBe("true");
    expect(td.getAttribute("data-docx-border-top")).toBe("true");
    expect(td.style.getPropertyValue("--docx-orig-bg")).toBe(
      "rgb(241, 241, 241)",
    );
    expect(td.style.getPropertyValue("--docx-orig-border-top")).toBe(
      "rgb(0, 0, 0)",
    );
  });

  // #3473：真机 4.1.1 正文 span 写 `color: black`（CSS 命名色），旧 parseCssColor
  // 只认 rgb()/hex → 不打 data-docx-dark-fg → 深色主题下仍是黑字。
  it("深色主题识别 CSS 命名色：color: black 打 data-docx-dark-fg + 原始色", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p>功能名称：部门管理（orgDepartment）<span style="color: black">黑字</span></p>
    </article></section>`;
    const span = host.querySelector("span") as HTMLElement;
    markDocxThemeColors(host);
    expect(span.getAttribute("data-docx-dark-fg")).toBe("true");
    expect(span.style.getPropertyValue("--docx-orig-fg")).toBe("rgb(0, 0, 0)");
  });

  it("CSS 命名色解析覆盖常见名（white/gray/navy/teal/maroon 等）", () => {
    expect(__parseCssColorForTests("black")).toEqual({
      r: 0,
      g: 0,
      b: 0,
      a: 1,
    });
    expect(__parseCssColorForTests("white")).toEqual({
      r: 255,
      g: 255,
      b: 255,
      a: 1,
    });
    expect(__parseCssColorForTests("gray")).toEqual({
      r: 128,
      g: 128,
      b: 128,
      a: 1,
    });
    expect(__parseCssColorForTests("grey")).toEqual({
      r: 128,
      g: 128,
      b: 128,
      a: 1,
    });
    expect(__parseCssColorForTests("navy")).toEqual({
      r: 0,
      g: 0,
      b: 128,
      a: 1,
    });
    expect(__parseCssColorForTests("teal")).toEqual({
      r: 0,
      g: 128,
      b: 128,
      a: 1,
    });
    expect(__parseCssColorForTests("maroon")).toEqual({
      r: 128,
      g: 0,
      b: 0,
      a: 1,
    });
    // 大小写不敏感；rgb()/hex 仍可用；未知值返回 null。
    expect(__parseCssColorForTests("BLACK")).toEqual({
      r: 0,
      g: 0,
      b: 0,
      a: 1,
    });
    expect(__parseCssColorForTests("rgb(1, 2, 3)")).toEqual({
      r: 1,
      g: 2,
      b: 3,
      a: 1,
    });
    expect(__parseCssColorForTests("#000000")).toEqual({
      r: 0,
      g: 0,
      b: 0,
      a: 1,
    });
    expect(__parseCssColorForTests("not-a-color")).toBeNull();
    expect(__parseCssColorForTests("transparent")).toBeNull();
  });

  // #3528：表格单元格只有纯白才算纸张中性底；F7F7F7 等浅色是作者底纹，
  // 必须走 light-bg 并保留内联 background（否则被 paper-bg !important 抹平）。
  it("表格单元格 F7F7F7 保留底纹走 light-bg，纯白 FFFFFF 仍标 paper-bg", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article><table><tr>
      <td id="light" style="background-color: rgb(247, 247, 247)">浅底</td>
      <td id="white" style="background-color: rgb(255, 255, 255)">纯白</td>
    </tr></table></article></section>`;
    const light = host.querySelector("#light") as HTMLElement;
    const white = host.querySelector("#white") as HTMLElement;
    markDocxThemeColors(host);
    expect(light.getAttribute("data-docx-light-bg")).toBe("true");
    expect(light.getAttribute("data-docx-paper-bg")).toBeNull();
    expect(light.style.getPropertyValue("--docx-orig-bg")).toBe(
      "rgb(247, 247, 247)",
    );
    expect(light.style.backgroundColor).toBe("rgb(247, 247, 247)");
    expect(white.getAttribute("data-docx-paper-bg")).toBe("true");
    expect(white.getAttribute("data-docx-light-bg")).toBeNull();
  });

  it("纯白底纹（Word shd FFFFFF）标记为纸张中性底，不生成白色色块", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p style="background-color: rgb(255, 255, 255)"><span style="background-color: rgb(255, 255, 255)">正文</span></p>
    </article></section>`;
    const p = host.querySelector("p") as HTMLElement;
    const span = host.querySelector("span") as HTMLElement;
    markDocxThemeColors(host);
    expect(p.getAttribute("data-docx-paper-bg")).toBe("true");
    expect(span.getAttribute("data-docx-paper-bg")).toBe("true");
    expect(p.getAttribute("data-docx-light-bg")).toBeNull();
    expect(span.getAttribute("data-docx-light-bg")).toBeNull();
  });

  it("大纲匹配结构层 heading 并跳过未带标记的普通段落 / TOC 文本", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p>章节一 1</p>
      <p><span id="heading_0"></span>章节一</p>
      <p>正文内容</p>
      <p>1.1 小节</p>
    </article></section>`;
    const units: DocxStructureUnit[] = [
      {
        kind: "heading",
        headingPath: ["章节一"],
        blockIndex: 0,
        contentHash: "h1",
        blockKey: "heading:章节一:0:h1",
        heading: { level: 2, runs: [{ text: "章节一" }] },
      },
      {
        kind: "paragraph",
        headingPath: ["章节一"],
        blockIndex: 1,
        contentHash: "p1",
        blockKey: "paragraph:章节一:1:p1",
      },
      {
        kind: "heading",
        headingPath: ["章节一"],
        blockIndex: 2,
        contentHash: "h2",
        blockKey: "heading:章节一:2:h2",
        heading: { level: 3, runs: [{ text: "1.1 小节" }] },
      },
    ];
    const entries = buildDocxOutline(host, units);
    expect(entries.map((e) => e.text)).toEqual(["章节一", "1.1 小节"]);
    expect(entries.map((e) => e.level)).toEqual([2, 3]);
    expect(entries[0].key).toBe("heading:章节一:0:h1");
    expect(
      host.querySelector('[data-docx-outline-key="heading:章节一:2:h2"]')
        ?.textContent,
    ).toBe("1.1 小节");
  });

  it("大纲标题显示 ::before 里的多级 counter 编号（1.1.1）", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p>三级小节</p>
    </article></section>`;
    mockDocxHeadingBefore({
      三级小节:
        '"" counter(docx-num-1-0) "." counter(docx-num-1-1) "." counter(docx-num-1-2) "  "',
    });
    const entries = buildDocxOutline(host, [
      headingStructureUnit("三级小节", 3, 0),
    ]);
    expect(entries.map((e) => e.text)).toEqual(["1.1.1 三级小节"]);
    expect(entries[0].key).toBe("heading:三级小节:0:h-0");
  });

  it("大纲标题显示一级「第 X 章」counter 编号", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article><p>总则</p></article></section>`;
    mockDocxHeadingBefore({
      总则: '"第 " counter(docx-num-1-0) " 章"',
    });
    const entries = buildDocxOutline(host, [
      headingStructureUnit("总则", 1, 0),
    ]);
    expect(entries.map((e) => e.text)).toEqual(["第 1 章 总则"]);
  });

  it("大纲标题兼容已解析的 ::before 字面量编号", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p>小节甲</p>
      <p>小节乙</p>
    </article></section>`;
    mockDocxHeadingBefore({
      小节甲: '"2.3"',
      小节乙: '"1\\a0.4"',
    });
    const entries = buildDocxOutline(host, [
      headingStructureUnit("小节甲", 2, 0),
      headingStructureUnit("小节乙", 2, 1),
    ]);
    expect(entries.map((e) => e.text)).toEqual([
      "2.3 小节甲",
      "1\u00a0.4 小节乙",
    ]);
  });

  it("大纲标题无 ::before 时保持纯文本", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p>无编号甲</p>
      <p>无编号乙</p>
      <p>无编号丙</p>
    </article></section>`;
    mockDocxHeadingBefore({
      无编号甲: "none",
      无编号乙: "normal",
      无编号丙: "",
    });
    const entries = buildDocxOutline(host, [
      headingStructureUnit("无编号甲", 1, 0),
      headingStructureUnit("无编号乙", 2, 1),
      headingStructureUnit("无编号丙", 3, 2),
    ]);
    expect(entries.map((e) => e.text)).toEqual([
      "无编号甲",
      "无编号乙",
      "无编号丙",
    ]);
  });

  it("大纲编号层级回退时重置子级计数（1.1.1 → 1.2）", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p>第一章</p>
      <p>第一节</p>
      <p>第一小节</p>
      <p>第二节</p>
    </article></section>`;
    mockDocxHeadingBefore({
      第一章: '"" counter(docx-num-1-0) "  "',
      第一节: '"" counter(docx-num-1-0) "." counter(docx-num-1-1) "  "',
      第一小节:
        '"" counter(docx-num-1-0) "." counter(docx-num-1-1) "." counter(docx-num-1-2) "  "',
      第二节: '"" counter(docx-num-1-0) "." counter(docx-num-1-1) "  "',
    });
    const entries = buildDocxOutline(host, [
      headingStructureUnit("第一章", 1, 0),
      headingStructureUnit("第一节", 2, 1),
      headingStructureUnit("第一小节", 3, 2),
      headingStructureUnit("第二节", 2, 3),
    ]);
    expect(entries.map((e) => e.text)).toEqual([
      "1 第一章",
      "1.1 第一节",
      "1.1.1 第一小节",
      "1.2 第二节",
    ]);
  });

  it("标题节点与其内联颜色 run 打 data-docx-heading；普通段落不打", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p>章节一 <span style="color: black">一</span></p>
      <p>正文段落 <span style="color: black">黑字</span></p>
    </article></section>`;
    buildDocxOutline(host, [headingStructureUnit("章节一 一", 1, 0)]);
    const heading = Array.from(host.querySelectorAll("p")).find((p) =>
      (p.textContent ?? "").startsWith("章节一"),
    ) as HTMLElement;
    const body = Array.from(host.querySelectorAll("p")).find((p) =>
      (p.textContent ?? "").startsWith("正文段落"),
    ) as HTMLElement;
    expect(heading.getAttribute("data-docx-heading")).toBe("true");
    const headingRun = heading.querySelector("span") as HTMLElement;
    expect(headingRun.getAttribute("data-docx-heading")).toBe("true");
    expect(body.hasAttribute("data-docx-heading")).toBe(false);
    expect(
      (body.querySelector("span") as HTMLElement).hasAttribute(
        "data-docx-heading",
      ),
    ).toBe(false);
  });

  it("无内联颜色的标题只标节点本身", () => {
    const host = document.createElement("div");
    host.innerHTML = `<section class="docx"><article>
      <p>纯文本标题</p>
    </article></section>`;
    buildDocxOutline(host, [headingStructureUnit("纯文本标题", 2, 0)]);
    const heading = host.querySelector("p") as HTMLElement;
    expect(heading.getAttribute("data-docx-heading")).toBe("true");
    expect(heading.querySelectorAll("[data-docx-heading]").length).toBe(0);
  });

  it("DocxViewer 打开后展示大纲侧栏，按钮可收起 / 展开", async () => {
    mockDocxFixture();
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="docx-outline"]'),
      ).not.toBeNull();
    });
    const items = container.querySelectorAll(
      '[data-testid="docx-outline-item"]',
    );
    expect(items.length).toBeGreaterThan(0);
    expect(container.textContent).toContain("Sample Fidelity Document");
    const toggle = container.querySelector(
      '[data-testid="docx-outline-toggle"]',
    ) as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    toggle.click();
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="docx-outline"]'),
      ).toBeNull();
    });
  });
});
