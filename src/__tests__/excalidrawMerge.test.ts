import { describe, expect, it } from "vitest";
import { mergeExcalidrawSavedScene } from "../components/Content/excalidrawMerge";

const ORIGINAL = {
  type: "excalidraw",
  version: 2,
  source: "orig-md-source.excalidraw",
  customTop: { x: 1 },
  elements: [{ id: "rect-1", type: "rectangle", x: 1, y: 2 }],
  appState: { viewBackgroundColor: "white" },
  files: {},
};

function serializedJson(over: Record<string, unknown> = {}): string {
  return JSON.stringify(
    {
      type: "excalidraw",
      version: 2,
      source: "http://127.0.0.1:1420",
      elements: [
        { id: "rect-1", type: "rectangle", x: 1, y: 2 },
        { id: "rect-2", type: "rectangle", x: 5, y: 6 },
      ],
      appState: { viewBackgroundColor: "white", gridSize: null },
      files: {},
      ...over,
    },
    null,
    2,
  );
}

describe("mergeExcalidrawSavedScene", () => {
  it("保留原始字符串 source，不被序列化 origin 覆盖", () => {
    const out = JSON.parse(
      mergeExcalidrawSavedScene(ORIGINAL, serializedJson()),
    ) as Record<string, unknown>;
    expect(out.source).toBe("orig-md-source.excalidraw");
  });

  it("保留未知顶层字段（恰好 1 个）且值不变", () => {
    const out = JSON.parse(
      mergeExcalidrawSavedScene(ORIGINAL, serializedJson()),
    ) as Record<string, unknown>;
    const standard = new Set([
      "type",
      "version",
      "source",
      "elements",
      "appState",
      "files",
    ]);
    const unknownKeys = Object.keys(out).filter((k) => !standard.has(k));
    expect(unknownKeys).toEqual(["customTop"]);
    expect(out.customTop).toEqual({ x: 1 });
  });

  it("剔除引擎提示键 scrollToContent（1.2 注入，不写盘）", () => {
    const out = JSON.parse(
      mergeExcalidrawSavedScene(
        { ...ORIGINAL, scrollToContent: true },
        serializedJson(),
      ),
    ) as Record<string, unknown>;
    expect("scrollToContent" in out).toBe(false);
    // 用户自定义未知字段仍保留。
    expect(out.customTop).toEqual({ x: 1 });
  });

  it("序列化的 elements / appState / files / type / version 胜出", () => {
    const out = JSON.parse(
      mergeExcalidrawSavedScene(ORIGINAL, serializedJson()),
    ) as Record<string, unknown>;
    const elements = out.elements as { id: string }[];
    expect(elements.map((e) => e.id)).toEqual(["rect-1", "rect-2"]);
    expect(out.appState).toEqual({
      viewBackgroundColor: "white",
      gridSize: null,
    });
    expect(out.files).toEqual({});
    expect(out.type).toBe("excalidraw");
    expect(out.version).toBe(2);
  });

  it("不修改原始对象（深比较调用前后一致）", () => {
    const snapshot = JSON.parse(JSON.stringify(ORIGINAL));
    mergeExcalidrawSavedScene(ORIGINAL, serializedJson());
    expect(ORIGINAL).toEqual(snapshot);
  });

  it("原始 source 非字符串时用序列化值", () => {
    const out = JSON.parse(
      mergeExcalidrawSavedScene(
        { ...ORIGINAL, source: null },
        serializedJson(),
      ),
    ) as Record<string, unknown>;
    expect(out.source).toBe("http://127.0.0.1:1420");
  });

  it("序列化非法 JSON 时退回原始对象", () => {
    const out = JSON.parse(
      mergeExcalidrawSavedScene(ORIGINAL, "{ not json"),
    ) as Record<string, unknown>;
    expect(out).toEqual(ORIGINAL);
  });

  it("原始非对象时退回序列化结果", () => {
    const json = serializedJson();
    expect(mergeExcalidrawSavedScene(null, json)).toBe(json);
    expect(mergeExcalidrawSavedScene([], json)).toBe(json);
  });

  it("两者都不可用时返回空对象 JSON", () => {
    expect(mergeExcalidrawSavedScene(null, "{ not json")).toBe("{}");
  });
});
