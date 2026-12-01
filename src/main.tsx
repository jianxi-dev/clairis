import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/editor.css";
import "katex/dist/katex.min.css";
import "./styles/doc-property.css";
import "./styles/search-float.css";
import "./styles/tokens.css";
import "./styles/primitives.css";
import "./styles/reader.css";
import "./styles/player.css";
import "./styles/print.css";

const rootEl = document.getElementById("root");
if (!rootEl) {
  console.error("[Biaoyue] #root element not found!");
}

// Detect which window we're in via URL param
const urlParams = new URLSearchParams(window.location.search);
const isOverlay = urlParams.get("window") === "overlay";
const isPipMini = urlParams.get("window") === "pip-mini";
// 对照场只在 dev 出现；生产构建不含本分支与 Showcase（2.4 扩为四基件 × 6 态 × 明暗）
const isShowcase = import.meta.env.DEV && urlParams.has("showcase");

if (isShowcase) {
  console.info("[Biaoyue] Showcase mode, mounting primitives showcase...");
  import("./components/Showcase").then((mod) => {
    const Showcase = mod.default;
    ReactDOM.createRoot(rootEl as HTMLElement).render(
      <React.StrictMode>
        <Showcase />
      </React.StrictMode>,
    );
  });
} else if (isOverlay) {
  // Overlay window: render only the capture overlay
  console.info(
    "[Biaoyue] Overlay window detected, mounting capture overlay...",
  );
  import("./components/CaptureOverlay").then((mod) => {
    const CaptureOverlay = mod.default;
    ReactDOM.createRoot(rootEl as HTMLElement).render(
      <React.StrictMode>
        <CaptureOverlay />
      </React.StrictMode>,
    );
  });
} else if (isPipMini) {
  // PiP mini window: render only the mini video view
  console.info("[Biaoyue] PiP mini window detected, mounting mini view...");
  import("./components/PipMiniWindow").then((mod) => {
    const PipMiniWindow = mod.default;
    ReactDOM.createRoot(rootEl as HTMLElement).render(
      <React.StrictMode>
        <PipMiniWindow />
      </React.StrictMode>,
    );
  });
} else {
  // Main window: render the full app
  console.info("[Biaoyue] main.tsx loaded, mounting React...");
  window.addEventListener("error", (e) => {
    console.error("[Biaoyue] Global error:", e.message, e.filename, e.lineno);
  });
  window.addEventListener("unhandledrejection", (e) => {
    console.error("[Biaoyue] Unhandled promise rejection:", e.reason);
  });

  // Expose main store so capture overlay can call openFile
  import("./stores/index").then((mod) => {
    (window as any).__BIAOYUE_MAIN_STORE__ = mod.useStore;
  });

  // Test-only: 把迷你窗视图挂到当前页（生产 no-op），供 e2e 断言窗内 <video>/关闭按钮。
  (window as any).__biaoyue_mount_pip_mini__ = () => {
    if (!import.meta.env.DEV) return;
    if ((window as any).__pip_mini_test_mounted__) return;
    (window as any).__pip_mini_test_mounted__ = true;
    const host = document.createElement("div");
    host.id = "pip-mini-test-host";
    document.body.appendChild(host);
    Promise.all([import("./components/PipMiniWindow")]).then(([mod]) => {
      ReactDOM.createRoot(host).render(React.createElement(mod.default));
    });
  };

  // Listen for events from the overlay window
  // Wrapped in .then() + .catch() so browser-only tests don't throw
  import("@tauri-apps/api/event")
    .then(({ listen }) => {
      listen(
        "open-file-in-main",
        async (event: { payload: { dateStr: string } }) => {
          const { dateStr } = event.payload;
          const toLocalDate = (d: Date) =>
            `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          const date =
            dateStr === "今天"
              ? toLocalDate(new Date())
              : dateStr === "昨天"
                ? toLocalDate(new Date(Date.now() - 86400000))
                : dateStr;
          try {
            const { invoke } = await import("@tauri-apps/api/core");
            const result = await invoke<{ content: string; path: string }>(
              "open_file_direct",
              {
                path: `~/documents/inbox/inbox-${date}.md`,
              },
            );
            const mainStore = (window as any).__BIAOYUE_MAIN_STORE__;
            if (mainStore && mainStore.getState) {
              mainStore.getState().openFile(result.path, result.content);
            }
          } catch (err) {
            console.warn("[Biaoyue] open-file-in-main failed:", err);
          }
        },
      ).catch(() => {});
      // Overlay double-click top bar → show capsule in main window
      listen("overlay-to-capsule", () => {
        import("./stores/captureOverlay").then(({ useCaptureOverlayStore }) => {
          useCaptureOverlayStore.getState().minimize();
        });
      }).catch(() => {});
    })
    .catch(() => {
      // Not in Tauri environment (e.g. browser tests) — skip event listener
    });

  import("./App").then((mod) => {
    const App = mod.default;
    ReactDOM.createRoot(rootEl as HTMLElement).render(
      <React.StrictMode>
        <React.Suspense
          fallback={
            <div className="flex items-center justify-center h-screen text-gray-400">
              Loading...
            </div>
          }
        >
          <App />
        </React.Suspense>
      </React.StrictMode>,
    );
  });
}

console.info("[Biaoyue] React render called.");
