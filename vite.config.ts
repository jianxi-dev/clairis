import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { assertPatched } from "./scripts/excalidraw-patches.mjs";

const host = process.env.TAURI_DEV_HOST;

// 并行会话隔离端口（scripts/session-worktree.sh 分配）；默认 1420 不变。
const devPort = Number(process.env.VITE_DEV_PORT) || 1420;

/**
 * Excalidraw 0.18.1 补丁状态守卫（excalidraw-editor 1.1 / D2）。
 *
 * `predev` / `prebuild` / `postinstall` 已应用补丁；这里在 dev / build 启动时
 * 再严格断言一次（版本 + 五类 pattern + 残留 eval / worker），缺失即失败，
 * 避免「补丁没打但构建照跑」的静默漂移。
 */
function assertExcalidrawPatches(): Plugin {
  return {
    name: "assert-excalidraw-patches",
    enforce: "pre",
    config() {
      assertPatched();
    },
  };
}

/**
 * docx-preview 0.4.1 修复（#3160）：目录 tab-stop（experimental）每片渲染后 500ms
 * 由 `computePixelToPoint()` 往 `document.body` 插临时 div 并读 `offsetWidth`，
 * 强制对已挂载的全部 docx 片做一次全量布局——WKWebView 下片越挂越多时单片
 * 渲染从 0.3s 涨到 4–15s，且定时器常与切页签重合造成 3–5s 卡顿。这里把结果
 * 缓存（只量一次；非有限值不缓存，保持极端环境原语义），不再反复强制布局。
 */
function patchDocxPreview(): Plugin {
  const marker = "function computePixelToPoint(container = document.body) {";
  const original = `${marker}
    const temp = document.createElement("div");
    temp.style.width = '100pt';
    container.appendChild(temp);
    const result = 100 / temp.offsetWidth;
    container.removeChild(temp);
    return result;
}`;
  const patched = `${marker}
    const g = globalThis;
    if (g.__biaoyuePixelToPointCache !== undefined)
        return g.__biaoyuePixelToPointCache;
    const temp = document.createElement("div");
    temp.style.width = '100pt';
    container.appendChild(temp);
    const result = 100 / temp.offsetWidth;
    container.removeChild(temp);
    if (Number.isFinite(result) && result > 0)
        g.__biaoyuePixelToPointCache = result;
    return result;
}`;
  return {
    name: "patch-docx-preview-pixel-to-point",
    enforce: "pre",
    transform(code, id) {
      if (
        !id.includes("node_modules/docx-preview/") ||
        !/\.m?js(?:\?.*)?$/.test(id) ||
        !code.includes(marker)
      ) {
        return null;
      }
      if (!code.includes(original)) {
        // 上游版本变动：不静默放过，让构建显式失败以便更新补丁。
        throw new Error(
          "docx-preview computePixelToPoint 补丁未命中（版本变动？）",
        );
      }
      return { code: code.replace(original, patched), map: null };
    },
  };
}

export default defineConfig({
  plugins: [react(), patchDocxPreview(), assertExcalidrawPatches()],
  resolve: {
    alias: [
      // dev 与 build 统一用 prod 产物：补丁流水线只改 dist/prod（Emscripten glue
      // 形态与交付一致）；dist/dev 的美化版含未改写的 new Function，不加载。
      {
        find: /^@excalidraw\/excalidraw$/,
        replacement: fileURLToPath(
          new URL(
            "./node_modules/@excalidraw/excalidraw/dist/prod/index.js",
            import.meta.url,
          ),
        ),
      },
      {
        find: /^@excalidraw\/excalidraw\/index\.css$/,
        replacement: fileURLToPath(
          new URL(
            "./node_modules/@excalidraw/excalidraw/dist/prod/index.css",
            import.meta.url,
          ),
        ),
      },
      {
        // browser-fs-access → 主机文件适配 shim（1.1 只读接入，未调用时抛可读
        // 错误；1.2 扩展为 Tauri 对话框 / 命令）。避免官方包把浏览器 File System
        // Access UI 打进包，也避免编辑态误触系统文件选择。
        find: "browser-fs-access",
        replacement: fileURLToPath(
          new URL("./src/lib/excalidrawFileAccess.ts", import.meta.url),
        ),
      },
    ],
  },
  // 让 dev 也走 transform 管线应用上面的 docx-preview 补丁（预打包不会过插件）；
  // 其依赖 jszip 仍需预打包为 ESM（否则 CJS 裸模块无 default export）。
  optimizeDeps: { exclude: ["docx-preview"], include: ["jszip"] },
  clearScreen: false,
  server: {
    port: devPort,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
