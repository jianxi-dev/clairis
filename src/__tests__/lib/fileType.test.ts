import { describe, expect, it } from "vitest";
import { TYPE_COLORS, fileTypeOf, iconOfType } from "../../lib/fileType";
import { ICONS } from "../../ui/icons";

describe("文件类型 → 图标 / 类型色（layout-portal 1.1）", () => {
  it("8 类扩展名各自归到正确的类型", () => {
    expect(fileTypeOf("/a/b.md")).toBe("markdown");
    expect(fileTypeOf("x.html")).toBe("html");
    expect(fileTypeOf("x.txt")).toBe("text");
    expect(fileTypeOf("x.pdf")).toBe("pdf");
    expect(fileTypeOf("x.mp4")).toBe("video");
    expect(fileTypeOf("x.png")).toBe("image");
    expect(fileTypeOf("x.ts")).toBe("code");
    expect(fileTypeOf("x.mp3")).toBe("audio");
    expect(fileTypeOf("x.sh")).toBe("code");
    expect(fileTypeOf("x.heif")).toBe("image");
    expect(fileTypeOf("x.heic")).toBe("image");
    expect(fileTypeOf("x.xmind")).toBe("xmind");
    expect(fileTypeOf("x.excalidraw")).toBe("excalidraw");
    expect(fileTypeOf("x.excalidraw.md")).toBe("excalidraw");
    expect(fileTypeOf("x.EXCALIDRAW.MD")).toBe("excalidraw");
    expect(fileTypeOf("x.excalidraw.svg")).toBe("excalidraw");
    expect(fileTypeOf("x.excalidraw.png")).toBe("excalidraw");
    expect(fileTypeOf("x.EXCALIDRAW.SVG")).toBe("excalidraw");
    expect(fileTypeOf("x.EXCALIDRAW.PNG")).toBe("excalidraw");
    expect(fileTypeOf("x.drawio")).toBe("drawio");
    expect(fileTypeOf("x.vsdx")).toBe("vsdx");
    expect(fileTypeOf("x.VSDX")).toBe("vsdx");
    expect(fileTypeOf("x.vsd")).toBe("vsd");
    expect(fileTypeOf("x.VSD")).toBe("vsd");
    expect(fileTypeOf("x.docx")).toBe("docx");
    expect(fileTypeOf("x.xlsx")).toBe("xlsx");
    expect(fileTypeOf("x.pptx")).toBe("pptx");
  });

  it("大小写不敏感，认不出的按文本", () => {
    expect(fileTypeOf("X.MD")).toBe("markdown");
    expect(fileTypeOf("x.unknownext")).toBe("text");
    expect(fileTypeOf(null)).toBe("text");
  });

  it("色值与规格 §10 严格一致", () => {
    expect(TYPE_COLORS).toEqual({
      markdown: "#6366f1",
      html: "#f59e0b",
      text: "#64748b",
      pdf: "#ef4444",
      video: "#a855f7",
      image: "#10b981",
      code: "#06b6d4",
      audio: "#ec4899",
      xmind: "#0f766e",
      excalidraw: "#0369a1",
      drawio: "#6d28d9",
      vsdx: "#6d28d9",
      vsd: "#6d28d9",
      docx: "#2b579a",
      xlsx: "#217346",
      pptx: "#b7472a",
    });
  });

  it("每个类型都有对应的图标定义", () => {
    for (const kind of Object.keys(TYPE_COLORS) as Array<
      keyof typeof TYPE_COLORS
    >) {
      const name = iconOfType(kind);
      expect(ICONS[name]).toBeTruthy();
      const glyph = ICONS[name].d ?? ICONS[name].s ?? "";
      expect(glyph.length).toBeGreaterThan(0);
    }
  });

  it("图标概念不重复（一概念一图标）", () => {
    const labels = Object.values(ICONS).map((d) => d.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});
