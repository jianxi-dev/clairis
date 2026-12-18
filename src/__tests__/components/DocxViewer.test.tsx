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
import DocxViewer from "../../components/Content/DocxViewer";
import {
  applyDocxAnchors,
  sanitizeDocxDom,
  type DocxStructureUnit,
} from "../../lib/docxRender";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 本文件在 src/__tests__/components/ 下，仓库根需回三级。
const repoRoot = path.resolve(__dirname, "../../..");
const fixturePath = path.join(
  repoRoot,
  "e2e/fixtures/viewers/sample-fidelity.docx",
);
const fixtureBase64 = fs.readFileSync(fixturePath).toString("base64");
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

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
}));

/** 让 invoke 按命令返回：字节走夹具，结构走夹具快照，其余拒绝。 */
function mockDocxFixture() {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === "read_file_base64") return Promise.resolve(fixtureBase64);
    if (cmd === "read_docx_structure_document")
      return Promise.resolve(structure);
    return Promise.reject(new Error(`unexpected command ${cmd}`));
  });
}

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  cleanup();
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
  it("取字节 + 结构锚点两个命令，渲染出正文与锚点", async () => {
    mockDocxFixture();
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      expect(container.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(
        structure.length,
      );
    });
    expect(invokeMock).toHaveBeenCalledWith("read_file_base64", {
      path: "/tmp/a.docx",
    });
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

  it("本地嵌入图渲染为 data: URL（useBase64URL）", async () => {
    mockDocxFixture();
    const { container } = render(<DocxViewer filePath="/tmp/a.docx" />);
    await waitFor(() => {
      const img = container.querySelector("img");
      expect(img?.getAttribute("src")?.startsWith("data:")).toBe(true);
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

  it("锚点：块数不等不打锚点；匹配时按 blockIndex 对位", () => {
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
    expect(applyDocxAnchors(host, [unit(0, "a", "k0")])).toBe(0);
    expect(host.querySelectorAll("[data-biaoyue-anchor]")).toHaveLength(0);

    expect(
      applyDocxAnchors(host, [unit(1, "b", "k1"), unit(0, "a", "k0")]),
    ).toBe(2);
    const anchors = Array.from(
      host.querySelectorAll("[data-biaoyue-anchor]"),
    ).map((el) => el.getAttribute("data-biaoyue-anchor"));
    expect(anchors).toEqual(["k0", "k1"]);
  });
});
