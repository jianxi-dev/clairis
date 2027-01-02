/**
 * 离线 .vsdx → mxfile XML 转换（第三轮反馈 #2：vsdx 默认只读预览）。
 *
 * 复用自建官方编辑器单入口页（biaoyue.html）的 `import-vsdx` 桥，在离屏
 * iframe 内完成官方 mxVsdxCodec 导入，拿到完整 mxfile XML 后供只读预览渲染。
 *
 * 性能（第六轮反馈）：
 * - 离屏导入引擎只启动一次（单例 iframe），后续文件复用，不再重复加载/解析
 *   app.min.js + extensions.min.js（约 16MB）；
 * - 转换结果按 vsdx 内容 sha 记忆（内存 + localStorage，限额与淘汰），关闭页签、
 *   重开文件或重启应用后命中缓存直接返回，不再启动引擎；
 * - 同一时刻的转换请求串行排队，避免共享 iframe 的消息竞争。
 */
const EDITOR_ENTRY_PATH = "/viewers/drawio/editor/biaoyue.html";
const CACHE_KEY_PREFIX = "biaoyue.vsdx-preview-cache.v2:";
const CACHE_MAX_ENTRIES = 3;
const CACHE_MAX_ENTRY_CHARS = 2_000_000;
const memoryCache = new Map<string, string>();

function readPersistentCache(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(CACHE_KEY_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { xml?: unknown };
    if (typeof parsed.xml === "string" && parsed.xml.length > 0) {
      return parsed.xml;
    }
  } catch {
    /* 缓存损坏/不可用：忽略 */
  }
  return null;
}

function prunePersistentCache(): void {
  try {
    if (typeof localStorage === "undefined") return;
    const entries: { key: string; at: number }[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(CACHE_KEY_PREFIX)) continue;
      let at = 0;
      try {
        const parsed = JSON.parse(localStorage.getItem(k) ?? "") as {
          at?: unknown;
        };
        if (typeof parsed.at === "number") at = parsed.at;
      } catch {
        /* 忽略 */
      }
      entries.push({ key: k, at });
    }
    if (entries.length <= CACHE_MAX_ENTRIES) return;
    entries.sort((a, b) => a.at - b.at);
    for (const e of entries.slice(0, entries.length - CACHE_MAX_ENTRIES)) {
      localStorage.removeItem(e.key);
    }
  } catch {
    /* 忽略 */
  }
}

function writePersistentCache(key: string, xml: string): void {
  if (!key || xml.length === 0 || xml.length > CACHE_MAX_ENTRY_CHARS) return;
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(
      CACHE_KEY_PREFIX + key,
      JSON.stringify({ xml, at: Date.now() }),
    );
    prunePersistentCache();
  } catch {
    /* 配额不足或存储不可用：仅保留内存缓存 */
  }
}

interface PendingConversion {
  resolve: (xml: string) => void;
  reject: (err: Error) => void;
  timer: number;
}

interface Converter {
  iframe: HTMLIFrameElement;
  ready: Promise<void>;
  pending: PendingConversion | null;
}

let converter: Converter | null = null;
let conversionQueue: Promise<void> = Promise.resolve();

function createConverter(): Converter {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("data-biaoyue-vsdx-converter", "1");
  iframe.tabIndex = -1;
  iframe.style.cssText =
    "position:fixed;left:-10000px;top:0;width:1200px;height:800px;visibility:hidden;pointer-events:none;border:0";
  iframe.src = `${EDITOR_ENTRY_PATH}?dark=0`;

  let readyResolve: () => void = () => undefined;
  let readyReject: (err: Error) => void = () => undefined;
  const ready = new Promise<void>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  let readyDone = false;
  const conv: Converter = { iframe, ready, pending: null };

  let booted = false;
  const sendBoot = (): void => {
    if (booted) return;
    booted = true;
    try {
      iframe.contentWindow?.postMessage(
        {
          type: "drawio:editor:boot",
          lang: "zh",
          dark: false,
          storage: {},
          colors: {},
          fonts: [],
        },
        "*",
      );
    } catch {
      /* 忽略 */
    }
  };

  const failPending = (message: string): void => {
    const p = conv.pending;
    if (!p) return;
    conv.pending = null;
    window.clearTimeout(p.timer);
    p.reject(new Error(message));
  };

  const onMessage = (ev: MessageEvent): void => {
    if (ev.source !== iframe.contentWindow) return;
    const data = ev.data as
      { type?: string; xml?: string; message?: string } | undefined;
    if (!data || typeof data.type !== "string") return;
    if (data.type === "drawio:editor:hello") {
      sendBoot();
    } else if (data.type === "drawio:editor:ready") {
      if (!readyDone) {
        readyDone = true;
        readyResolve();
      }
    } else if (data.type === "drawio:editor:loaded") {
      if (!conv.pending) return;
      try {
        iframe.contentWindow?.postMessage(
          { type: "drawio:editor:flush", seq: 1 },
          "*",
        );
      } catch {
        failPending("vsdx import flush failed");
      }
    } else if (data.type === "drawio:editor:changed") {
      const p = conv.pending;
      if (!p) return;
      if (typeof data.xml === "string" && data.xml.length > 0) {
        conv.pending = null;
        window.clearTimeout(p.timer);
        p.resolve(data.xml);
      }
    } else if (data.type === "drawio:editor:error") {
      const message = data.message || "vsdx import failed";
      if (conv.pending) failPending(message);
      else if (!readyDone) {
        readyDone = true;
        readyReject(new Error(message));
      }
    }
  };
  window.addEventListener("message", onMessage);
  iframe.addEventListener("load", sendBoot);
  document.body.appendChild(iframe);

  return conv;
}

function getConverter(): Converter {
  if (!converter) converter = createConverter();
  return converter;
}

function resetConverter(c: Converter): void {
  if (c.pending) {
    window.clearTimeout(c.pending.timer);
    c.pending.reject(new Error("vsdx import aborted"));
    c.pending = null;
  }
  try {
    c.iframe.remove();
  } catch {
    /* 忽略 */
  }
  if (converter === c) converter = null;
}

function runConversion(
  base64: string,
  fileName: string,
  timeoutMs: number,
): Promise<string> {
  const c = getConverter();
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const finishReject = (message: string): void => {
      if (settled) return;
      settled = true;
      if (c.pending) {
        window.clearTimeout(c.pending.timer);
        c.pending = null;
      }
      reject(new Error(message));
    };
    const timer = window.setTimeout(
      () => finishReject("vsdx import timeout"),
      timeoutMs,
    );
    c.pending = {
      timer,
      resolve: (xml) => {
        if (settled) return;
        settled = true;
        resolve(xml);
      },
      reject: (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      },
    };
    void c.ready.then(
      () => {
        if (settled) return;
        try {
          c.iframe.contentWindow?.postMessage(
            {
              type: "drawio:editor:import-vsdx",
              base64,
              fileName: fileName || "import.vsdx",
            },
            "*",
          );
        } catch {
          finishReject("vsdx import post failed");
        }
      },
      (err: unknown) =>
        finishReject(err instanceof Error ? err.message : String(err)),
    );
  });
}

export function importVsdxToMxfile(
  base64: string,
  fileName: string,
  cacheKey?: string | null,
  timeoutMs = 20000,
): Promise<string> {
  if (typeof document === "undefined") {
    return Promise.reject(new Error("vsdx import requires a document"));
  }
  const key =
    cacheKey && cacheKey.trim()
      ? cacheKey.trim()
      : `inline:${base64.length}:${base64.slice(0, 64)}:${base64.slice(-64)}`;
  const mem = memoryCache.get(key);
  if (mem) return Promise.resolve(mem);
  const persisted = readPersistentCache(key);
  if (persisted) {
    memoryCache.set(key, persisted);
    return Promise.resolve(persisted);
  }

  // 串行化转换（共享单例 iframe 的消息状态），避免并发请求互相串结果。
  const run = conversionQueue.then(async () => {
    const recheck = memoryCache.get(key);
    if (recheck) return recheck;
    try {
      const xml = await runConversion(base64, fileName, timeoutMs);
      memoryCache.set(key, xml);
      if (memoryCache.size > 8) {
        const first = memoryCache.keys().next().value;
        if (typeof first === "string") memoryCache.delete(first);
      }
      writePersistentCache(key, xml);
      return xml;
    } catch (err) {
      if (converter) resetConverter(converter);
      throw err;
    }
  });
  conversionQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
