// @vitest-environment jsdom
// lamp-pet 票3：灯宠配置字段从 Rust 桥接到 editorStore，缺省语义与写盘往返。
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

import { applyRustConfig, saveAppConfig } from "../../hooks/useConfig";
import { useEditorStore } from "../../stores/editorStore";

function rustConfig(patch: Record<string, unknown> = {}) {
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
    sidebarLeftVisible: true,
    sidebarRightVisible: false,
    sidebarLeftWidth: 220,
    sidebarRightWidth: 320,
    horizontalSplitRatio: 0.5,
    verticalSplitRatio: 0.5,
    recentFiles: [],
    scrollPositions: {},
    ...patch,
  };
}

describe("applyRustConfig — 灯宠配置字段桥接", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useEditorStore.getState().reset();
  });

  it("缺省（键缺失）回落 null（消费端按开处理）", () => {
    applyRustConfig(rustConfig() as never);
    const config = useEditorStore.getState().config;
    expect(config.lampPetEnabled).toBeNull();
    expect(config.lampPetMotionEnabled).toBeNull();
    expect(config.lampPetSoundEnabled).toBeNull();
    expect(config.lampPetSkinId).toBeNull();
  });

  it("显式 false / 皮肤 id 原样落 store", () => {
    applyRustConfig(
      rustConfig({
        lampPetEnabled: false,
        lampPetMotionEnabled: false,
        lampPetSoundEnabled: true,
        lampPetSkinId: "skin-a",
      }) as never,
    );
    const config = useEditorStore.getState().config;
    expect(config.lampPetEnabled).toBe(false);
    expect(config.lampPetMotionEnabled).toBe(false);
    expect(config.lampPetSoundEnabled).toBe(true);
    expect(config.lampPetSkinId).toBe("skin-a");
  });

  it("重载覆盖上一轮值，不留残值", () => {
    applyRustConfig(rustConfig({ lampPetEnabled: false }) as never);
    expect(useEditorStore.getState().config.lampPetEnabled).toBe(false);
    applyRustConfig(rustConfig({ lampPetEnabled: true }) as never);
    expect(useEditorStore.getState().config.lampPetEnabled).toBe(true);
  });

  it("saveAppConfig 把四字段写进 save_config 负载", async () => {
    applyRustConfig(
      rustConfig({
        lampPetEnabled: false,
        lampPetSkinId: "skin-b",
      }) as never,
    );
    invokeMock.mockResolvedValue(undefined);
    await saveAppConfig();
    const [cmd, payload] = invokeMock.mock.calls.at(-1)!;
    expect(cmd).toBe("save_config");
    expect(payload.config.lampPetEnabled).toBe(false);
    expect(payload.config.lampPetSkinId).toBe("skin-b");
  });
});
