import React from "react";
import ReactDOM from "react-dom/client";
import { isTauriEnv } from "./utils/tauri";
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
// 全局历史原生小窗（BR-8）：独立窗口承载，避开浏览器子 webview 遮挡。
const isHistoryWindow = urlParams.get("window") === "history";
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
} else if (isHistoryWindow) {
  console.info("[Biaoyue] History window detected, mounting history dialog...");
  // 主题跟随主窗口：独立 webview 上下文不跑 App，启动与 config-changed
  // 时按配置应用 dark/warm class（tokens.css 同源变体）。
  import("./hooks/useConfig").then(({ applyTheme }) => {
    import("@tauri-apps/api/core")
      .then(async ({ invoke }) => {
        const cfg = await invoke<{ theme?: string }>("load_config");
        applyTheme(cfg.theme ?? "system");
      })
      .catch(() => {});
    const applyCurrentTheme = () => {
      import("@tauri-apps/api/core")
        .then(async ({ invoke }) => {
          const cfg = await invoke<{ theme?: string }>("load_config");
          applyTheme(cfg.theme ?? "system");
        })
        .catch(() => {});
    };
    applyCurrentTheme();
    // 配置变更与窗口聚焦时都重应用：主窗口切主题不必等写盘广播。
    import("@tauri-apps/api/event")
      .then(({ listen }) => {
        listen("config-changed", applyCurrentTheme).catch(() => {});
      })
      .catch(() => {});
    import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => {
        void getCurrentWindow().onFocusChanged(({ payload }) => {
          if (payload) applyCurrentTheme();
        });
      })
      .catch(() => {});
  });
  // 圆角裁剪依赖透明底：body/html 背景清空（DOM 圆角外透出窗口透明背景）
  document.documentElement.style.background = "transparent";
  document.body.style.background = "transparent";
  import("./components/BrowserHistoryDialog").then((mod) => {
    const BrowserHistoryDialog = mod.default;
    ReactDOM.createRoot(rootEl as HTMLElement).render(
      <React.StrictMode>
        <BrowserHistoryDialog
          open
          standalone
          onClose={() => {
            import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
              void getCurrentWindow().hide();
            });
          }}
        />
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
    // #2078 轮 10：窗口隐藏创建（conf visible:false），首帧提交后显式显示——
    // 黑屏/白屏阶段发生在「窗口已显示、内容未就绪」的间隙，推迟显示即消除。
    // 双 rAF 确保首帧已提交；浏览器/mock 环境无真实窗口，静默跳过。
    if (isTauriEnv()) {
      import("@tauri-apps/api/window")
        .then(({ getCurrentWindow }) => {
          // 隐藏窗口的 rAF 可能永不触发（BR-10 会话恢复使 add_child 在
          // show 之前执行，主窗口从创建起就处于隐藏态）——rAF 与超时
          // 双通道，先到先 show（幂等），超时通道兜底保证窗口必然显示。
          let shown = false;
          const showOnce = () => {
            if (shown) return;
            shown = true;
            try {
              void getCurrentWindow().show();
            } catch {
              // mock 环境（__TAURI_INTERNALS__.metadata 为空）下
              // getCurrentWindow 抛错，静默即可。
            }
          };
          requestAnimationFrame(() => {
            requestAnimationFrame(showOnce);
          });
          setTimeout(showOnce, 400);
        })
        .catch(() => {});
    }
  });
}

console.info("[Biaoyue] React render called.");
