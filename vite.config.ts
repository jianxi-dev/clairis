import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;

// 并行会话隔离端口（scripts/session-worktree.sh 分配）；默认 1420 不变。
const devPort = Number(process.env.VITE_DEV_PORT) || 1420;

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
  plugins: [react(), patchDocxPreview()],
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
