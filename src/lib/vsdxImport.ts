/**
 * 离线 .vsdx → mxfile XML 转换（第三轮反馈 #2：vsdx 默认只读预览）。
 *
 * 复用自建官方编辑器单入口页（biaoyue.html）的 `import-vsdx` 桥，在离屏
 * iframe 内完成官方 mxVsdxCodec 导入，拿到完整 mxfile XML 后销毁该 iframe；
 * 只读预览据此走通用 viewer 渲染，用户点「编辑」时再由编辑宿主独立导入。
 */
const EDITOR_ENTRY_PATH = "/viewers/drawio/editor/biaoyue.html";

export async function importVsdxToMxfile(
  base64: string,
  fileName: string,
  timeoutMs = 20000,
): Promise<string> {
  if (typeof document === "undefined") {
    throw new Error("vsdx import requires a document");
  }
  return new Promise<string>((resolve, reject) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    iframe.style.cssText =
      "position:fixed;left:-10000px;top:0;width:1200px;height:800px;visibility:hidden;pointer-events:none;border:0";
    iframe.src = `${EDITOR_ENTRY_PATH}?dark=0`;

    let settled = false;

    const cleanup = (): void => {
      window.clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
      iframe.remove();
    };
    const finishError = (message: string): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };
    const finishOk = (xml: string): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(xml);
    };
    const post = (msg: unknown): void => {
      try {
        iframe.contentWindow?.postMessage(msg, "*");
      } catch {
        /* 忽略 */
      }
    };
    const sendBoot = (): void => {
      post({
        type: "drawio:editor:boot",
        lang: "zh",
        dark: false,
        storage: {},
        colors: {},
        fonts: [],
      });
    };
    const onMessage = (ev: MessageEvent): void => {
      if (ev.source !== iframe.contentWindow) return;
      const data = ev.data as
        { type?: string; xml?: string; message?: string } | undefined;
      if (!data || typeof data.type !== "string") return;
      if (data.type === "drawio:editor:hello") {
        sendBoot();
      } else if (data.type === "drawio:editor:ready") {
        post({
          type: "drawio:editor:import-vsdx",
          base64,
          fileName: fileName || "import.vsdx",
        });
      } else if (data.type === "drawio:editor:loaded") {
        post({ type: "drawio:editor:flush", seq: 1 });
      } else if (data.type === "drawio:editor:changed") {
        if (typeof data.xml === "string" && data.xml.length > 0) {
          finishOk(data.xml);
        }
      } else if (data.type === "drawio:editor:error") {
        finishError(data.message || "vsdx import failed");
      }
    };

    window.addEventListener("message", onMessage);
    const timeout = window.setTimeout(
      () => finishError("vsdx import timeout"),
      timeoutMs,
    );
    iframe.addEventListener("load", sendBoot);
    document.body.appendChild(iframe);
  });
}
