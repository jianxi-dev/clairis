import { describe, expect, it } from "vitest";
import {
  FONT_FAMILY,
  ignoreStoredViewport,
  localFontIdOf,
  localFontNameOf,
  mapElement,
  mapSceneToInitialData,
  registerLocalFontFamilies,
} from "../components/Content/excalidrawInitialData";
import type {
  ExcalidrawElement,
  ExcalidrawScene,
} from "../components/Content/ExcalidrawViewer";

const EL = (over: Partial<ExcalidrawElement>): ExcalidrawElement => ({
  kind: "rectangle",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  text: null,
  fontSize: null,
  points: [],
  strokeStyle: null,
  arrowheadStart: null,
  arrowheadEnd: null,
  fillStyle: null,
  fontFamily: null,
  imageId: null,
  pressures: null,
  isDeleted: false,
  ...over,
});

describe("excalidrawInitialData 纯映射", () => {
  it("矩形保留几何 / 颜色 / 圆角 / 透明度", () => {
    const mapped = mapElement(
      EL({
        id: "r1",
        kind: "rectangle",
        x: 12,
        y: 34,
        width: 100,
        height: 50,
        angle: 15,
        strokeColor: "#1971c2",
        backgroundColor: "#a5d8ff",
        rounded: true,
        opacity: 80,
        strokeWidth: 3,
        strokeStyle: "dashed",
        roughness: 2,
        seed: 42,
      }),
      0,
    );
    expect(mapped).not.toBeNull();
    expect(mapped).toMatchObject({
      id: "r1",
      type: "rectangle",
      x: 12,
      y: 34,
      width: 100,
      height: 50,
      angle: 15,
      strokeColor: "#1971c2",
      backgroundColor: "#a5d8ff",
      strokeWidth: 3,
      strokeStyle: "dashed",
      roughness: 2,
      opacity: 80,
      seed: 42,
      roundness: { type: 3 },
      isDeleted: false,
    });
  });

  it("id 缺失时生成稳定 id（scene-<index>）", () => {
    const a = mapElement(EL({ id: undefined }), 0);
    const b = mapElement(EL({ id: undefined }), 1);
    expect(a?.id).toBe("scene-0");
    expect(b?.id).toBe("scene-1");
  });

  it("文本映射 fontSize / fontFamily / 对齐 / 绑定容器", () => {
    const mapped = mapElement(
      EL({
        id: "t1",
        kind: "text",
        x: 10,
        y: 20,
        width: 120,
        text: "你好，标月",
        fontSize: 20,
        fontFamily: "1",
        textAlign: "center",
        verticalAlign: "middle",
        containerId: "box",
      }),
      0,
    );
    expect(mapped).toMatchObject({
      id: "t1",
      type: "text",
      text: "你好，标月",
      originalText: "你好，标月",
      fontSize: 20,
      fontFamily: FONT_FAMILY.Virgil,
      textAlign: "center",
      verticalAlign: "middle",
      containerId: "box",
      lineHeight: 1.25,
    });
  });

  it("fontFamily 数字串 1/2/3 → Virgil/Helvetica/Cascadia；未知回落 Excalifont", () => {
    expect(
      mapElement(EL({ kind: "text", text: "a", fontFamily: "1" }), 0)
        ?.fontFamily,
    ).toBe(FONT_FAMILY.Virgil);
    expect(
      mapElement(EL({ kind: "text", text: "a", fontFamily: "2" }), 0)
        ?.fontFamily,
    ).toBe(FONT_FAMILY.Helvetica);
    expect(
      mapElement(EL({ kind: "text", text: "a", fontFamily: "3" }), 0)
        ?.fontFamily,
    ).toBe(FONT_FAMILY.Cascadia);
    expect(
      mapElement(EL({ kind: "text", text: "a", fontFamily: "Nunito" }), 0)
        ?.fontFamily,
    ).toBe(FONT_FAMILY.Nunito);
    expect(
      mapElement(EL({ kind: "text", text: "a", fontFamily: "不懂的字体" }), 0)
        ?.fontFamily,
    ).toBe(FONT_FAMILY.Excalifont);
    expect(
      mapElement(EL({ kind: "text", text: "a", fontFamily: "" }), 0)
        ?.fontFamily,
    ).toBe(FONT_FAMILY.Excalifont);
  });

  it("fontFamily 小赖字体（100 / Xiaolai）回落 Excalifont（1.3：非独立字族）", () => {
    expect(
      mapElement(EL({ kind: "text", text: "你好", fontFamily: "100" }), 0)
        ?.fontFamily,
    ).toBe(FONT_FAMILY.Excalifont);
    expect(
      mapElement(EL({ kind: "text", text: "你好", fontFamily: "Xiaolai" }), 0)
        ?.fontFamily,
    ).toBe(FONT_FAMILY.Excalifont);
  });

  it("fontFamily 本地字体 id（≥2000）注册后映射；未注册回落 Excalifont", () => {
    registerLocalFontFamilies([
      { id: 2000, family: "PingFang SC" },
      { id: 2001, family: "Songti SC" },
    ]);
    expect(
      mapElement(EL({ kind: "text", text: "你好", fontFamily: "2000" }), 0)
        ?.fontFamily,
    ).toBe(2000);
    expect(
      mapElement(EL({ kind: "text", text: "你好", fontFamily: "2001" }), 0)
        ?.fontFamily,
    ).toBe(2001);
    expect(localFontNameOf(2000)).toBe("PingFang SC");
    expect(
      mapElement(EL({ kind: "text", text: "你好", fontFamily: "2999" }), 0)
        ?.fontFamily,
    ).toBe(FONT_FAMILY.Excalifont);
  });

  it("fontFamily 本地字体族名反查稳定 id（1.2 / A-2.2）", () => {
    registerLocalFontFamilies([
      { id: 2002, family: "PingFang SC" },
      { id: 2003, family: "Songti SC" },
    ]);
    expect(localFontIdOf("PingFang SC")).toBe(2002);
    expect(localFontIdOf("Songti SC")).toBe(2003);
    expect(
      mapElement(
        EL({ kind: "text", text: "你好", fontFamily: "PingFang SC" }),
        0,
      )?.fontFamily,
    ).toBe(2002);
  });

  it("箭头保留 points / 双向箭头；缺 endArrowhead 默认 arrow", () => {
    const mapped = mapElement(
      EL({
        id: "a1",
        kind: "arrow",
        x: 5,
        y: 6,
        points: [
          [0, 0],
          [100, 0],
        ],
        arrowheadStart: "arrow",
        arrowheadEnd: "dot",
      }),
      0,
    );
    expect(mapped).toMatchObject({
      id: "a1",
      type: "arrow",
      points: [
        [0, 0],
        [100, 0],
      ],
      startArrowhead: "arrow",
      endArrowhead: "dot",
    });

    const noEnd = mapElement(
      EL({
        id: "a2",
        kind: "arrow",
        arrowheadEnd: undefined,
        points: [
          [0, 0],
          [10, 0],
        ],
      }),
      0,
    );
    expect(noEnd?.endArrowhead).toBe("arrow");
    expect(noEnd?.startArrowhead).toBeNull();

    const explicitNull = mapElement(
      EL({
        id: "a3",
        kind: "arrow",
        arrowheadEnd: null,
        points: [
          [0, 0],
          [10, 0],
        ],
      }),
      0,
    );
    expect(explicitNull?.endArrowhead).toBeNull();
  });

  it("line 无箭头字段；freedraw 保留 points + pressures", () => {
    const line = mapElement(
      EL({
        id: "l1",
        kind: "line",
        points: [
          [0, 0],
          [40, 40],
        ],
      }),
      0,
    );
    expect(line?.type).toBe("line");
    expect(line?.startArrowhead).toBeNull();
    expect(line?.endArrowhead).toBeNull();

    const free = mapElement(
      EL({
        id: "f1",
        kind: "freedraw",
        points: [
          [0, 0],
          [10, 5],
        ],
        pressures: [0.1, 0.5],
      }),
      0,
    );
    expect(free).toMatchObject({
      type: "freedraw",
      pressures: [0.1, 0.5],
      simulatePressure: false,
    });
  });

  it("未知类型返回 null（不进编辑态）", () => {
    expect(mapElement(EL({ kind: "frame" }), 0)).toBeNull();
    expect(mapElement(EL({ kind: "iframe" }), 0)).toBeNull();
  });

  it("mapSceneToInitialData：过滤 isDeleted、生成 files、空画布", () => {
    const scene: ExcalidrawScene = {
      elements: [
        EL({ id: "keep", kind: "rectangle" }),
        EL({ id: "gone", kind: "rectangle", isDeleted: true }),
        EL({ id: "t", kind: "text", text: "留" }),
      ],
      files: [
        { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA" },
      ],
    };
    const data = mapSceneToInitialData(scene, "#ffffff");
    expect(data.type).toBe("excalidraw");
    expect(data.elements).toHaveLength(2);
    expect(data.elements.map((e) => e.id)).toEqual(["keep", "t"]);
    expect(data.files).toHaveProperty("f1");
    expect(data.appState.viewBackgroundColor).toBe("#ffffff");

    const empty = mapSceneToInitialData({ elements: [] }, "#ffffff");
    expect(empty.elements).toEqual([]);
    expect(empty.files).toEqual({});
  });

  it("mapSceneToInitialData：背景色由调用方给（只读预览传主题两色）", () => {
    expect(mapSceneToInitialData({ elements: [] }, "#121212").appState.viewBackgroundColor).toBe(
      "#121212",
    );
    expect(mapSceneToInitialData({ elements: [] }, "#ffffff").appState.viewBackgroundColor).toBe(
      "#ffffff",
    );
  });

  it("id 冲突时合成稳定 id，不丢元素", () => {
    const scene: ExcalidrawScene = {
      elements: [
        EL({ id: "dup", kind: "rectangle" }),
        EL({ id: "dup", kind: "ellipse" }),
      ],
    };
    const data = mapSceneToInitialData(scene, "#ffffff");
    expect(data.elements).toHaveLength(2);
    expect(data.elements[0].id).toBe("dup");
    expect(data.elements[1].id).not.toBe("dup");
  });
});

describe("ignoreStoredViewport", () => {
  it("剥离旧 scrollX / scrollY / zoom 并置 scrollToContent", () => {
    const input = {
      type: "excalidraw",
      elements: [],
      appState: {
        scrollX: 123,
        scrollY: -45,
        zoom: { value: 0.2 },
        viewBackgroundColor: "#ffffff",
      },
    };
    const out = ignoreStoredViewport(input) as {
      appState: Record<string, unknown>;
      scrollToContent: boolean;
    };
    expect(out.appState).not.toHaveProperty("scrollX");
    expect(out.appState).not.toHaveProperty("scrollY");
    expect(out.appState).not.toHaveProperty("zoom");
    expect(out.appState.viewBackgroundColor).toBe("#ffffff");
    expect(out.scrollToContent).toBe(true);
    expect(input.appState).toHaveProperty("scrollX", 123);
  });

  it("无 appState 时补空 appState；非对象原样返回", () => {
    const out = ignoreStoredViewport({ type: "excalidraw" }) as {
      appState: Record<string, unknown>;
    };
    expect(out.appState).toEqual({});
    expect(ignoreStoredViewport(null)).toBeNull();
    expect(ignoreStoredViewport("x")).toBe("x");
  });
});
