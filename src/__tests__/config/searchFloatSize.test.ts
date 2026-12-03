// @vitest-environment jsdom
// editor-surface-batch28 / C.1：searchFloatW 从 Rust 配置桥接到 editorStore，
// 并随 saveAppConfig 落盘。缺省（老配置）回落 null，非法值归一化。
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
  normalizeSearchFloatW,
  saveAppConfig,
} from "../../hooks/useConfig";
import { useEditorStore } from "../../stores/editorStore";

function rustConfig(searchFloatW: number | null) {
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
    searchFloatW,
  };
}

describe("normalizeSearchFloatW 归一（C.1）", () => {
  it("缺省 / 非法回落 null，区间内原样", () => {
    expect(normalizeSearchFloatW(null)).toBeNull();
    expect(normalizeSearchFloatW(undefined)).toBeNull();
    expect(normalizeSearchFloatW(Number.NaN)).toBeNull();
    expect(normalizeSearchFloatW(Number.POSITIVE_INFINITY)).toBeNull();
    expect(normalizeSearchFloatW(279)).toBeNull();
    expect(normalizeSearchFloatW(901)).toBeNull();
    expect(normalizeSearchFloatW(280)).toBe(280);
    expect(normalizeSearchFloatW(300)).toBe(300);
    expect(normalizeSearchFloatW(420)).toBe(420);
    expect(normalizeSearchFloatW(900)).toBe(900);
  });
});

describe("applyRustConfig — searchFloatW 桥接（C.1）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useEditorStore.getState().setConfig({ searchFloatW: null });
  });

  it("老配置缺字段 → null（消费端回落既有 300）", () => {
    const raw = rustConfig(null);
    delete (raw as Record<string, unknown>).searchFloatW;
    applyRustConfig(raw);
    expect(useEditorStore.getState().config.searchFloatW).toBeNull();
  });

  it("合法值原样进 store", () => {
    applyRustConfig(rustConfig(420));
    expect(useEditorStore.getState().config.searchFloatW).toBe(420);
  });

  it("越界值归一为 null，不落库", () => {
    applyRustConfig(rustConfig(200));
    expect(useEditorStore.getState().config.searchFloatW).toBeNull();
  });

  it("saveAppConfig 把 searchFloatW 写进 save_config 载荷", async () => {
    applyRustConfig(rustConfig(420));
    invokeMock.mockResolvedValue(null);
    await saveAppConfig();
    const call = invokeMock.mock.calls.find((c) => c[0] === "save_config");
    expect(call).toBeTruthy();
    const payload = (call?.[1] as { config: Record<string, number | null> })
      .config;
    expect(payload.searchFloatW).toBe(420);
  });
});
