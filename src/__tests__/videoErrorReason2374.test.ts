// #2374：视频加载失败文案不区分原因、media:// 重试仅一次。
//
// 真根因（读代码确认）：
// 1. `VideoPlayer.tsx` 的 `video:error` 处理用 `mediaRetried` 单次兜底，第二次
//    失败即落同一句文案，无法区分「文件不可访问」与「编码不支持」。
// 2. `media_protocol.rs` 的 404 有 not_allowed / enoent / metadata 三种 reason，
//    但响应体不带 reason，前端拿不到 → 只能靠前端可观测信号分类。
//
// 本文件锁两条契约：
// - `classifyVideoError`：给定（url 协议、重试次数、error.code、networkState）
//   → 四类原因 + 中文文案。
// - `MEDIA_MAX_RETRIES` / `mediaRetryDelayMs`：media:// 重试 2 次、第二次前退避。
import { describe, it, expect } from "vitest";
import {
  classifyVideoError,
  isMediaUrl,
  mediaRetryDelayMs,
  MEDIA_MAX_RETRIES,
} from "../components/Content/videoErrorReason";

describe("#2374 视频失败原因分类", () => {
  it("media:// 首次失败 → access（未注册/文件不可访问），文案含重试提示", () => {
    const r = classifyVideoError({
      url: "media://localhost/tmp/clip.mp4",
      retryCount: 0,
      errorCode: null,
      networkState: 1,
    });
    expect(r.reason).toBe("access");
    expect(r.message).toContain("不可访问");
    expect(r.message).toContain("重试");
  });

  it("media:// 重试已用尽 → access，文案不含「正在重试」", () => {
    const r = classifyVideoError({
      url: "media://localhost/tmp/clip.mp4",
      retryCount: MEDIA_MAX_RETRIES,
      errorCode: null,
      networkState: 1,
    });
    expect(r.reason).toBe("access");
    expect(r.message).toContain("不可访问");
    expect(r.message).not.toContain("正在重新登记");
  });

  it("MEDIA_ERR_DECODE(3) → codec，文案点明编码不支持", () => {
    const r = classifyVideoError({
      url: "media://localhost/tmp/clip.mkv",
      retryCount: 0,
      errorCode: 3,
      networkState: 1,
    });
    expect(r.reason).toBe("codec");
    expect(r.message).toContain("编码不受支持");
  });

  it("MEDIA_ERR_SRC_NOT_SUPPORTED(4) → codec（远程 http 源同样判码）", () => {
    const r = classifyVideoError({
      url: "https://example.com/clip.mkv",
      retryCount: 0,
      errorCode: 4,
      networkState: 1,
    });
    expect(r.reason).toBe("codec");
    expect(r.message).toContain("编码不受支持");
  });

  it("media:// + code=4（404 表现为 SRC_NOT_SUPPORTED）→ access，非 codec", () => {
    const r = classifyVideoError({
      url: "media://localhost/tmp/missing.mp4",
      retryCount: 0,
      errorCode: 4,
      networkState: 1,
    });
    expect(r.reason).toBe("access");
    expect(r.message).toContain("不可访问");
    expect(r.message).toContain("正在重新登记");
    expect(r.message).not.toContain("编码不受支持");
  });

  it("media:// + code=4 重试已用尽 → access，文案不含「正在重试」", () => {
    const r = classifyVideoError({
      url: "media://localhost/tmp/missing.mp4",
      retryCount: MEDIA_MAX_RETRIES,
      errorCode: 4,
      networkState: 1,
    });
    expect(r.reason).toBe("access");
    expect(r.message).toContain("不可访问");
    expect(r.message).not.toContain("正在重新登记");
  });

  it("远程 http + networkState=3 → network（网络中断）", () => {
    const r = classifyVideoError({
      url: "https://example.com/clip.mp4",
      retryCount: 0,
      errorCode: null,
      networkState: 3,
    });
    expect(r.reason).toBe("network");
    expect(r.message).toContain("网络中断");
  });

  it("远程 http + 无错误码 + 网络正常 → unknown", () => {
    const r = classifyVideoError({
      url: "https://example.com/clip.mp4",
      retryCount: 0,
      errorCode: null,
      networkState: 1,
    });
    expect(r.reason).toBe("unknown");
    expect(r.message).toContain("原因未知");
  });

  it("media:// 无解码码时优先判 access（文件取不到谈不上解码）", () => {
    const r = classifyVideoError({
      url: "media://localhost/tmp/clip.mp4",
      retryCount: 0,
      errorCode: 2, // NETWORK_ERR，非解码类
      networkState: 1,
    });
    expect(r.reason).toBe("access");
  });

  it("isMediaUrl 大小写不敏感", () => {
    expect(isMediaUrl("media://localhost/a.mp4")).toBe(true);
    expect(isMediaUrl("MEDIA://localhost/a.mp4")).toBe(true);
    expect(isMediaUrl("https://a.com/a.mp4")).toBe(false);
    expect(isMediaUrl("")).toBe(false);
  });
});

describe("#2374 media:// 重试契约", () => {
  it("重试上限为 2（原 1 次不够）", () => {
    expect(MEDIA_MAX_RETRIES).toBe(2);
  });

  it("首次重试无退避，第二次前退避 600ms（避开 ArtPlayer 内建 1000ms 重连）", () => {
    expect(mediaRetryDelayMs(1)).toBe(0);
    expect(mediaRetryDelayMs(2)).toBe(600);
    expect(mediaRetryDelayMs(3)).toBe(600);
  });
});
