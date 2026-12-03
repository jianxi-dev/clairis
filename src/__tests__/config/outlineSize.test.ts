// @vitest-environment jsdom
// editor-surface-batch28 / B.1：outlineW / outlineMaxH 从 Rust 配置桥接到
// editorStore，并随 saveAppConfig 落盘。缺省（老配置）回落 null，非法值归一化。
import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (p: string) => `asset://localhost/${p}`,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock("../../utils/tauri", () => ({ isTauriEnv: () => true }));

import {
  applyRustConfig,
  normalizeOutlineW,
  normalizeOutlineMaxH,
  saveAppConfig,
} from "../../hooks/useConfig";
import { useEditorStore } from "../../stores/editorStore";

function rustConfig(outlineW: number | null, outlineMaxH: number | null) {
  return {
    fontSize: 17,
    headingColors: null,
    readerFontSize: 17,
    readerWidth: 1080,
    readerSkin: "paper",
    ollamaEndpoint: "http://localhost:11434",
    openaiEndpoint: "https://api.openai.com",
    openaiModel: "gpt-4o-mini",
    translationProvider: "ollama",
    sourceLang: "en",
    targetLang: "zh-CN",
    theme: "system",
    aiConfirmDensity: "session-silent",
    iconLabel: "text",
    embedScrollPositions: {},
    sidebarLeftVisible: true,
    sidebarRightVisible: false,
    sidebarLeftWidth: 220,
    sidebarRightWidth: 320,
    horizontalSplitRatio: 0.5,
    verticalSplitRatio: 0.5,
    recentFiles: [],
    scrollPositions: {},
    outlineW,
    outlineMaxH,
  };
}

describe("outlineW / outlineMaxH 归一（B.1）", () => {
  it("缺省 / 非法回落 null，区间内原样", () => {
    expect(normalizeOutlineW(null)).toBeNull();
    expect(normalizeOutlineW(undefined)).toBeNull();
    expect(normalizeOutlineW(Number.NaN)).toBeNull();
    expect(normalizeOutlineW(159)).toBeNull();
    expect(normalizeOutlineW(601)).toBeNull();
    expect(normalizeOutlineW(160)).toBe(160);
    expect(normalizeOutlineW(320)).toBe(320);
    expect(normalizeOutlineW(600)).toBe(600);

    expect(normalizeOutlineMaxH(null)).toBeNull();
    expect(normalizeOutlineMaxH(Number.POSITIVE_INFINITY)).toBeNull();
    expect(normalizeOutlineMaxH(119)).toBeNull();
    expect(normalizeOutlineMaxH(1201)).toBeNull();
    expect(normalizeOutlineMaxH(120)).toBe(120);
    expect(normalizeOutlineMaxH(600)).toBe(600);
    expect(normalizeOutlineMaxH(1200)).toBe(1200);
  });
});

describe("applyRustConfig — outline 尺寸桥接（B.1）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useEditorStore.getState().setConfig({
      outlineW: null,
      outlineMaxH: null,
    });
  });

  it("老配置缺字段 → null（消费端回落既有常量）", () => {
    const raw = rustConfig(null, null);
    delete (raw as Record<string, unknown>).outlineW;
    delete (raw as Record<string, unknown>).outlineMaxH;
    applyRustConfig(raw);
    expect(useEditorStore.getState().config.outlineW).toBeNull();
    expect(useEditorStore.getState().config.outlineMaxH).toBeNull();
  });

  it("合法值原样进 store", () => {
    applyRustConfig(rustConfig(320, 600));
    expect(useEditorStore.getState().config.outlineW).toBe(320);
    expect(useEditorStore.getState().config.outlineMaxH).toBe(600);
  });

  it("越界值归一为 null，不落库", () => {
    applyRustConfig(rustConfig(80, 5000));
    expect(useEditorStore.getState().config.outlineW).toBeNull();
    expect(useEditorStore.getState().config.outlineMaxH).toBeNull();
  });

  it("saveAppConfig 把两字段写进 save_config 载荷", async () => {
    applyRustConfig(rustConfig(300, 540));
    invokeMock.mockResolvedValue(null);
    await saveAppConfig();
    const call = invokeMock.mock.calls.find((c) => c[0] === "save_config");
    expect(call).toBeTruthy();
    const payload = (call?.[1] as { config: Record<string, number | null> })
      .config;
    expect(payload.outlineW).toBe(300);
    expect(payload.outlineMaxH).toBe(540);
  });
});
