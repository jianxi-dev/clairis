/**
 * 视频加载失败的原因分类（#2374）。
 *
 * 现状：`VideoPlayer` 的 `video:error` 处理只对 `media://` 重试一次，之后无条件
 * 落同一句「视频加载失败（可能编码不受支持或文件不可访问）」。但 `media://`
 * 404 的三种成因（未登记 / 文件不存在 / origin 拒绝，见 `media_protocol.rs`）
 * 与浏览器解码失败（`video.error.code` 命中解码类）都落同一句，用户无法诊断。
 *
 * 后端 404 响应体不带 reason（前端拿不到），所以分类只能靠前端可观测信号：
 * 协议（`media://` vs 远程/本地 http）、重试次数、`video.error.code` 与网络状态。
 * 抽成纯函数（组件文件只导出组件，避免 react-refresh 告警），单测见
 * `__tests__/videoErrorReason2374.test.ts`。
 */

/** 失败原因：文件不可访问 / 编码不支持 / 网络中断 / 未知。 */
export type VideoErrorReason = "access" | "codec" | "network" | "unknown";

export interface VideoErrorInput {
  /** 当前媒体 URL（`art.video.currentSrc || art.url`）。 */
  url: string;
  /** 已发生的 media:// 重试次数（0 = 首次失败）。 */
  retryCount: number;
  /** `video.error.code`（MediaError.code，1..4）；无错误对象时为 null。 */
  errorCode?: number | null;
  /** `video.networkState`（HTMLMediaElement，3 = NETWORK_EMPTY/无源）。 */
  networkState?: number | null;
}

export interface VideoErrorClassification {
  reason: VideoErrorReason;
  /** 用户可见的中文文案（可诊断，含可操作提示）。 */
  message: string;
}

/**
 * 解码类错误码：MEDIA_ERR_DECODE(3) 与 MEDIA_ERR_SRC_NOT_SUPPORTED(4)。
 * 命中即「编码不支持」，与文件是否可访问无关。
 *
 * 例外见 `classifyVideoError`：`media://` 的 404 也表现为 code=4，此时判
 * `access` 而非 `codec`（文件都取不到，谈不上解码）。
 */
const CODEC_ERROR_CODES = new Set([3, 4]);

/** `media://` 下仍判 `codec` 的码：只有真正的解码失败（MEDIA_ERR_DECODE）。 */
const MEDIA_CODEC_ERROR_CODES = new Set([3]);

/** `media://` 协议前缀（大小写不敏感，协议名按 RFC 3986 不区分大小写）。 */
const MEDIA_SCHEME = /^media:\/\//i;

export function isMediaUrl(url: string): boolean {
  return MEDIA_SCHEME.test(url);
}

/**
 * 把一次失败归入四类原因。
 *
 * 判定顺序（先强信号后弱信号）：
 * 1. `media://` → `access`（未登记 / ENOENT / origin 拒绝）。`media://` 的 404
 *    在浏览器侧表现为 `code=4`（SRC_NOT_SUPPORTED），与「编码不支持」同码，
 *    但文件都取不到，谈不上解码；只有真正的解码失败（`code=3`）才判 `codec`。
 * 2. 非 `media://` 且 `video.error.code` 命中解码类 → `codec`（编码不支持）。
 * 3. `networkState === 3`（NETWORK_EMPTY）→ `network`（网络中断 / 源被清空）。
 * 4. 其余 → `unknown`。
 */
export function classifyVideoError(input: VideoErrorInput): VideoErrorClassification {
  const { url, retryCount, errorCode, networkState } = input;
  const media = isMediaUrl(url);

  if (media) {
    if (errorCode != null && MEDIA_CODEC_ERROR_CODES.has(errorCode)) {
      return {
        reason: "codec",
        message: "视频编码不受支持，无法解码；请换用 H.264/AAC 等通用格式，或转换后再打开。",
      };
    }
    return {
      reason: "access",
      message:
        retryCount === 0
          ? "视频文件不可访问（可能未注册、已被移动或删除）；正在重新登记后重试…"
          : "视频文件不可访问（可能未注册、已被移动或删除）；请确认文件仍在原路径后重试。",
    };
  }

  if (errorCode != null && CODEC_ERROR_CODES.has(errorCode)) {
    return {
      reason: "codec",
      message: "视频编码不受支持，无法解码；请换用 H.264/AAC 等通用格式，或转换后再打开。",
    };
  }

  if (networkState === 3) {
    return {
      reason: "network",
      message: "网络中断，视频源已断开；请检查网络连接后重试。",
    };
  }

  return {
    reason: "unknown",
    message: "视频加载失败，原因未知；请重试或换一个文件打开。",
  };
}

/** media:// 失败的最大重试次数（#2374：从 1 次提高到 2 次）。 */
export const MEDIA_MAX_RETRIES = 2;

/**
 * 第 n 次重试前的退避毫秒（n 从 1 起）。
 * 第二次前稍作退避，避免与 ArtPlayer 内建重连（RECONNECT_SLEEP_TIME=1000ms）
 * 抢跑：首次立即重试，第二次等 600ms。
 */
export function mediaRetryDelayMs(retry: number): number {
  return retry <= 1 ? 0 : 600;
}
