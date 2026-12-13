// #2378：图片预览态只显示占位框。
//
// 真根因：`resolveDocMediaHref` 在「非 Tauri / 未保存文档 / 路径无目录分量」
// 时返回 null（mediaUrl.ts 契约明写「调用方应退回文字回退，而不是放一个必然
// 404 的 src」），但 `renderers/markdown.ts` 的 image renderer 用
// `activeResolveMedia?.(href) ?? href` 把 null 兜底成**原始相对 href**，
// 于是输出 `<img src="assets/pic.png">` → dev server 404 → 裂图/占位。
//
// 编辑态已有正确做法（image.ts:94-124 `appendUnresolvedPlaceholder`：显式占位
// 节点 + 原文路径，注释明写「取代旧做法（把原始相对路径直接写进 src）」）。
// 预览态须收敛到同一口径：解析不出就出显式占位，绝不输出裸相对 src。
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import { renderMarkdown, wireMediaFallbacks } from "../renderers/markdown";
import { resolveDocMediaHref } from "../lib/mediaUrl";
import FloatingPreview from "../components/Preview/FloatingPreview";
import { useStore } from "../stores";

const INTERNALS_KEY = "__TAURI_INTERNALS__" as keyof Window & string;

describe("#2378 预览态图片解析失败不再输出裸相对 src", () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    cleanup();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("resolveMedia 返回 null 时不出 <img>，出显式占位并保留原路径", () => {
    const html = renderMarkdown("![pic](assets/pic.png)", {
      resolveMedia: () => null,
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain('src="assets/pic.png"');
    expect(html).toContain("preview-media-unresolved");
    expect(html).toContain("assets/pic.png");
  });

  it("无 resolveMedia 时按既有行为出 <img>（真实调用方都传 resolver）", () => {
    const html = renderMarkdown("![pic](assets/pic.png)");
    expect(html).toContain("<img");
    expect(html).toContain('src="assets/pic.png"');
  });

  it("解析成功时仍出 <img src=asset://>（不回归）", () => {
    const html = renderMarkdown("![pic](assets/pic.png)", {
      resolveMedia: () => "asset://localhost/%2Fvault%2Fassets%2Fpic.png",
    });
    expect(html).toContain("<img");
    expect(html).toContain("asset://localhost/%2Fvault%2Fassets%2Fpic.png");
    expect(html).not.toContain("preview-media-unresolved");
  });

  it("外部链接不经 resolveMedia，原样出 <img>（远程图片不被改写）", () => {
    const html = renderMarkdown("![pic](https://a.com/x.png)", {
      resolveMedia: () => null,
    });
    expect(html).toContain("<img");
    expect(html).toContain("https://a.com/x.png");
    expect(html).not.toContain("preview-media-unresolved");
  });

  it("iframe 嵌入（pdf/html/web）解析失败时不回退裸相对 data-embed-src", () => {
    const html = renderMarkdown("![doc](assets/doc.pdf)", {
      resolveMedia: () => null,
    });
    expect(html).not.toContain('data-embed-src="assets/doc.pdf"');
    expect(html).toContain("preview-media-unresolved");
  });
});

describe("#2543 远程/无扩展名图片渲染为 img 而非 iframe", () => {
  it("无扩展名带 query 的 http URL 出 <img>，不进 preview-embed-iframe", () => {
    const html = renderMarkdown(
      "![图](https://cdn.feishu.cn/x?code=abc&token=xyz)",
    );
    expect(html).toContain("<img");
    expect(html).toContain("preview-remote-image");
    expect(html).toContain("https://cdn.feishu.cn/x?code=abc&amp;token=xyz");
    expect(html).not.toContain("preview-embed-iframe");
    expect(html).not.toContain("preview-embed-attachment");
  });

  it("带图片扩展名的远程 URL 仍出 <img>", () => {
    const html = renderMarkdown("![图](https://a.com/x.png)");
    expect(html).toContain("<img");
    expect(html).not.toContain("preview-embed-iframe");
  });

  it("远程 .pdf 仍走 iframe 内嵌（不回归）", () => {
    const html = renderMarkdown("![doc](https://a.com/doc.pdf)");
    expect(html).toContain("preview-embed-iframe");
    expect(html).not.toContain("<img");
  });

  it("本地无扩展名附件仍走文件卡（不回归）", () => {
    const html = renderMarkdown("![附件](assets/archive)");
    expect(html).toContain("preview-embed-attachment");
    expect(html).not.toContain("<img");
  });
});

describe("#2378 resolveDocMediaHref 契约", () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("未保存文档（docPath=null）返回 null，调用方据此出占位", () => {
    expect(resolveDocMediaHref("assets/pic.png", null)).toBeNull();
  });

  it("非 Tauri 环境返回 null", () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    expect(resolveDocMediaHref("assets/pic.png", "/vault/note.md")).toBeNull();
  });

  it("已保存文档 + Tauri 解析出 asset://", () => {
    const url = resolveDocMediaHref("assets/pic.png", "/vault/note.md");
    expect(url?.startsWith("asset://")).toBe(true);
  });
});

describe("#2378 FloatingPreview 图片走真实 img", () => {
  beforeEach(() => {
    useStore.getState().reset();
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    cleanup();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("桌面环境渲染 img 且 src 为 asset://，不落占位框", () => {
    actOpenPreview("/tmp/pic.png");
    render(<FloatingPreview onOpenPath={async () => {}} />);
    const img = document.querySelector('[data-testid="preview-media"] img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src")).toContain("asset://");
    expect(
      document.querySelector('[data-testid="preview-media-placeholder"]'),
    ).toBeNull();
  });

  it("非 Tauri 环境落占位框，不渲染 img（既有契约不回归）", () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    actOpenPreview("/tmp/pic.png");
    render(<FloatingPreview onOpenPath={async () => {}} />);
    expect(
      document.querySelector('[data-testid="preview-media-placeholder"]'),
    ).not.toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("#2543 媒体加载失败兜底", () => {
  afterEach(() => {
    cleanup();
  });

  it("远程图片 error → 换成可点开的回退卡", () => {
    const host = document.createElement("div");
    const img = document.createElement("img");
    img.className = "preview-remote-image";
    img.setAttribute("src", "https://cdn.feishu.cn/x?code=abc");
    host.appendChild(img);
    document.body.appendChild(host);

    wireMediaFallbacks(host);
    img.dispatchEvent(new Event("error"));

    const card = host.querySelector(".preview-media-fallback");
    expect(card).not.toBeNull();
    expect(host.querySelector("img")).toBeNull();
    const open = host.querySelector(".preview-media-fallback-open");
    expect(open?.getAttribute("href")).toBe("https://cdn.feishu.cn/x?code=abc");
  });

  it("音频 error → 换成回退卡", () => {
    const host = document.createElement("div");
    const audio = document.createElement("audio");
    audio.setAttribute("src", "https://a.com/c.ogg");
    host.appendChild(audio);
    document.body.appendChild(host);

    wireMediaFallbacks(host);
    audio.dispatchEvent(new Event("error"));

    expect(host.querySelector(".preview-media-fallback")).not.toBeNull();
    expect(host.querySelector("audio")).toBeNull();
  });
});

function actOpenPreview(path: string) {
  act(() => {
    useStore.getState().openPreview({
      path,
      title: path.split("/").pop() ?? path,
      x: 300,
      y: 100,
      w: 320,
      h: 240,
      flippedX: false,
      flippedY: false,
      source: "rail",
    });
  });
}
