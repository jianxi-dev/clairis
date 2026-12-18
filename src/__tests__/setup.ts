import "@testing-library/jest-dom";
import { configure } from "@testing-library/dom";
import { vi } from "vitest";

// testing-library 异步等待的全局超时：默认 1000ms 在全量并行满载时不够
// （worker 抢核会让 rAF/微任务迟到），逐条 flaky 的根因都是同一处——
// 统一提到 3000ms（断言语义不变，只放宽墙钟等待）。
configure({ asyncUtilTimeout: 3000 });

// jsdom polyfills for browser APIs used by react-resizable-panels and useConfig
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof globalThis.matchMedia === "undefined") {
  Object.defineProperty(globalThis, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// Mock Tauri invoke for jsdom
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    if (cmd === "read_file_base64") {
      return "AAECAwQ=";
    }
    if (cmd === "load_config") {
      return {
        fontSize: 17,
        headingColors: null,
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
        recentFiles: [],
      };
    }
    return null;
  },
  convertFileSrc: (path: string) =>
    `asset://localhost/${encodeURIComponent(path)}`,
}));

// Mock Tauri webview API
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: () => Promise.resolve(() => {}),
  }),
}));

// 声明模拟的 Tauri 环境标志：上述 mock 模拟完整 Tauri core API，
// 守卫函数 isTauriEnv()（检查 window.__TAURI_INTERNALS__）据此返回 true，
// 与真实桌面环境一致。非 Tauri 路径的回归测试在各自用例中清除该标志。
// 仅 jsdom 环境有 window（docsGovernanceGate 等 node 环境用例跳过）。
if (typeof window !== "undefined") {
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    writable: true,
    configurable: true,
    value: {
      // @tauri-apps/api/event 的 listen 会调用 transformCallback 与 invoke，缺它们时
      // App 挂载期 listen("browser://linkroute") 会抛未处理 rejection。
      transformCallback: () => 1,
      unregisterCallback: () => {},
      invoke: async () => null,
    },
  });
  Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", {
    writable: true,
    configurable: true,
    value: { unregisterListener: () => {} },
  });
}
