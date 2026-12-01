import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import Icon from "./Icon";

interface PipMiniSource {
  url: string;
  time: number;
}

/**
 * 置顶迷你窗视图（#1913）：画面 + 关闭。
 *
 * 真实环境：由 `window=pip-mini` 子窗口装载，源经 URL 参数或 `pip-mini-source`
 * 事件注入；关闭经 `close_pip_mini` 命令，进度回传主窗口。
 * 测试环境：经 `__biaoyue_mount_pip_mini__` 钩子挂到主窗口页（生产 no-op）。
 */
export default function PipMiniWindow() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("url");
  });
  const [visible, setVisible] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return !!params.get("url");
  });
  const lastProgressRef = useRef(0);
  const progressTimerRef = useRef<number | null>(null);

  const applySource = useCallback((src: PipMiniSource) => {
    setUrl(src.url);
    setVisible(true);
    const video = videoRef.current;
    if (video) {
      video.currentTime = src.time;
    }
  }, []);

  // 首次装载：按 URL 的 time 恢复起始进度（等元数据就绪再 seek，避免被浏览器丢弃）。
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;
    const t = Number(
      new URLSearchParams(window.location.search).get("time") ?? "0",
    );
    if (!Number.isFinite(t) || t <= 0) return;
    const seek = () => {
      video.currentTime = t;
    };
    if (video.readyState >= 1) seek();
    else video.addEventListener("loadedmetadata", seek, { once: true });
    return () => video.removeEventListener("loadedmetadata", seek);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let unlistenSource: (() => void) | null = null;
    let unlistenClose: (() => void) | null = null;
    void listen<PipMiniSource>("pip-mini-source", (e) => {
      applySource(e.payload);
    }).then((fn) => {
      unlistenSource = fn;
    });
    void listen<{ time: number }>("pip-mini-close", (e) => {
      void emit("pip-mini-closed", {
        time: e.payload?.time ?? lastProgressRef.current,
      });
      setVisible(false);
      setUrl(null);
    }).then((fn) => {
      unlistenClose = fn;
    });
    return () => {
      unlistenSource?.();
      unlistenClose?.();
    };
  }, [applySource, url]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onTime = () => {
      lastProgressRef.current = video.currentTime;
      if (progressTimerRef.current) return;
      progressTimerRef.current = window.setTimeout(() => {
        progressTimerRef.current = null;
        void emit("pip-mini-progress", { time: lastProgressRef.current });
      }, 300);
    };
    video.addEventListener("timeupdate", onTime);
    return () => {
      video.removeEventListener("timeupdate", onTime);
      if (progressTimerRef.current)
        window.clearTimeout(progressTimerRef.current);
    };
  }, [url]);

  const close = useCallback(() => {
    const time = videoRef.current?.currentTime ?? lastProgressRef.current;
    void invoke("close_pip_mini", { time }).catch(() => {});
  }, []);

  if (!visible || !url) return null;

  return (
    <div data-testid="pip-mini-view" className="pip-mini-view">
      <video
        ref={videoRef}
        data-testid="pip-mini-video"
        src={url}
        playsInline
        className="pip-mini-video"
      />
      <button
        type="button"
        data-testid="pip-mini-close"
        aria-label="关闭画中画"
        onClick={close}
        className="pip-mini-close"
      >
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}
