import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import { browserExtract } from "../lib/browserHost";

describe("browserExtract 只读提取桥（browser-agent-evidence-6a 1.1）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("转发表签与模式到 browser_extract 命令并返回选区形状", async () => {
    invokeMock.mockResolvedValue({
      mode: "selection",
      title: "示例页",
      url: "https://example.com/a",
      text: "选中文本",
      rect: { x: 10, y: 20, w: 30, h: 40 },
      gaps: [],
    });

    const res = await browserExtract("tab-1", "selection");

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("browser_extract", {
      tabId: "tab-1",
      mode: "selection",
    });
    expect(res.mode).toBe("selection");
    expect(res.title).toBe("示例页");
    expect(res.url).toBe("https://example.com/a");
    expect(res.text).toBe("选中文本");
    expect(Object.keys(res.rect ?? {}).sort()).toEqual(["h", "w", "x", "y"]);
    expect(res.gaps).toEqual([]);
  });

  it("page 结果保留 blocks / quality / gaps（含 iframe 缺口）", async () => {
    invokeMock.mockResolvedValue({
      mode: "page",
      title: "文章标题",
      url: "https://example.com/post",
      blocks: [
        { id: "b-1", kind: "heading", text: "标题", headingPath: ["标题"] },
        { id: "b-2", kind: "paragraph", text: "正文段落", headingPath: ["标题"] },
      ],
      quality: 0.82,
      gaps: ["iframe: 1 个 iframe 内容未提取"],
    });

    const res = await browserExtract("tab-2", "page");

    expect(res.mode).toBe("page");
    expect(res.blocks?.length).toBeGreaterThanOrEqual(1);
    expect(res.blocks?.[0].id).toBe("b-1");
    expect(res.blocks?.[1].kind).toBe("paragraph");
    expect(res.quality).toBeGreaterThanOrEqual(0);
    expect(res.quality).toBeLessThanOrEqual(1);
    expect(res.gaps).toContain("iframe: 1 个 iframe 内容未提取");
  });

  it("超限截断结果保留 truncated 缺口标识", async () => {
    invokeMock.mockResolvedValue({
      mode: "page",
      title: "长文",
      url: "https://example.com/long",
      blocks: [{ id: "b-1", kind: "paragraph", text: "前缀…[truncated]" }],
      quality: 0.5,
      gaps: ["truncated: 提取负载超过 64KB，已截断"],
    });

    const res = await browserExtract("tab-3", "page");

    expect(res.gaps.some((g) => g.startsWith("truncated"))).toBe(true);
    expect(res.blocks?.[0].text).toContain("前缀");
  });

  it("gaps 缺失时归一化为空数组，命令错误原样透传", async () => {
    invokeMock.mockResolvedValueOnce({
      mode: "page",
      title: "t",
      url: "https://example.com",
      blocks: [{ id: "b-1", kind: "paragraph", text: "x" }],
      quality: 0.1,
    });
    const res = await browserExtract("tab-4", "page");
    expect(res.gaps).toEqual([]);

    invokeMock.mockRejectedValueOnce("提取超时（页面可能受 CSP 或脚本注入限制）");
    await expect(browserExtract("tab-4", "selection")).rejects.toBe(
      "提取超时（页面可能受 CSP 或脚本注入限制）",
    );
  });
});
