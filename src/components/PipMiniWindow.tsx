import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import Icon from "./Icon";

interface PipMiniSource {
  url: string;
  time: number;
  ownerId?: string;
  playing?: boolean;
}

/**
 * 置顶迷你窗视图（#1913 画面 + 关闭；#1914 可拖进度 + 播放/暂停）。
 *
 * 真实环境：由 `window=pip-mini` 子窗口装载，源经 URL 参数或 `pip-mini-source`
 * 事件注入；控制经 `pip-mini:*` 定向事件与主窗口双向同步（带 ownerId 防多格串扰）。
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
  const [playing, setPlaying] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("playing") === "1";
  });
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const lastProgressRef = useRef(0);
  const progressTimerRef = useRef<number | null>(null);
  const ownerIdRef = useRef<string | undefined>(undefined);
  const playingRef = useRef(false);
  const seekTimeRef = useRef(0);

  const applySource = useCallback((src: PipMiniSource) => {
    ownerIdRef.current = src.ownerId;
    playingRef.current = src.playing ?? false;
    seekTimeRef.current = src.time;
    setPlaying(playingRef.current);
    setUrl(src.url);
    setVisible(true);
  }, []);

  // src 经属性赋值（而非 JSX prop）：测试环境 media:// 重写依赖原型 setter。
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;
    video.src = url;
  }, [url]);

  // 首装/换源：元数据就绪后 seek 到起始进度，并按交接的播放态决定 play/pause。
  // 首装值取自 URL 参数，换源值取自 pip-mini-source payload（applySource 已写入 ref）。
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;
    const params = new URLSearchParams(window.location.search);
    const urlTime = Number(params.get("time") ?? "0");
    const urlPlaying = params.get("playing") === "1";
    const t =
      Number.isFinite(urlTime) && urlTime > 0 ? urlTime : seekTimeRef.current;
    const wantPlay = params.has("playing") ? urlPlaying : playingRef.current;
    const start = () => {
      if (Number.isFinite(t) && t > 0) video.currentTime = t;
      if (wantPlay) void video.play().catch(() => {});
      else video.pause();
    };
    if (video.readyState >= 1) start();
    else video.addEventListener("loadedmetadata", start, { once: true });
    return () => video.removeEventListener("loadedmetadata", start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    const closeRef: { current: (() => void) | null } = { current: null };
    void listen<PipMiniSource>("pip-mini-source", (e) => {
      applySource(e.payload);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisteners.push(fn);
    });
    void listen<{ time: number; ownerId?: string }>("pip-mini-close", (e) => {
      void emit("pip-mini-closed", {
        time: e.payload?.time ?? lastProgressRef.current,
        ownerId: e.payload?.ownerId ?? ownerIdRef.current,
      });
      setVisible(false);
      setUrl(null);
      while (unlisteners.length) unlisteners.pop()?.();
      closeRef.current?.();
    }).then((fn) => {
      if (cancelled) fn();
      else {
        unlisteners.push(fn);
        closeRef.current = fn;
      }
    });
    return () => {
      cancelled = true;
      while (unlisteners.length) unlisteners.pop()?.();
    };
  }, [applySource]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onTime = () => {
      lastProgressRef.current = video.currentTime;
      setCurrentTime(video.currentTime);
      if (progressTimerRef.current) return;
      progressTimerRef.current = window.setTimeout(() => {
        progressTimerRef.current = null;
        void emit("pip-mini-progress", {
          time: lastProgressRef.current,
          ownerId: ownerIdRef.current,
        });
      }, 300);
    };
    const onPlay = () => {
      setPlaying(true);
      void emit("pip-mini-play-state", {
        playing: true,
        ownerId: ownerIdRef.current,
      });
    };
    const onPause = () => {
      setPlaying(false);
      void emit("pip-mini-play-state", {
        playing: false,
        ownerId: ownerIdRef.current,
      });
    };
    const onLoaded = () => setDuration(video.duration || 0);
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("loadedmetadata", onLoaded);
    return () => {
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("loadedmetadata", onLoaded);
      if (progressTimerRef.current)
        window.clearTimeout(progressTimerRef.current);
    };
  }, [url]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  }, []);

  const onSeek = useCallback((value: number) => {
    const video = videoRef.current;
    if (!video) return;
    const t = Number(value);
    if (!Number.isFinite(t)) return;
    video.currentTime = t;
    setCurrentTime(t);
    lastProgressRef.current = t;
    void emit("pip-mini-progress", { time: t, ownerId: ownerIdRef.current });
  }, []);

  const close = useCallback(() => {
    const video = videoRef.current;
    const time = video?.currentTime ?? lastProgressRef.current;
    const isPlaying = video ? !video.paused : playingRef.current;
    playingRef.current = isPlaying;
    void invoke("close_pip_mini", {
      time,
      ownerId: ownerIdRef.current,
      playing: isPlaying,
    }).catch(() => {});
  }, []);

  if (!visible || !url) return null;

  return (
    <div data-testid="pip-mini-view" className="pip-mini-view">
      <video
        ref={videoRef}
        data-testid="pip-mini-video"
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
      <div className="pip-mini-controls">
        <button
          type="button"
          data-testid="pip-mini-play-toggle"
          aria-label={playing ? "暂停" : "播放"}
          onClick={togglePlay}
          className="pip-mini-play-toggle"
        >
          <Icon name={playing ? "pause" : "play"} size={18} />
        </button>
        <input
          type="range"
          data-testid="pip-mini-progress"
          className="pip-mini-progress"
          min={0}
          max={duration || 0}
          step={0.1}
          value={currentTime}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="播放进度"
        />
      </div>
    </div>
  );
}
