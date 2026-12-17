import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import Artplayer from "artplayer";
import {
  resumeVisibleBrowserWebviews,
  suspendVisibleBrowserWebviews,
} from "../../lib/browserHost";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getActiveEditorView } from "../../editors/editorRef";
import { useStore } from "../../stores";
import { useEditorStore } from "../../stores/editorStore";
import Icon from "../Icon";
import { iconSvg, type IconName } from "../../ui/icons";
import { isMediaMuted, setMediaMuted, subscribeMediaMute } from "./mediaMute";
import { decideNextIndex, shuffleRoundNeedsReset } from "./videoShuffle";
import { splitPlaylistEntries } from "./videoTrackFilter";
import {
  classifyVideoError,
  isMediaUrl,
  MEDIA_MAX_RETRIES,
  mediaRetryDelayMs,
} from "./videoErrorReason";
import {
  clampBrightness,
  clampSeek,
  clampVolume,
  wheelGestureSide,
  wheelGestureStep,
} from "./videoGesture";
import { mediaDirOf, readSavedMediaIndex, saveMediaIndex } from "./mediaIndex";
import { mediaKindOf, mediaUrlForPath } from "../../lib/mediaUrl";
import { pickMediaPaths } from "../../lib/playlistMediaPicker";
import {
  createWindowFullscreenGuard,
  reconcileFullscreen,
} from "../../lib/fullscreenReconcile";
import { isTauriEnv } from "../../utils/tauri";
import { mediaHotkeyBindings } from "../../lib/keybindings/mediaHotkeys";
import { getSurfaceItems } from "../../lib/dataSurfaces/store";
import type { KeybindingSpec } from "../../lib/dataSurfaces/loader";
import { MEDIA_FULLSCREEN_EXIT_EVENT } from "./mediaPlayerState";
import { selectPreviewMediaSlot } from "./previewMediaSelection";

/**
 * 媒体预览播放器（ArtPlayer 封装）
 *
 * 全屏策略：网页全屏（fullscreenWeb）铺满 webview，同时同步 Tauri 窗口全屏
 * （setFullscreen）隐藏系统标题栏 —— 双击、全屏按钮、F 键统一触发。
 *
 * 增强功能（v1.1）：
 * - 播放列表：同目录视频/音频，浮层从播放列表按钮处弹出，switchUrl 切集
 * - 三态循环：不循环 / 单集循环（option.loop）/ 列表循环（video:ended 接管），
 *   循环按钮图标随模式变化，播放列表头部同步
 * - 画中画：pip 按钮（ArtPlayer 原生）
 * - 多字幕：同目录同名 .srt/.ass/.vtt，轨道切换 + 上下位置
 * - 续播记忆：再次打开直接 seek 到上次位置并播放，notice 提示「已续播到 mm:ss」
 * - 音频：频谱图（Web Audio AnalyserNode + canvas）+ 音符 poster 兜底
 * - 时间戳笔记：可拖动/可调整大小的输入窗，写入 inbox 或插入当前 md 编辑器
 *
 * 快捷键（仅播放器聚焦时生效，不干扰编辑器）：12 条媒体键由 `keybindings` 面
 * 解析出的 event.code 逐条注册（面未加载回落默认集），内置热键已关。
 * 空格 播放/暂停 · ←/→ 快退/快进 · ↑/↓ 音量 · F 全屏 · M 静音 · N/P 上一集/下一集 ·
 * L 循环模式 · C 字幕轨道 · X 字幕位置 · T 时间戳笔记
 */

interface MediaEntry {
  path: string;
  name: string;
  kind: string;
  target: string;
}

interface VideoPlayerProps {
  /** 本地文件路径（用于 media 协议白名单注册 + 播放列表定位） */
  filePath: string;
  /** media:// 协议 URL（支持 Range 流式） */
  url: string;
  /** 文件类型：video / audio（audio 显示频谱图） */
  fileKind?: "video" | "audio";
  /** MD 内嵌视频上下文：仅此上下文提供「满页面宽度」档（#1859；全屏全上下文可用） */
  embedded?: boolean;
  /**
   * 内嵌占位定位键（#2467）：编辑态覆盖层根 pointer-events:none，右键命中的
   * 是 `.cm-media-widget` 占位而非 `$player`，须按 `paneId@slotKey` 精确匹配回
   * 本播放器。预览态 slotKey 缺省，按 paneId 单占位匹配。
   */
  paneId?: string;
  slotKey?: string;
  /**
   * 覆盖层宿主渲染（MediaPlayerHost 传入）：编辑态覆盖层根 pointer-events:none，
   * 右键命中的是 `.cm-media-widget` 占位而非 `$player`，需按占位回退匹配（#2467）。
   * 占位内联的 VideoPlayer（预览态 / 浮层）必须为 false——否则隐藏的预览态播放器
   * 会匹配到编辑态占位，编辑态右键同时触发两个播放器 → 双声。
   */
  slotOverlay?: boolean;
  /** 初始播放位置（秒）：悬浮小窗在当前位置续播（#1837） */
  initialTime?: number;
  /** 播放位置回报（秒）：宿主据此记录当前源位置供悬浮窗续播（#1837） */
  onTimeUpdate?: (time: number) => void;
}

type LoopMode = "none" | "single" | "playlist" | "shuffle";

const LOOP_ORDER: LoopMode[] = ["none", "single", "playlist", "shuffle"];
const LOOP_LABEL: Record<LoopMode, string> = {
  none: "不循环",
  single: "单集循环",
  playlist: "列表循环",
  shuffle: "随机播放",
};

const LOOP_ICON_NAME: Record<LoopMode, IconName> = {
  none: "loopNone",
  single: "loopSingle",
  playlist: "loopPlaylist",
  shuffle: "loopShuffle",
};

// .art-icon 外壳复用 ArtPlayer 原生控件的 36px 尺寸/缩放；内层 svg 保持 22px 与原生一致。
const PLAYER_ICON_SIZE = 22;

function togglePictureInPicture(video: HTMLVideoElement): void {
  if (document.pictureInPictureElement === video) {
    void document.exitPictureInPicture();
    return;
  }
  const pending = document.pictureInPictureElement
    ? document.exitPictureInPicture()
    : Promise.resolve();
  void pending.then(() => video.requestPictureInPicture?.()).catch(() => {});
}

function controlSvg(name: IconName): string {
  return `<i class="art-icon">${iconSvg(name, PLAYER_ICON_SIZE)}</i>`;
}

function loopControlSvg(mode: LoopMode): string {
  const svg = controlSvg(LOOP_ICON_NAME[mode]);
  return mode === "none" ? svg.replace("<i ", '<i style="opacity:0.45" ') : svg;
}

/** 秒 → mm:ss */
function formatTime(t: number): string {
  const s = Math.max(0, Math.floor(t));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

/** 文件路径 → 文件名 */
function baseName(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] || path;
}

const SHORTCUT_ROWS: Array<[string, string]> = [
  ["空格", "播放 / 暂停"],
  ["←/→", "快退 / 快进 5s"],
  ["↑/↓", "音量"],
  ["F", "全屏"],
  ["M", "静音"],
  ["N / P", "上一集 / 下一集"],
  ["L", "循环模式"],
  ["C", "字幕轨道"],
  ["X", "字幕上 / 下"],
  ["T", "时间戳笔记"],
  ["S", "截取画面"],
  ["I", "画中画"],
  ["V", "画面菜单"],
  ["B", "播放列表"],
  ["R", "旋转画面"],
  ["G", "倍速菜单"],
  ["Esc", "退出全屏"],
  ["双击", "全屏"],
];

const RESUME_MIN_SECONDS = 5;

/** 倍速档位：label 直接做主控件文案，比图标更容易一眼读出当前速度。 */
const PLAYBACK_RATES: Array<{ value: number; label: string }> = [
  { value: 0.5, label: "0.5×" },
  { value: 0.75, label: "0.75×" },
  { value: 1, label: "1.0×" },
  { value: 1.25, label: "1.25×" },
  { value: 1.5, label: "1.5×" },
  { value: 2, label: "2.0×" },
];

function rateControlHtml(): string {
  return controlSvg("speed");
}

function rateAngle(rate: number): number {
  const raw = Math.log2(Math.max(rate, 0.01)) * 60;
  return Math.round(Math.max(-60, Math.min(60, raw)));
}

function RateDial({ rate }: { rate: number }) {
  const angle = rateAngle(rate);
  return (
    <svg
      data-rate-dial
      data-angle={angle}
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      aria-hidden="true"
      style={{ flex: "0 0 auto" }}
    >
      <path d="M4.5 18a8 8 0 1115 0" opacity="0.55" />
      <path
        d="M12 14V8.8"
        strokeWidth="2"
        transform={`rotate(${angle} 12 14)`}
      />
      <circle cx="12" cy="14" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  );
}

type PopoverKind =
  "playlist" | "subtitle" | "hints" | "rate" | "visual" | "width" | null;

const POPOVER_WIDTH: Record<Exclude<PopoverKind, null>, number> = {
  playlist: 260,
  subtitle: 230,
  hints: 168,
  rate: 88,
  visual: 210,
  width: 150,
};

function popoverWidthFor(kind: PopoverKind): number {
  return kind ? POPOVER_WIDTH[kind] : 0;
}

/** 宽度档：默认（格内）/ 满页面宽度（铺满 webview）/ 全屏（整个计算机屏幕）。 */
type WidthMode = "default" | "page" | "fullscreen";

/** 浮层锚点：相对播放器容器的偏移 */
interface PopoverAnchor {
  left: number;
  bottom: number;
}

export default function VideoPlayer({
  filePath,
  url,
  fileKind = "video",
  embedded = false,
  paneId,
  slotKey,
  slotOverlay = false,
  initialTime = 0,
  onTimeUpdate,
}: VideoPlayerProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const mediaDark = useEditorStore(
    (s) => (s.config.mediaTheme ?? "dark") !== "follow",
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const artRef = useRef<Artplayer | null>(null);
  const [error, setError] = useState<string | null>(null);

  // props 的 ref 镜像（常驻实例读取最新值，避免创建 effect 因 props 变化重建）
  const urlRef = useRef(url);
  const filePathRef = useRef(filePath);
  useEffect(() => {
    filePathRef.current = filePath;
  }, [filePath]);
  const fileKindRef = useRef(fileKind);
  useEffect(() => {
    fileKindRef.current = fileKind;
  }, [fileKind]);
  const embeddedRef = useRef(embedded);
  useEffect(() => {
    embeddedRef.current = embedded;
  }, [embedded]);
  const paneIdRef = useRef(paneId);
  useEffect(() => {
    paneIdRef.current = paneId;
  }, [paneId]);
  const slotKeyRef = useRef(slotKey);
  useEffect(() => {
    slotKeyRef.current = slotKey;
  }, [slotKey]);
  const slotOverlayRef = useRef(slotOverlay);
  useEffect(() => {
    slotOverlayRef.current = slotOverlay;
  }, [slotOverlay]);
  const initialTimeRef = useRef(initialTime);
  useEffect(() => {
    initialTimeRef.current = initialTime;
  }, [initialTime]);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  useEffect(() => {
    onTimeUpdateRef.current = onTimeUpdate;
  }, [onTimeUpdate]);

  const [playlist, setPlaylist] = useState<MediaEntry[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [webFullscreen, setWebFullscreen] = useState(false);
  const [widthMode, setWidthModeState] = useState<WidthMode>("default");
  // 原生 resize 对账（#944）的监听闭包挂载一次，须经 ref 读最新值
  const webFullscreenRef = useRef(false);
  const widthModeRef = useRef<WidthMode>("default");
  webFullscreenRef.current = webFullscreen;
  widthModeRef.current = widthMode;
  const skipWindowSyncRef = useRef(false);
  // 窗口全屏动作守卫（#1838）：进入/退出链各两段异步，并发触发会互相覆盖。
  const windowFullscreenGuardRef = useRef<ReturnType<
    typeof createWindowFullscreenGuard
  > | null>(null);
  const [, setLoopMode] = useState<LoopMode>("none");
  const [rate, setRate] = useState(1);
  const [frame, setFrame] = useState({
    rotation: 0,
    zoom: 1,
    brightness: 1,
    contrast: 1,
    panX: 0,
    panY: 0,
  });
  const [subtitlePos, setSubtitlePos] = useState<"bottom" | "top">("bottom");
  const [activeSubtitle, setActiveSubtitle] = useState<string>("");
  const [subtitleList, setSubtitleList] = useState<MediaEntry[]>([]);

  const [popover, setPopover] = useState<PopoverKind>(null);
  const [popoverFixed, setPopoverFixed] = useState(false);
  const [popoverAnchor, setPopoverAnchor] = useState<PopoverAnchor>({
    left: 0,
    bottom: 0,
  });
  // 浮层可用高度（px）：按钮上方到播放器顶缘的距离。仅作 maxHeight 钳制——
  // 长清单（快捷键 18 行）收缩滚动，短面板（亮度/字幕）保持内容实高，
  // 不被撑满（#2723：双锚定 top+bottom 会拉伸绝对定位元素，短面板下半空白）。
  const [popoverMaxH, setPopoverMaxH] = useState(0);

  const [thumb, setThumb] = useState<{
    left: number;
    bottom: number;
    t: number;
  } | null>(null);
  // #1953 复测③：弹层亮出 ≠ 真帧就绪。thumb 只携带定位，canvas 内容要等
  // 异步 seek 的 onSeeked 绘入；此前弹层先以空白盒出现 ~50-300ms 再被真帧替换 = 闪切。
  // thumbReady 由 onSeeked 绘帧成功后置真，弹层 opacity 与 Artplayer 时间气泡
  // 隐藏都门控在它之上——等待期保留气泡作即时反馈，真帧就绪与气泡隐藏同帧原子切换。
  const [thumbReady, setThumbReady] = useState(false);
  const thumbActive = thumb !== null;
  const thumbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const thumbVideoRef = useRef<HTMLVideoElement | null>(null);
  // 会话起始复位：canvas 随弹层卸载重建，旧会话 ready 残留会亮空画布；
  // layout effect + setState 保证 paint 前完成复位，绝不亮空白帧。
  useLayoutEffect(() => {
    if (thumbActive) setThumbReady(false);
  }, [thumbActive]);
  // 缩略图显隐同步到 $player 类：隐藏 Artplayer 自带的时间气泡，
  // 避免与缩略图同屏两处时间（#1953 复测；音频无缩略图，气泡保留）。
  // 门控 thumbReady：真帧就绪才隐藏气泡，等待期保留气泡作即时反馈。
  useLayoutEffect(() => {
    const player = artRef.current?.template?.$player;
    if (!player) return;
    player.classList.toggle("vp-thumb-show", thumbActive && thumbReady);
  }, [thumbActive, thumbReady]);
  const [shotNotice, setShotNotice] = useState<{
    text: string;
    left: number;
    bottom: number;
  } | null>(null);
  const hoverCloseTimer = useRef<number | null>(null);
  // 单击画面切换控制条显隐的延时定时器（#1862）：与双击全屏区分，
  // 双击时清掉单击定时器，避免「双击进全屏」被误判成两次单击切控制条。
  const clickTimer = useRef<number | null>(null);

  // 亮度手势浮层（#1860）：仅手势改亮度时出现，版式沿用 ArtPlayer notice。
  const [brightnessHud, setBrightnessHud] = useState<{
    value: number;
    visible: boolean;
  } | null>(null);
  // HUD 挂进 $player（与 ArtPlayer notice 同容器）：全屏层叠与定位天然一致。
  const [brightnessHudHost, setBrightnessHudHost] =
    useState<HTMLElement | null>(null);
  const brightnessHideTimer = useRef<number | null>(null);
  const brightnessRemoveTimer = useRef<number | null>(null);
  // 手势改亮度的标记：wheel / touch 左半置位，由 frame 副作用统一弹浮层
  const gestureBrightnessRef = useRef(false);

  const clearBrightnessTimers = useCallback(() => {
    if (brightnessHideTimer.current) {
      window.clearTimeout(brightnessHideTimer.current);
      brightnessHideTimer.current = null;
    }
    if (brightnessRemoveTimer.current) {
      window.clearTimeout(brightnessRemoveTimer.current);
      brightnessRemoveTimer.current = null;
    }
  }, []);

  const showBrightnessHud = useCallback(
    (value: number) => {
      clearBrightnessTimers();
      setBrightnessHud({ value, visible: true });
      // 1.6s 后开始淡出（CSS 过渡 200ms），1.9s 后卸载节点
      brightnessHideTimer.current = window.setTimeout(() => {
        setBrightnessHud((prev) => (prev ? { ...prev, visible: false } : prev));
      }, 1600);
      brightnessRemoveTimer.current = window.setTimeout(() => {
        setBrightnessHud(null);
      }, 1900);
    },
    [clearBrightnessTimers],
  );

  // 手势标记 → 弹浮层：只在手势路径置位，visual 面板滑条不会触发
  useEffect(() => {
    if (!gestureBrightnessRef.current) return;
    gestureBrightnessRef.current = false;
    showBrightnessHud(frame.brightness);
  }, [frame.brightness, showBrightnessHud]);

  const [showNote, setShowNote] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [noteTime, setNoteTime] = useState(0);
  // 笔记窗口几何：x/y 为相对容器偏移，width/height 为尺寸
  const [noteRect, setNoteRect] = useState({ x: 0, y: 0, w: 360, h: 220 });

  const loopRef = useRef<LoopMode>("none");
  // 随机态本轮已播索引（#1858）：切到 shuffle 时重置为当前项，切离即清空。
  const shufflePlayedRef = useRef<Set<number>>(new Set());
  const rateRef = useRef(1);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const applyFrameRef = useRef<(next: Partial<typeof frame>) => void>(() => {});
  const refitForRotationRef = useRef<(rotated: boolean) => void>(() => {});
  const scheduleFitRef = useRef<() => void>(() => {});
  const lastFitRotationRef = useRef(0);
  const currentIndexRef = useRef(-1);
  const currentEntryRef = useRef<MediaEntry | null>(null);
  const pendingIndexRef = useRef(-1);
  const clearSubtitleTrack = useCallback(() => {
    const tpl = artRef.current?.template as unknown as
      { $track?: HTMLTrackElement; $subtitle?: HTMLElement } | undefined;
    tpl?.$track?.removeAttribute("src");
    if (tpl?.$subtitle) tpl.$subtitle.innerHTML = "";
  }, []);

  // 进入静音前保存的音量，取消静音时恢复（#1928）。
  const savedVolumeRef = useRef<number | null>(null);
  // 音频频谱的 Web Audio 输出闸门（#1945）：元素接入 Web Audio 图后输出只走该图，
  // video.volume/muted 不作用于图输出，故用 GainNode 作总闸。
  const audioGateRef = useRef<{
    gain: GainNode;
    ctx: AudioContext;
    setMuted: (m: boolean) => void;
  } | null>(null);
  /** 把「Web Audio 输出是否静音」反映到容器 dataset，供 e2e 断言闸门状态。 */
  const markAudioGate = useCallback((muted: boolean) => {
    const el = containerRef.current;
    if (!el) return;
    if (muted) el.dataset.audioMuted = "1";
    else el.removeAttribute("data-audio-muted");
  }, []);
  /**
   * 应用静音态：静音=先 volume=0 再 muted=true（不 pause，A-5.1）；
   * 取消静音=恢复进入静音前的音量。m 省略时读唯一真源 isMediaMuted。
   * 音频频谱通路另经 GainNode 闸门（#1945），否则 Web Audio 输出不受 volume/muted 控制。
   */
  const applyMuteState = useCallback(
    (art: Artplayer, m = isMediaMuted(filePath)) => {
      const video = art.video;
      if (m) {
        if (savedVolumeRef.current === null && video.volume > 0) {
          savedVolumeRef.current = video.volume;
        }
        video.volume = 0;
        art.muted = true;
      } else {
        if (savedVolumeRef.current !== null) {
          video.volume = savedVolumeRef.current;
          savedVolumeRef.current = null;
        }
        art.muted = false;
      }
      const gate = audioGateRef.current;
      if (gate) gate.setMuted(m);
      else markAudioGate(m);
    },
    [filePath, markAudioGate],
  );

  useEffect(() => {
    // 静音按文件路径隔离：只应用本实例文件的状态，避免串音（#669）。
    // 静音即时且不暂停（D4 / A-5.1）：先把 volume 归零再置 muted，浏览器在
    // 同一帧内即无声；取消静音恢复进入静音前的音量。旧实现「先 pause 再 muted」
    // 会让播放键静音后停住，与「点击暂停才停」的直觉冲突。
    const apply = (key: string, m: boolean) => {
      if (key !== filePath) return;
      const art = artRef.current;
      if (!art) return;
      applyMuteState(art, m);
    };
    apply(filePath, isMediaMuted(filePath));
    return subscribeMediaMute(apply);
  }, [filePath, applyMuteState]);
  const subtitlePosRef = useRef<"bottom" | "top">("bottom");
  const playlistRef = useRef<MediaEntry[]>([]);
  // 列表选中态（#1908）：单击置选中、双击播放；「−」以选中行为目标。
  // 默认 -1 = 无选中；与 currentIndex 解耦（当前播放项 ≠ 选中行）。
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const selectedIndexRef = useRef(-1);
  // 单击/双击区分定时器（与画面点击模型同款 250ms）：双击时清掉单击定时器。
  const rowClickTimer = useRef<number | null>(null);
  const selectRow = useCallback((i: number) => {
    selectedIndexRef.current = i;
    setSelectedIndex(i);
  }, []);
  const cancelRowClick = useCallback(() => {
    if (rowClickTimer.current) {
      window.clearTimeout(rowClickTimer.current);
      rowClickTimer.current = null;
    }
  }, []);
  const subtitleRef = useRef<MediaEntry[]>([]);
  const allSubsRef = useRef<MediaEntry[]>([]);
  const activeSubtitleRef = useRef("");

  // 控件按钮引用（浮层锚定）
  const playlistBtnRef = useRef<HTMLElement | null>(null);
  const visualBtnRef = useRef<HTMLElement | null>(null);
  const rateBtnRef = useRef<HTMLElement | null>(null);
  const subtitleBtnRef = useRef<HTMLElement | null>(null);
  const hintsBtnRef = useRef<HTMLElement | null>(null);

  // 笔记窗口拖拽 / resize
  const noteDragRef = useRef<{
    mode: "move" | "resize" | null;
    /** 四角 resize 方向：nw/ne/sw/se */
    resizeDir?: "nw" | "ne" | "sw" | "se";
    startX: number;
    startY: number;
    startRect: { x: number; y: number; w: number; h: number };
  }>({
    mode: null,
    startX: 0,
    startY: 0,
    startRect: { x: 0, y: 0, w: 0, h: 0 },
  });

  // 浮层当前值 ref（mounted 闭包读取，避免播放器因 popover 状态重建）
  const popoverRef = useRef<PopoverKind>(null);
  useEffect(() => {
    popoverRef.current = popover;
  }, [popover]);
  /** 当前浮窗对应的触发按钮：hover 保持区 = 按钮 ∪ 浮窗（#2723）。 */
  const popoverBtnRef = useRef<HTMLElement | null>(null);
  /** 浮窗容器：hover 保持区判定的另一缘（#2723）。 */
  const popoverPanelRef = useRef<HTMLDivElement | null>(null);

  /**
   * 设置倍速并同步主控件文案。
   *
   * 变调修正必须同时写 `preservesPitch` 与旧 WebKit 的 `webkitPreservesPitch`：
   * 只写前者时部分 WebKit 内核仍会变调（听感上 1.5× 像快放磁带的尖叫）。
   */
  const applyRate = useCallback((value: number) => {
    rateRef.current = value;
    setRate(value);
    const video = artRef.current?.video;
    if (!video) return;
    video.playbackRate = value;
    video.preservesPitch = true;
    (
      video as HTMLVideoElement & { webkitPreservesPitch?: boolean }
    ).webkitPreservesPitch = true;
  }, []);

  /** 计算按钮相对播放器容器的锚点（浮层从按钮处弹出，右侧不超出容器） */
  const anchorFor = useCallback(
    (
      btn: HTMLElement | null,
      popoverWidth: number,
      cursorX?: number,
    ): PopoverAnchor => {
      const container = containerRef.current;
      if (!container || !btn) return { left: 0, bottom: 0 };
      const cr = container.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      const center = cursorX ?? br.left + br.width / 2;
      const raw = center - cr.left - popoverWidth / 2;
      const maxLeft = Math.max(8, cr.width - popoverWidth - 8);
      // 浮层以 rootRef 为定位基准（absolute 最近 positioned 祖先），bottom 必须
      // 按 rootRef 底缘算；rootRef 可能比 containerRef 高（内容溢出），用 cr.bottom
      // 会让面板底缘越出容器（#2377）。
      const rr = rootRef.current?.getBoundingClientRect();
      const baseBottom = rr ? rr.bottom : cr.bottom;
      return {
        left: Math.min(Math.max(8, raw), maxLeft),
        bottom: baseBottom - br.top,
      };
    },
    [],
  );

  const fixedAnchorFor = useCallback(
    (
      btn: HTMLElement | null,
      popoverWidth: number,
      cursorX?: number,
    ): PopoverAnchor => {
      if (!btn) return { left: 0, bottom: 0 };
      const br = btn.getBoundingClientRect();
      const center = cursorX ?? br.left + br.width / 2;
      const maxLeft = Math.max(8, window.innerWidth - popoverWidth - 8);
      return {
        left: Math.min(Math.max(8, center - popoverWidth / 2), maxLeft),
        bottom: window.innerHeight - br.top + 8,
      };
    },
    [],
  );

  const cancelPopoverClose = useCallback(() => {
    if (hoverCloseTimer.current !== null) {
      window.clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
  }, []);

  const schedulePopoverClose = useCallback(() => {
    cancelPopoverClose();
    hoverCloseTimer.current = window.setTimeout(() => {
      hoverCloseTimer.current = null;
      setPopover(null);
    }, 180);
  }, [cancelPopoverClose]);

  useEffect(() => cancelPopoverClose, [cancelPopoverClose]);

  // #2723：浮窗滑入即消失。透明 hover 桥依赖合成 mouseenter/pointerenter，
  // WKWebView 下穿间隙时事件时序不可靠，180ms 宽限在指针到达面板前耗尽。
  // 改为 document 级 pointermove 判定指针是否落在「按钮 ∪ 浮窗」并集内：
  // 在则取消关闭，不在则启动倒计时。几何用实时 rect，不依赖桥的命中。
  useEffect(() => {
    if (!popover) return;
    const onMove = (e: PointerEvent): void => {
      if (!popoverRef.current) return;
      const btn = popoverBtnRef.current;
      const panelEl = popoverPanelRef.current?.firstElementChild as
        | HTMLElement
        | null
        | undefined;
      const inRect = (el: HTMLElement | null | undefined): boolean => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return (
          e.clientX >= r.left &&
          e.clientX <= r.right &&
          e.clientY >= r.top &&
          e.clientY <= r.bottom
        );
      };
      if (inRect(btn) || inRect(panelEl)) cancelPopoverClose();
      else schedulePopoverClose();
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => document.removeEventListener("pointermove", onMove);
  }, [popover, cancelPopoverClose, schedulePopoverClose]);

  const openPopover = useCallback(
    (
      kind: Exclude<PopoverKind, null>,
      btn: HTMLElement | null,
      w: number,
      cursorX?: number,
    ) => {
      cancelPopoverClose();
      const fixed = !!artRef.current?.fullscreenWeb;
      setPopoverFixed(fixed);
      setPopoverAnchor(
        fixed ? fixedAnchorFor(btn, w, cursorX) : anchorFor(btn, w, cursorX),
      );
      // 可用高度 = 按钮顶到定位基准（rootRef，与 anchorFor 的 bottom 同源）顶缘，
      // 再减掉面板底与按钮顶之间的 8px 间距。只喂给 maxHeight 钳制；同时设
      // top+bottom 会拉伸绝对定位元素，短面板被撑满可用空间、下半空白（#2723）。
      const root = rootRef.current;
      const btnTop = btn?.getBoundingClientRect().top;
      const baseTop = root?.getBoundingClientRect().top;
      const available =
        btnTop !== undefined && baseTop !== undefined
          ? Math.max(120, Math.round(btnTop - baseTop) - 8)
          : 0;
      setPopoverMaxH(available);
      popoverBtnRef.current = btn;
      setPopover(kind);
    },
    [anchorFor, cancelPopoverClose, fixedAnchorFor],
  );

  // 打开预览时把路径注册到 media 协议白名单 + 加载播放列表
  useEffect(() => {
    void invoke("register_media_path", { path: filePath }).catch(() => {});
    void invoke<MediaEntry[]>("list_media_in_dir", { path: filePath })
      .then((items) => {
        // 文件名自然序：数字按数值比较（ep2 排在 ep10 前），顺序稳定可复现（D9）
        const byName = (a: MediaEntry, b: MediaEntry) =>
          a.name.localeCompare(b.name, undefined, { numeric: true });
        // 白名单分流：只收 video/audio（可播）与 subtitle（轨道）；图片等
        // 非播放条目被丢弃，避免同目录 png 混进播放列表（#2375）。
        const { media: scannedMedia, subs } = splitPlaylistEntries(items);
        const media = scannedMedia.sort(byName);
        subs.sort(byName);
        const stem = baseName(filePath).replace(/\.[^.]+$/, "");
        const sameName = subs.filter((s) => s.target === stem);
        const dir = mediaDirOf(filePath);
        // 持久化列表优先：用扫描结果按 path 过滤存活项并保留持久化顺序；
        // 该目录从未持久化过才回落全量扫描。hasOwnProperty 区分
        // 「未持久化」与「持久化为空数组」——后者列表就应为空。
        const saved = useStore.getState().mediaPlaylists;
        const scanned = new Map(media.map((i) => [i.path, i]));
        const persisted = Object.prototype.hasOwnProperty.call(saved, dir)
          ? (saved[dir] ?? [])
              .filter((entry) => scanned.has(entry.path))
              .map((entry) => ({ ...entry, ...scanned.get(entry.path)! }))
          : media;
        playlistRef.current = persisted;
        allSubsRef.current = subs;
        subtitleRef.current = sameName;
        setPlaylist(persisted);
        setSubtitleList(sameName);
        const firstSub = sameName[0];
        if (firstSub && artRef.current) {
          void artRef.current.subtitle
            .switch(mediaUrlForPath(firstSub.path), { name: firstSub.name })
            .then(() => setActiveSubtitle(firstSub.name))
            .catch(() => {});
        }
        const idx = persisted.findIndex((i) => i.path === filePath);
        // 当前文件可能已被「−」移出持久化列表：索引置 -1，当前条目按文件本身构造。
        currentIndexRef.current = idx >= 0 ? idx : -1;
        setCurrentIndex(currentIndexRef.current);
        currentEntryRef.current =
          idx >= 0
            ? (persisted[idx] ?? null)
            : {
                path: filePath,
                name: baseName(filePath),
                kind: fileKindRef.current,
                target: "",
              };
        const savedIndex = readSavedMediaIndex();
        if (
          savedIndex &&
          savedIndex.dir === dir &&
          savedIndex.path !== filePath
        ) {
          const savedIdx = persisted.findIndex(
            (i) => i.path === savedIndex.path,
          );
          if (savedIdx >= 0) {
            pendingIndexRef.current = savedIdx;
            // 播放列表是异步加载的：art 创建 effect 早已跑过，不会再消费 pending。
            // 列表就绪时直接切到上次播放项（art 未就绪则留给 ready 分支）。
            window.setTimeout(() => {
              if (pendingIndexRef.current !== savedIdx) return;
              if (!artRef.current) return;
              pendingIndexRef.current = -1;
              void playIndexRef.current(savedIdx, { autoplay: false });
            }, 0);
          }
        }
      })
      .catch(() => {
        // 非 Tauri 环境或无目录访问权限：降级为仅当前文件
      });
  }, [filePath]);

  // Artplayer 不容忍并发 switchUrl：两处切换共用此链，targetUrlRef 供 prop effect 短路。
  const switchChainRef = useRef<Promise<void>>(Promise.resolve());
  const targetUrlRef = useRef(url);
  const switchTo = useCallback((nextUrl: string): Promise<void> => {
    targetUrlRef.current = nextUrl;
    const art = artRef.current;
    if (!art) return switchChainRef.current;
    const run = switchChainRef.current.then(() => art.switchUrl(nextUrl));
    switchChainRef.current = run.catch(() => {});
    return run;
  }, []);

  const playIndexRef = useRef<
    (i: number, opts?: { autoplay?: boolean }) => void
  >(() => {});
  const playIndex = useCallback(
    async (i: number, opts?: { autoplay?: boolean }) => {
      const art = artRef.current;
      const list = playlistRef.current;
      if (!art || list.length === 0) return;
      const idx = ((i % list.length) + list.length) % list.length;
      // 随机模式：切集即落本轮已播（手动双击列表项同样计入，否则会被再选到）。
      if (loopRef.current === "shuffle") {
        shufflePlayedRef.current = new Set(shufflePlayedRef.current).add(idx);
      }
      currentIndexRef.current = idx;
      setCurrentIndex(idx);
      // 切集即选中：手动双击/N/P/连播后选中行跟随当前项，避免选中态残留旧行。
      selectRow(idx);
      currentEntryRef.current = list[idx] ?? null;
      saveMediaIndex(list[idx].path);
      applyRate(1);
      try {
        const nextUrl = mediaUrlForPath(list[idx].path);
        const thumbVideo = thumbVideoRef.current;
        if (thumbVideo) {
          thumbVideo.src = nextUrl;
          thumbVideo.load();
        }
        await switchTo(nextUrl);
        // 换源后浏览器可能复位 muted/volume：按唯一真源重新应用静音（#1928）。
        applyMuteState(art);
        if (opts?.autoplay !== false) void art.play()?.catch?.(() => {});
        // 页签路径保持不变（仍归属原文件），仅显示名跟随当前媒体
        const store = useStore.getState();
        const owner = Object.values(store.tabs).find(
          (t) => t.path === filePathRef.current,
        );
        if (owner) {
          store.renameTab(owner.id, list[idx].name || baseName(list[idx].path));
        }
        // 切集后字幕收敛到新视频的同名集，并自动加载（若有）
        const stem = list[idx].name.replace(/\.[^.]+$/, "");
        const cur = allSubsRef.current.filter((s) => s.target === stem);
        subtitleRef.current = cur;
        setSubtitleList(cur);
        const sub = cur[0];
        if (sub) {
          void art.subtitle.switch(mediaUrlForPath(sub.path), {
            name: sub.name,
          });
          setActiveSubtitle(sub.name);
        } else {
          setActiveSubtitle("");
          clearSubtitleTrack();
        }
      } catch {
        // 文件损坏/不可解码：跳到下一个可播文件
        if (list.length > 1) playIndexRef.current(idx + 1);
      }
    },
    [applyMuteState, applyRate, selectRow, switchTo],
  );
  useEffect(() => {
    playIndexRef.current = playIndex;
  }, [playIndex]);

  const showShotNotice = useCallback((text: string) => {
    const root = rootRef.current;
    const btn = containerRef.current?.querySelector<HTMLElement>(
      '.art-control[data-name="screenshot"]',
    );
    if (!root || !btn) return;
    const rr = root.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    setShotNotice({
      text,
      left: br.left - rr.left + br.width / 2,
      bottom: rr.bottom - br.top + 8,
    });
  }, []);

  useEffect(() => {
    if (!shotNotice) return;
    const timer = window.setTimeout(() => setShotNotice(null), 2000);
    return () => window.clearTimeout(timer);
  }, [shotNotice]);

  const captureFrame = useCallback(async () => {
    const art = artRef.current;
    if (!art) return;
    const video = art.video;
    if (!video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const stem = (filePathRef.current.split("/").pop() || "frame").replace(
      /\.[^.]+$/,
      "",
    );
    const total = Math.max(0, Math.floor(video.currentTime || 0));
    const mm = String(Math.floor(total / 60)).padStart(2, "0");
    const ss = String(total % 60).padStart(2, "0");
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png"),
    );
    try {
      if (
        blob &&
        typeof ClipboardItem !== "undefined" &&
        navigator.clipboard?.write
      ) {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": blob }),
        ]);
        showShotNotice("截图已复制到剪贴板");
        return;
      }
      throw new Error("clipboard image write unsupported");
    } catch (err) {
      console.warn("capture frame clipboard failed", err);
      const url = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = `${stem}-${mm}m${ss}s.png`;
      a.click();
      showShotNotice("剪贴板不可用，已下载截图");
    }
  }, [showShotNotice]);

  /**
   * 随机态「取下一项」唯一入口：先探测未播池（排除当前项）是否为空，
   * 为空则清零本轮已播集合（重开 = 新一轮从空集重跟踪），再取下一项并落回已播。
   * 上/下一集按钮、N/P 热键、video:ended 三处必须经此，不得各自实现轮次重置。
   */
  const pickShuffleNext = useCallback((): number => {
    const list = playlistRef.current;
    const played = shufflePlayedRef.current;
    if (shuffleRoundNeedsReset(list.length, currentIndexRef.current, played)) {
      shufflePlayedRef.current = new Set();
    }
    const base = shufflePlayedRef.current;
    const next = decideNextIndex({
      listLength: list.length,
      currentIndex: currentIndexRef.current,
      played: base,
    });
    shufflePlayedRef.current = new Set(base).add(next);
    return next;
  }, []);
  const pickShuffleNextRef = useRef(pickShuffleNext);
  useEffect(() => {
    pickShuffleNextRef.current = pickShuffleNext;
  }, [pickShuffleNext]);

  /** 「取下一项」：三处调用点（上/下一集按钮、N/P 热键、播完连播）共用同一决策。 */
  const nextIndexByMode = useCallback((delta: 1 | -1): number => {
    const list = playlistRef.current;
    if (list.length === 0) return -1;
    const mode = loopRef.current;
    if (mode === "shuffle") {
      return pickShuffleNext();
    }
    const cur = currentIndexRef.current;
    const base = cur < 0 ? (delta === 1 ? 0 : list.length - 1) : cur + delta;
    return ((base % list.length) + list.length) % list.length;
  }, []);
  const nextIndexByModeRef = useRef(nextIndexByMode);
  useEffect(() => {
    nextIndexByModeRef.current = nextIndexByMode;
  }, [nextIndexByMode]);

  /** 把循环态写到按钮 dataset：e2e 与无障碍语义共用同一来源。 */
  const applyLoopControl = useCallback((mode: LoopMode) => {
    const btn = artRef.current?.query<HTMLElement>(
      ".art-control[data-name='loop']",
    );
    if (!btn) return;
    btn.innerHTML = loopControlSvg(mode);
    btn.dataset.loopMode = mode;
  }, []);

  const cycleLoop = useCallback(() => {
    const next =
      LOOP_ORDER[(LOOP_ORDER.indexOf(loopRef.current) + 1) % LOOP_ORDER.length];
    loopRef.current = next;
    setLoopMode(next);
    const art = artRef.current;
    if (!art) return;
    art.option.loop = next === "single";
    applyLoopControl(next);
    if (next === "shuffle") {
      // 种子 = 正在播放的项：优先列表内索引；当前项已被「−」移除（索引 -1）时
      // 用 currentEntryRef 反查，否则起始项不计入本轮、一轮内会重复它。
      const list = playlistRef.current;
      let cur = currentIndexRef.current;
      if (cur < 0 || cur >= list.length) {
        const entry = currentEntryRef.current;
        cur = entry ? list.findIndex((i) => i.path === entry.path) : -1;
      }
      shufflePlayedRef.current = new Set(cur >= 0 ? [cur] : []);
    } else {
      shufflePlayedRef.current = new Set();
    }
    art.notice.show = `循环: ${LOOP_LABEL[next]}`;
  }, [applyLoopControl]);

  /** 列表变更统一入口：更新本地列表 + 写回派生 state（由 App effect 落盘）。 */
  const commitPlaylist = useCallback(
    (next: MediaEntry[]) => {
      const dir = mediaDirOf(filePathRef.current);
      // 选中态随列表增删收敛：按 path 重映射，被移除行的选中态清除。
      const selPath =
        selectedIndexRef.current >= 0
          ? playlistRef.current[selectedIndexRef.current]?.path
          : undefined;
      const nextSel = selPath ? next.findIndex((e) => e.path === selPath) : -1;
      selectRow(nextSel);
      if (loopRef.current === "shuffle") {
        // 增删会让索引移位：按 path 重基本轮已播集合，避免随机轮次计数错乱。
        const playedPaths = new Set(
          [...shufflePlayedRef.current]
            .map((i) => playlistRef.current[i]?.path)
            .filter((p): p is string => !!p),
        );
        const playingPath = currentEntryRef.current?.path;
        if (playingPath) playedPaths.add(playingPath);
        shufflePlayedRef.current = new Set(
          next
            .map((entry, i) => (playedPaths.has(entry.path) ? i : -1))
            .filter((i) => i >= 0),
        );
      }
      playlistRef.current = next;
      setPlaylist(next);
      useStore.getState().setMediaPlaylist(dir, next);
    },
    [selectRow],
  );

  /** 「+ 添加文件」：弹系统对话框，选中路径追加到当前列表（已在列表的跳过）。 */
  const addPickedMediaToPlaylist = useCallback(async () => {
    const paths = await pickMediaPaths();
    if (!paths || paths.length === 0) return;
    const list = playlistRef.current;
    const existing = new Set(list.map((item) => item.path));
    const additions = paths
      .filter((path) => !existing.has(path))
      .map((path) => ({
        path,
        name: baseName(path),
        kind: mediaKindOf(path) === "audio" ? "audio" : "video",
        target: "",
      }));
    if (additions.length === 0) return;
    // media:// 只服务登记过的路径，未登记即 404（播不动）。追加前逐个注册。
    await Promise.all(
      additions.map((entry) =>
        invoke("register_media_path", { path: entry.path }).catch(() => {}),
      ),
    );
    commitPlaylist([...list, ...additions]);
  }, [commitPlaylist]);

  /** 「− 移除选中项」：优先选中行；无选中时回退当前播放项（保留旧能力）。 */
  const removeSelectedFromPlaylist = useCallback(() => {
    const list = playlistRef.current;
    let idx = selectedIndexRef.current;
    if (idx < 0 || idx >= list.length) idx = currentIndexRef.current;
    if (idx < 0 || idx >= list.length) return;
    commitPlaylist(list.filter((_, i) => i !== idx));
    // 移除的若是以 currentIndex 选中的当前项：索引归 -1，避免 UI 误把下一行
    // 高亮成「当前」；currentEntryRef 仍指向被移除项，「+ 添加文件」可重新加回。
    // 移除非当前项时 currentIndex 不变，播放不中断。
    if (idx === currentIndexRef.current) {
      currentIndexRef.current = -1;
      setCurrentIndex(-1);
    }
    selectRow(-1);
  }, [commitPlaylist, selectRow]);

  const toggleSubtitlePos = useCallback(() => {
    const next = subtitlePosRef.current === "bottom" ? "top" : "bottom";
    subtitlePosRef.current = next;
    setSubtitlePos(next);
    const art = artRef.current;
    if (!art) return;
    art.subtitle.style({
      bottom: next === "top" ? "calc(100% - 90px)" : "15px",
    });
  }, []);

  const selectSubtitle = useCallback(async (subPath: string) => {
    const art = artRef.current;
    if (!art) return;
    if (!subPath) {
      setActiveSubtitle("");
      clearSubtitleTrack();
      return;
    }
    try {
      await art.subtitle.switch(mediaUrlForPath(subPath), {
        name: baseName(subPath),
      });
      setActiveSubtitle(baseName(subPath));
    } catch {
      // 字幕加载失败：忽略，不影响播放
    }
  }, []);

  const openNote = useCallback(() => {
    const art = artRef.current;
    if (!art) return;
    art.pause();
    setNoteTime(art.currentTime);
    setNoteText("");
    setShowNote(true);
    setPopover(null);
    // 默认弹出在进度条上方（容器底部向上偏移 ~110px），水平居中
    const container = containerRef.current;
    if (container) {
      const w = 360;
      const h = 180;
      const cx = container.clientWidth;
      const cy = container.clientHeight;
      setNoteRect({
        x: Math.max(8, Math.floor(cx / 2 - w / 2)),
        y: Math.max(8, cy - h - 110),
        w,
        h,
      });
    }
  }, []);

  const saveNote = useCallback(async () => {
    const text = noteText.trim();
    const art = artRef.current;
    if (!text || !art) return;
    const stamp = `[${baseName(filePath)} @${formatTime(noteTime)}] ${text}`;
    try {
      await invoke("append_inbox", {
        entry: {
          id: `note-${Date.now()}`,
          content: stamp,
          prefix: ".",
          capturedAt: new Date().toISOString(),
        },
      });
    } catch {
      // inbox 写入失败：尝试插入当前编辑器
      const view = getActiveEditorView();
      if (view) {
        const pos = view.state.selection.main.head;
        view.dispatch({
          changes: { from: pos, insert: stamp + "\n" },
        });
      }
    }
    setNoteText("");
    setShowNote(false);
    art.play();
  }, [noteText, noteTime, filePath]);

  // 笔记窗口拖拽 / resize 全局事件
  useEffect(() => {
    if (!showNote) return;
    const onMove = (e: PointerEvent) => {
      const drag = noteDragRef.current;
      if (!drag.mode) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (drag.mode === "move") {
        setNoteRect((r) => ({
          ...r,
          x: drag.startRect.x + dx,
          y: drag.startRect.y + dy,
        }));
      } else {
        const dir = drag.resizeDir ?? "se";
        const minW = 260;
        const minH = 160;
        setNoteRect(() => {
          let { x, y, w, h } = drag.startRect;
          if (dir.includes("e")) w = Math.max(minW, drag.startRect.w + dx);
          if (dir.includes("s")) h = Math.max(minH, drag.startRect.h + dy);
          if (dir.includes("w")) {
            w = Math.max(minW, drag.startRect.w - dx);
            x = drag.startRect.x + (drag.startRect.w - w);
          }
          if (dir.includes("n")) {
            h = Math.max(minH, drag.startRect.h - dy);
            y = drag.startRect.y + (drag.startRect.h - h);
          }
          return { x, y, w, h };
        });
      }
    };
    const onUp = () => {
      noteDragRef.current.mode = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [showNote]);

  // 全屏时隐藏系统标题栏（关闭/最小化/最大化按钮）
  const syncWindowFullscreen = useCallback((on: boolean) => {
    if (!windowFullscreenGuardRef.current) {
      windowFullscreenGuardRef.current = createWindowFullscreenGuard(
        (target) => {
          const win = getCurrentWindow();
          // setDecorations(false) 直接移除标题栏与窗口按钮（macOS 可靠路径），
          // setFullscreen 进入原生全屏兜底；进入时先去装饰再全屏，退出时先退全屏再还原
          return target
            ? win.setDecorations(false).then(() => win.setFullscreen(true))
            : win.setFullscreen(false).then(() => win.setDecorations(true));
        },
      );
    }
    windowFullscreenGuardRef.current.run(on);
  }, []);

  // 宽度档：满页面宽度只铺满 webview；全屏再叠加 OS 窗口全屏。
  const applyWidthMode = useCallback(
    (mode: WidthMode) => {
      const player = artRef.current;
      setWidthModeState(mode);
      if (!player) return;
      if (mode === "page") {
        skipWindowSyncRef.current = true;
        if (player.fullscreenWeb) syncWindowFullscreen(false);
        else player.fullscreenWeb = true;
      } else if (mode === "fullscreen") {
        skipWindowSyncRef.current = false;
        if (player.fullscreenWeb) syncWindowFullscreen(true);
        else player.fullscreenWeb = true;
      } else {
        skipWindowSyncRef.current = false;
        if (player.fullscreenWeb) player.fullscreenWeb = false;
        else syncWindowFullscreen(false);
      }
    },
    [syncWindowFullscreen],
  );

  // 创建播放器（常驻：只创建一次，url/fileKind 变化由下方独立 effect 处理）。
  /* eslint-disable react-hooks/exhaustive-deps -- 回调均 useCallback([]) 稳定、闭包只读 refs，加依赖会导致 tab 切换重建实例 */
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    Artplayer.DBCLICK_FULLSCREEN = false;

    const initialUrl = urlRef.current;
    // media:// 未登记即 404：先构造不带 url 的实例，登记完成后再写 src（#2322）。
    const art = new Artplayer({
      container,
      url: "",
      // 规格 openspec/specs/file-management/spec.md:112：打开视频必须暂停态，不得自动播放。
      autoplay: false,
      autoSize: true,
      fullscreen: false,
      fullscreenWeb: true,
      pip: false,
      autoPlayback: false,
      // 每格播放器独立：Artplayer 默认 mutex 会在新视频起播时暂停其他实例。
      mutex: false,
      // 热键读面：Artplayer 内置热键（Space/方向键/M/F）关闭，全部 12 条媒体键
      // 由下方按 `keybindings` 面解析出的 code 逐条注册。
      hotkey: false,
      lang: "zh-cn",
      theme: "#6366f1",
      // 首帧：#1518/#1550 在 MD 视频块上真机验证可行的做法——preload=auto 先
      // 缓冲数据，配合暂停态 seek 0.1 即可绘制首帧（playsInline 已在同袋）。
      moreVideoAttr: { playsInline: true, preload: "auto" },
      // 右键画面不再弹菜单（#1862）：统一为空，右键改为切换播放/暂停。
      contextmenu: [],
      controls: [
        {
          name: "prev",
          position: "left",
          index: 5,
          html: controlSvg("prev"),
          tooltip: "上一集",
          mounted: function (this: Artplayer, $control: HTMLElement) {
            $control.dataset.name = "prev";
            this.proxy($control, "click", () => {
              void playIndex(nextIndexByModeRef.current(-1));
            });
          },
        },
        {
          name: "next",
          position: "left",
          index: 15,
          html: controlSvg("next"),
          tooltip: "下一集",
          mounted: function (this: Artplayer, $control: HTMLElement) {
            $control.dataset.name = "next";
            this.proxy($control, "click", () => {
              void playIndex(nextIndexByModeRef.current(1));
            });
          },
        },
        {
          name: "screenshot",
          position: "right",
          index: 58,
          html: controlSvg("camera"),
          tooltip: "截取当前画面",
          mounted: function ($control) {
            $control.dataset.name = "screenshot";
            this.proxy($control, "click", () => {
              void captureFrame();
            });
          },
        },
        {
          name: "pip",
          position: "right",
          index: 64,
          html: controlSvg("pip"),
          tooltip: "画中画",
          mounted: function ($control) {
            $control.dataset.name = "pip";
            this.proxy($control, "click", () => {
              togglePictureInPicture(art.video);
            });
          },
        },
        {
          name: "visual",
          position: "right",
          index: 44,
          html: controlSvg("visual"),
          mounted: function ($control) {
            visualBtnRef.current = $control;
            $control.dataset.name = "visual";
            this.proxy($control, "mouseenter", (e: Event) =>
              openPopover("visual", $control, 210, (e as MouseEvent).clientX),
            );
            this.proxy($control, "mouseleave", schedulePopoverClose);
            this.proxy($control, "click", () => {
              openPopover("visual", $control, 210);
            });
          },
        },
        // #2455：宽度档（满页面宽度）内嵌态隐藏，改由独立视频页签保留。
        ...(!embeddedRef.current
          ? [
              {
                name: "width",
                position: "right",
                index: 46,
                html: controlSvg("width"),
                tooltip: "宽度档",
                mounted: function (this: Artplayer, $control: HTMLElement) {
                  $control.dataset.name = "width";
                  this.proxy($control, "mouseenter", (e: Event) =>
                    openPopover(
                      "width",
                      $control,
                      150,
                      (e as MouseEvent).clientX,
                    ),
                  );
                  this.proxy($control, "mouseleave", schedulePopoverClose);
                  this.proxy($control, "click", () => {
                    openPopover("width", $control, 150);
                  });
                },
              },
            ]
          : []),
        {
          name: "playlist",
          position: "right",
          index: 42,
          html: controlSvg("playlist"),
          mounted: function ($control) {
            playlistBtnRef.current = $control;
            $control.dataset.name = "playlist";
            this.proxy($control, "mouseenter", (e: Event) =>
              openPopover("playlist", $control, 260, (e as MouseEvent).clientX),
            );
            this.proxy($control, "mouseleave", schedulePopoverClose);
            this.proxy($control, "click", () => {
              openPopover("playlist", $control, 260);
            });
          },
        },
        {
          name: "loop",
          position: "right",
          index: 52,
          html: loopControlSvg("none"),
          tooltip: "循环模式",
          mounted: function ($control) {
            $control.dataset.name = "loop";
            $control.dataset.loopMode = "none";
            this.proxy($control, "click", () => cycleLoop());
          },
        },
        {
          name: "rate",
          position: "right",
          index: 50,
          html: rateControlHtml(),
          mounted: function ($control) {
            rateBtnRef.current = $control;
            $control.dataset.name = "rate";
            this.proxy($control, "mouseenter", (e: Event) =>
              openPopover("rate", $control, 88, (e as MouseEvent).clientX),
            );
            this.proxy($control, "mouseleave", schedulePopoverClose);
            this.proxy($control, "click", () => {
              openPopover("rate", $control, 88);
            });
          },
        },
        {
          name: "rotate",
          position: "right",
          index: 53,
          html: controlSvg("rotate"),
          tooltip: "旋转画面",
          mounted: function ($control) {
            $control.dataset.name = "rotate";
            this.proxy($control, "click", () => {
              applyFrame({
                rotation: (frameRef.current.rotation - 90 + 360) % 360,
              });
            });
          },
        },
        {
          name: "subtitle",
          position: "right",
          index: 54,
          html: controlSvg("subtitle"),
          mounted: function ($control) {
            subtitleBtnRef.current = $control;
            $control.dataset.name = "subtitle";
            this.proxy($control, "mouseenter", (e: Event) =>
              openPopover("subtitle", $control, 230, (e as MouseEvent).clientX),
            );
            this.proxy($control, "mouseleave", schedulePopoverClose);
            this.proxy($control, "click", () => {
              openPopover("subtitle", $control, 230);
            });
          },
        },
        {
          name: "note",
          position: "right",
          index: 56,
          html: controlSvg("timestampNote"),
          tooltip: "时间戳笔记",
          mounted: function ($control) {
            $control.dataset.name = "note";
            this.proxy($control, "click", () => openNote());
          },
        },
        {
          name: "fullscreen",
          position: "right",
          index: 78,
          html: controlSvg("fullscreen"),
          tooltip: "全屏",
          mounted: function (this: Artplayer, $control: HTMLElement) {
            $control.dataset.name = "fullscreen";
            this.proxy($control, "click", () => {
              const player = artRef.current;
              if (!player) return;
              player.fullscreenWeb = !player.fullscreenWeb;
            });
          },
        },
        {
          name: "hints",
          position: "right",
          index: 80,
          html: controlSvg("keyboardHints"),
          mounted: function ($control) {
            hintsBtnRef.current = $control;
            $control.dataset.name = "hints";
            this.proxy($control, "mouseenter", (e: Event) =>
              openPopover("hints", $control, 168, (e as MouseEvent).clientX),
            );
            this.proxy($control, "mouseleave", schedulePopoverClose);
            this.proxy($control, "click", () => {
              openPopover("hints", $control, 168);
            });
          },
        },
      ],
    });
    artRef.current = art;
    setBrightnessHudHost(art.template.$player);
    // #2453：嵌入态控制条默认隐藏（编辑态与预览态同）。ArtPlayer 初始 HTML 带
    // art-control-show，canplay 还会再置一次；故 ready 时统一收起，显隐交给
    // 下方 hover effect（pointer 进入显示 / 移出延时隐藏）与既有单击切换。
    if (embeddedRef.current) {
      art.template.$player.classList.add("vp-embedded");
    }
    art.muted = isMediaMuted(filePath);
    if (pendingIndexRef.current >= 0) {
      const pending = pendingIndexRef.current;
      pendingIndexRef.current = -1;
      art.once("ready", () => {
        void playIndexRef.current(pending);
      });
    }

    // 原生全屏图标线宽/尺寸与画中画不一致（#7），用自绘 fullscreen 控件替代。
    container
      .querySelector<HTMLElement>(".art-control-fullscreenWeb")
      ?.remove();

    const progressEl = container.querySelector<HTMLElement>(".art-progress");
    const thumbVideo = document.createElement("video");
    thumbVideo.muted = true;
    thumbVideo.preload = "auto";
    thumbVideo.dataset.testid = "video-thumb-source";
    thumbVideo.style.display = "none";
    document.body.appendChild(thumbVideo);
    thumbVideoRef.current = thumbVideo;
    // 登记完成后再把 media:// 交给 <video>.src（含进度条缩略图），
    // 避免 WKWebView 抢跑在登记之前 → 404 黑框（#2322）。
    void invoke("register_media_path", { path: filePath })
      .catch(() => {})
      .finally(() => {
        if (artRef.current !== art) return;
        art.url = initialUrl;
        thumbVideo.src = initialUrl;
      });
    let lastThumbAt = 0;
    const onSeeked = () => {
      const canvas = thumbCanvasRef.current;
      if (!canvas || !thumbVideo.videoWidth) return;
      const ctx2d = canvas.getContext("2d");
      if (!ctx2d) return;
      ctx2d.drawImage(thumbVideo, 0, 0, canvas.width, canvas.height);
      // 先绘后置真：就绪翻转与画布内容同帧，构造上不存在「可见且空白」窗口（#1953 复测③）。
      setThumbReady(true);
    };
    const onProgressMove = (e: MouseEvent) => {
      if (!progressEl) return;
      // #1953：量可见轨道而非 .art-progress 外壳。外壳含 10px 上内边距 + 6px 控件行 +
      // 5px 下内边距，3px 轨道居中其中——外壳顶比轨道顶高约 11.5px，旧实现按外壳顶
      // 定位使缩略图底边悬在可见线上方 ~19.5px（#1962 删时间行前被时间行占位遮掩）。
      // 水平方向外壳无内边距，left/width 与轨道一致，故 ratio 与 left 沿用同一 rect。
      // +9 = 6.5px 清指示圆点（16px 圆点上探轨道顶 6.5px）+ 2.5px 余量。
      const trackEl =
        progressEl.querySelector<HTMLElement>(".art-control-progress-inner") ??
        progressEl;
      const rect = trackEl.getBoundingClientRect();
      const cr = (rootRef.current ?? container).getBoundingClientRect();
      const ratio = Math.min(
        1,
        Math.max(0, (e.clientX - rect.left) / rect.width),
      );
      const t = ratio * (art.duration || 0);
      setThumb({
        left: rect.left - cr.left + ratio * rect.width,
        bottom: cr.bottom - rect.top + 9,
        t,
      });
      if (Date.now() - lastThumbAt < 120) return;
      lastThumbAt = Date.now();
      try {
        thumbVideo.currentTime = t;
      } catch {
        // 元数据未就绪：只显示时间
      }
    };
    const onProgressLeave = () => {
      setThumb(null);
      setThumbReady(false);
    };
    progressEl?.addEventListener("mousemove", onProgressMove);
    progressEl?.addEventListener("mouseleave", onProgressLeave);
    thumbVideo.addEventListener("seeked", onSeeked);

    // 双击 → 网页全屏：由上方 document 捕获阶段监听统一处理（#1862），
    // 不再绑定 art.on("dblclick")，避免与捕获拦截双触发。
    const toggleFullscreenWeb = () => {
      art.fullscreenWeb = !art.fullscreenWeb;
    };

    art.on("fullscreenWeb", (state: boolean) => {
      // 视频全屏覆盖整窗：其他窗格里可见的浏览器原生子 webview 仍参与主
      // webview 的命中挖除 → 全屏时的点击会落到它上面（点开网页链接、退出
      // 全屏按钮没反应）。全屏期间隐藏它们，退出恢复。
      if (state) suspendVisibleBrowserWebviews();
      else resumeVisibleBrowserWebviews();
      setPopover(null);
      setPopoverFixed(false);
      setWebFullscreen(state);
      // 满页面宽度档只铺满 webview，不联动 OS 窗口全屏。
      if (skipWindowSyncRef.current) {
        skipWindowSyncRef.current = false;
      } else {
        syncWindowFullscreen(state);
      }
      if (!state) {
        setWidthModeState("default");
        // 退出网页全屏：$player 已插回原容器，但宿主 rect 与 autoSize 可能
        // 仍停在全屏态（WKWebView 下 window resize 未必触发）。派发事件让
        // 宿主重读 slot / 内容区，并在 DOM 还原后各跑一次 refit（#2466）。
        window.dispatchEvent(new Event(MEDIA_FULLSCREEN_EXIT_EVENT));
        scheduleFitRef.current();
        window.setTimeout(scheduleFitRef.current, 50);
      }
    });
    // 浏览器原生全屏事件兜底（ArtPlayer 内部 webkit 全屏路径）
    const onNativeFullscreen = () => {
      syncWindowFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener("fullscreenchange", onNativeFullscreen);

    // 媒体热键读面：按 `keybindings` 面的媒体条目逐条注册（面未加载回落默认集）。
    // 动作按 command 查表；`media-prev-next` 的两个 code 依面串书写顺序取方向
    // （首项 = 下一集，次项 = 上一集）。
    const actionFor = (command: string): (() => void) | null => {
      switch (command) {
        case "media-toggle-play":
          return () => {
            if (art.video.paused) void art.play()?.catch?.(() => {});
            else art.pause();
          };
        case "media-seek-back":
          return () => {
            art.currentTime = clampSeek(art.currentTime - 5, art.duration);
          };
        case "media-seek-forward":
          return () => {
            art.currentTime = clampSeek(art.currentTime + 5, art.duration);
          };
        case "media-volume-up":
          return () => {
            art.volume = clampVolume(art.volume + 0.1);
          };
        case "media-volume-down":
          return () => {
            art.volume = clampVolume(art.volume - 0.1);
          };
        case "media-toggle-fullscreen":
          return toggleFullscreenWeb;
        case "media-toggle-mute":
          return () => {
            setMediaMuted(filePath, !art.muted);
          };
        case "media-prev-next":
          return null;
        case "media-cycle-loop":
          return () => cycleLoop();
        case "media-next-subtitle":
          return () => {
            const subs = subtitleRef.current;
            if (subs.length === 0) return;
            const idx = subs.findIndex(
              (s) => s.name === activeSubtitleRef.current,
            );
            void selectSubtitle(subs[(idx + 1) % subs.length].path);
          };
        case "media-toggle-subtitle-position":
          return () => toggleSubtitlePos();
        case "media-timestamp-note":
          return () => openNote();
        default:
          return null;
      }
    };

    for (const binding of mediaHotkeyBindings(
      getSurfaceItems<KeybindingSpec>("keybindings"),
    )) {
      const action = actionFor(binding.command);
      if (action !== null) {
        for (const code of binding.codes) art.hotkey.add(code, action);
        continue;
      }
      // media-prev-next：首 code 下一集，次 code 上一集。
      const [nextCode, prevCode] = binding.codes;
      if (nextCode !== undefined) {
        art.hotkey.add(nextCode, () => {
          void playIndex(nextIndexByModeRef.current(1));
        });
      }
      if (prevCode !== undefined) {
        art.hotkey.add(prevCode, () => {
          void playIndex(nextIndexByModeRef.current(-1));
        });
      }
    }

    // Esc 退出网页全屏：Artplayer 内置热键已关，Esc 不在 12 条面内，保持兼容。
    art.hotkey.add("Escape", () => {
      if (art.fullscreenWeb) toggleFullscreenWeb();
    });

    // 面外增强键（截图/画中画/画面/播放列表/旋转/倍速）保持硬编码。
    art.hotkey.add("KeyS", () => void captureFrame());
    art.hotkey.add("KeyI", () => {
      togglePictureInPicture(art.video);
    });
    art.hotkey.add("KeyV", () => {
      const btn = visualBtnRef.current;
      if (btn) openPopover("visual", btn, 210);
    });
    art.hotkey.add("KeyB", () => {
      const btn = playlistBtnRef.current;
      if (btn) openPopover("playlist", btn, 260);
    });
    art.hotkey.add("KeyR", () => {
      applyFrame({
        rotation: (frameRef.current.rotation - 90 + 360) % 360,
      });
    });
    art.hotkey.add("KeyG", () => {
      const btn = rateBtnRef.current;
      if (btn) openPopover("rate", btn, 88);
    });

    // 播完处理（batch15 1.1 起：默认档连播，取代旧「默认停在当前文件」决策）：
    // - 单集循环：ArtPlayer 内部 loop 已处理
    // - 列表循环：环绕切下一项
    // - 默认（不循环）：连播到下一个**视频**；下一项是音频或已在列表尾则停下
    //   —— 音频不静默起播（旧决策的守保留），视频连播（新决策）。
    art.on("video:ended", () => {
      if (loopRef.current === "single") return; // ArtPlayer 内部 loop 已处理
      const list = playlistRef.current;
      if (list.length === 0) {
        art.pause();
        return;
      }
      if (loopRef.current === "shuffle") {
        if (list.length <= 1) return;
        void playIndex(pickShuffleNextRef.current());
        return;
      }
      if (loopRef.current === "playlist") {
        void playIndex(currentIndexRef.current + 1);
        return;
      }
      const nextIdx = currentIndexRef.current + 1;
      if (
        currentIndexRef.current < 0 ||
        nextIdx >= list.length ||
        list[nextIdx].kind === "audio"
      ) {
        art.pause();
        return;
      }
      void playIndex(nextIdx);
    });

    // 起播态：视频与音频统一按 C-6 暂停态打开（重启/重载不自动发声，#1928）。
    Artplayer.AUTO_PLAYBACK_TIMEOUT = 8000;
    const seekFirstFrame = () => {
      const v = art.video;
      if (v.paused && v.currentTime <= 0) {
        // 暂停态 seek 到极小正值强制绘制首帧且保持暂停。取 0.1 而非 0.01：
        // 0.01 过于贴近首关键帧，WKWebView 可能不产出可绘制帧；0.1 与 MD 视频块
        // 取帧（#1518/#1550，真机验证可行）一致。
        try {
          v.currentTime = Math.min(0.1, v.duration || 0.1);
        } catch {
          /* 元数据未就绪：loadedmetadata 会再次触发 */
        }
      }
    };
    art.on("ready", () => {
      if (embeddedRef.current) {
        // canplay 已把 controls.show 置真（ArtPlayer 内置），嵌入态必须收回默认隐藏。
        art.controls.show = false;
      }
      try {
        const settings = JSON.parse(
          localStorage.getItem("artplayer_settings") ?? "{}",
        ) as { times?: Record<string, number> };
        const saved = settings.times?.[initialUrl] ?? 0;
        const resume = initialTimeRef.current;
        if (resume > 0) {
          // 悬浮小窗续播（#1837）：优先于记忆位置，仅 seek 不播放（C-6）。
          art.currentTime = resume;
        } else if (saved >= RESUME_MIN_SECONDS) {
          // 记忆位置：仅 seek，不播放（C-6）。
          art.currentTime = saved;
        } else if (fileKind !== "audio") {
          // 首帧呈现（C-6）：seek 到极小正值强制首帧解码绘制，保持暂停态。
          seekFirstFrame();
        }
      } catch {
        // 忽略
      }
      if (fileKind !== "audio") {
        art.video.addEventListener("loadeddata", seekFirstFrame);
        art.video.addEventListener("loadedmetadata", seekFirstFrame);
      }
      const firstSub = subtitleRef.current[0];
      if (firstSub && !activeSubtitleRef.current) {
        void art.subtitle.switch(mediaUrlForPath(firstSub.path), {
          name: firstSub.name,
        });
        setActiveSubtitle(firstSub.name);
      }
      // 换源/重载后静音可能丢失：按唯一真源 isMediaMuted(filePath) 重新应用（#1928）。
      applyMuteState(art);
      if (art.playing) {
        // 打开路径不触发播放：确保暂停（C-6），且避免无谓的 pause 提示。
        art.pause();
      }
    });

    // 播放起始瞬间浏览器可能复位 muted（尤其换源后）：按唯一真源补一次（#1928）。
    art.on("video:play", () => {
      if (isMediaMuted(filePath) && !art.muted) applyMuteState(art);
    });

    // 控制区喇叭（Artplayer 内置音量控件）点击只改 art.muted/video.muted，
    // 不回写真源 → 页签喇叭不同步、闸门不触发（#1952）。回写有效静音态：
    // art.muted（图标点击）或 volume 归零（滑块拖到底）。环路安全：回写 →
    // 订阅 → applyMuteState → 再触发事件 → setMediaMuted 同值早退（mediaMute.ts）。
    const syncMuted = (m: boolean) => setMediaMuted(filePath, m);
    const syncMuteFromVolume = () => {
      const video = art.video;
      if (!art.muted && video.volume === 0) setMediaMuted(filePath, true);
    };
    art.on("muted", syncMuted);
    art.on("video:volumechange", syncMuteFromVolume);

    // media:// 首请求可能仍抢跑在登记之前（协议侧 404）：重登记后重载，最多
    // MEDIA_MAX_RETRIES 次（#2374，原 1 次不够）；第二次前稍作退避，避开
    // ArtPlayer 内建重连（RECONNECT_SLEEP_TIME=1000ms）。非 media:// 不重试，
    // 避免掩盖真错误。重试仍失败则按原因分流文案（见 videoErrorReason.ts）。
    // media:// 的 404 表现为 code=4（SRC_NOT_SUPPORTED），与「编码不支持」同码，
    // 但文件取不到才是主因 → 仍重试；只有真正的解码失败（code=3）不重试。
    let mediaRetryCount = 0;
    let mediaRetryTimer: number | null = null;
    const clearMediaRetryTimer = () => {
      if (mediaRetryTimer != null) {
        window.clearTimeout(mediaRetryTimer);
        mediaRetryTimer = null;
      }
    };
    art.on("video:error", () => {
      const video = art.video;
      const current = video?.currentSrc || art.url || "";
      const errorCode = video?.error?.code ?? null;
      const networkState = video?.networkState ?? null;
      if (
        mediaRetryCount < MEDIA_MAX_RETRIES &&
        isMediaUrl(current) &&
        errorCode !== 3
      ) {
        const attempt = mediaRetryCount + 1;
        mediaRetryCount = attempt;
        clearMediaRetryTimer();
        const delay = mediaRetryDelayMs(attempt);
        const reload = () => {
          mediaRetryTimer = null;
          void invoke("register_media_path", { path: filePath })
            .catch(() => {})
            .finally(() => {
              void art.switchUrl(art.url).catch(() => {});
            });
        };
        if (delay > 0) mediaRetryTimer = window.setTimeout(reload, delay);
        else reload();
        return;
      }
      setError(
        classifyVideoError({
          url: current,
          retryCount: mediaRetryCount,
          errorCode,
          networkState,
        }).message,
      );
    });

    // 播放位置回报（#1837）：宿主记录当前源位置，供悬浮小窗在当前位置续播。
    art.on("video:timeupdate", () => {
      const fn = onTimeUpdateRef.current;
      if (fn) fn(art.currentTime || 0);
    });
    art.on("video:seeked", () => {
      const fn = onTimeUpdateRef.current;
      if (fn) fn(art.currentTime || 0);
    });

    // 双指上下滑动：左半调亮度、右半调音量（移动端/触控板手势）。
    // round-10：只在全屏生效；非全屏交还页面滚动，避免滚画面时误改亮度与音量。
    let gestureStartY = 0;
    let gestureSide: "left" | "right" | null = null;
    let gestureStartValue = 0;
    const onTouchStart = (e: TouchEvent): void => {
      if (!webFullscreenRef.current && !document.fullscreenElement) return;
      if (e.touches.length !== 2) return;
      const rect = art.template.$player.getBoundingClientRect();
      const x = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      gestureSide = x < rect.left + rect.width / 2 ? "left" : "right";
      gestureStartY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      gestureStartValue =
        gestureSide === "left" ? frameRef.current.brightness : art.volume;
    };
    const onTouchMove = (e: TouchEvent): void => {
      if (e.touches.length !== 2 || !gestureSide) return;
      e.preventDefault();
      const y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const delta = (gestureStartY - y) / 200;
      if (gestureSide === "left") {
        const next = Math.max(0.3, Math.min(2, gestureStartValue + delta));
        if (next !== frameRef.current.brightness) {
          gestureBrightnessRef.current = true;
        }
        applyFrameRef.current({ brightness: next });
      } else {
        art.volume = Math.max(0, Math.min(1, gestureStartValue + delta));
      }
    };
    const onTouchEnd = (): void => {
      gestureSide = null;
    };
    const touchEl = art.template.$player;
    touchEl.addEventListener("touchstart", onTouchStart, { passive: true });
    touchEl.addEventListener("touchmove", onTouchMove, { passive: false });
    touchEl.addEventListener("touchend", onTouchEnd);
    touchEl.addEventListener("touchcancel", onTouchEnd);

    // ArtPlayer 的 autoSize 只跟随 window resize；分栏拖拽与格全屏改的是容器尺寸，
    // 不触发 window resize，画面会停在旧比例。容器自身的尺寸变化必须回到同一条重排入口。
    // 判档取 $player（按钮所在）而非 container：上下分栏只压高度、内容区宽度不变，
    // autoSize 把 $player 按视频比例压窄（#1942），量 container 会漏掉这一态。
    const applyCompact = (): void => {
      const player = art.template.$player;
      const w = player.getBoundingClientRect().width;
      player.classList.toggle("vp-compact", w < 720);
      player.classList.toggle("vp-ultra", w < 560);
    };
    // 旋转态外框按旋转后比例适配（#1844）：$player 用百分比按 letterbox 同法重算，
    // 并把 <video> 预置为外框的纵横互换尺寸——contain 后整盒恰好自然比例，
    // 旋转 90°/270° 即铺满外框。180° 画面倒置但比例不变（#2454）：$player 保持
    // 自然比例、video 不互换，仅走同一条外框适配避免 autoSize 的黑边/错位；
    // 0° 清掉预置并回 autoSize 原路。
    const applyRotatedFit = (): void => {
      const player = art.template.$player;
      const video = art.video;
      if (!video.videoWidth || !video.videoHeight) return;
      const swap = frameRef.current.rotation % 180 !== 0;
      const ratio = swap
        ? video.videoHeight / video.videoWidth
        : video.videoWidth / video.videoHeight;
      const { width: cw, height: ch } = container.getBoundingClientRect();
      if (cw / ch > ratio) {
        player.style.width = `${((ch * ratio) / cw) * 100}%`;
        player.style.height = "100%";
      } else {
        player.style.width = "100%";
        player.style.height = `${(cw / ratio / ch) * 100}%`;
      }
      const pr = player.getBoundingClientRect();
      if (pr.width > 0 && pr.height > 0) {
        video.style.position = "absolute";
        video.style.maxWidth = "none";
        video.style.maxHeight = "none";
        if (swap) {
          video.style.width = `${((pr.height / pr.width) * 100).toFixed(4)}%`;
          video.style.height = `${((pr.width / pr.height) * 100).toFixed(4)}%`;
          video.style.left = "50%";
          video.style.top = "50%";
        } else {
          // 180°：比例不变，画面直接铺满外框，靠 rotate(180deg) 倒置（#2454）。
          video.style.width = "100%";
          video.style.height = "100%";
          video.style.left = "0";
          video.style.top = "0";
        }
      }
    };
    const refitForRotation = (rotated: boolean): void => {
      const video = art.video;
      if (rotated) {
        applyRotatedFit();
      } else {
        video.style.position = "";
        video.style.width = "";
        video.style.height = "";
        video.style.maxWidth = "";
        video.style.maxHeight = "";
        video.style.left = "";
        video.style.top = "";
        if (!art.fullscreenWeb) art.autoSize();
      }
      // 旋转过渡改变了 $player 实宽（旋转态收窄成纵向框 / 转回 autoSize 恢复宽框），
      // 但容器尺寸不变 → ResizeObserver 不触发，autoSize 只 emit "autoSize" 不 emit
      // "resize" → applyCompact 不会被任何路径重跑，档位跨旋转滞留（#1844 复测：
      // 旋转态窗口 resize 置位缩小档后转回横向，按钮不恢复全尺寸）。样式写入为同步，
      // 此处量到的已是过渡后的布局。
      applyCompact();
    };
    refitForRotationRef.current = refitForRotation;
    applyCompact();
    let fitRaf = 0;
    const scheduleFit = (): void => {
      if (fitRaf) return;
      fitRaf = window.requestAnimationFrame(() => {
        fitRaf = 0;
        // 网页全屏下 $player 固定为视口 100%，autoSize 会把它压回 letterbox，按钮区落到 $player 外。
        if (!art.fullscreenWeb) {
          if (frameRef.current.rotation % 360 !== 0) applyRotatedFit();
          else art.autoSize();
        }
        applyCompact();
      });
    };
    scheduleFitRef.current = scheduleFit;
    const fitObserver = new ResizeObserver(scheduleFit);
    fitObserver.observe(container);
    // 真机 WKWebView 下分栏拖拽可能不触发容器 ResizeObserver（#1942）：
    // window resize 与 Artplayer 自身 resize 事件各兜一次，同一 rAF 去重。
    window.addEventListener("resize", scheduleFit);
    art.on("resize", scheduleFit);

    return () => {
      fitObserver.disconnect();
      clearMediaRetryTimer();
      window.removeEventListener("resize", scheduleFit);
      art.off("resize", scheduleFit);
      art.off("video:volumechange", syncMuteFromVolume);
      art.off("muted", syncMuted);
      touchEl.removeEventListener("touchstart", onTouchStart);
      touchEl.removeEventListener("touchmove", onTouchMove);
      touchEl.removeEventListener("touchend", onTouchEnd);
      touchEl.removeEventListener("touchcancel", onTouchEnd);
      if (fitRaf) window.cancelAnimationFrame(fitRaf);
      document.removeEventListener("fullscreenchange", onNativeFullscreen);
      progressEl?.removeEventListener("mousemove", onProgressMove);
      progressEl?.removeEventListener("mouseleave", onProgressLeave);
      thumbVideo.removeEventListener("seeked", onSeeked);
      thumbVideo.remove();
      if (thumbVideoRef.current === thumbVideo) thumbVideoRef.current = null;
      setThumb(null);
      if (rowClickTimer.current) window.clearTimeout(rowClickTimer.current);
      // 卸载即断流（A-5.6 单路声音）：destroy 只移除 DOM，不停止媒体播放；
      // 先 pause + 清 src，避免旧 <video> 继续出声。
      // Web Audio 闸门独立于 video.pause()：art.pause() 在已暂停态不派发
      // video:pause，onPause 的 suspend 不保证执行 → 残留声音（#2372）。
      // 故显式 suspend + close，不依赖事件时序。
      const gate = audioGateRef.current;
      if (gate) {
        void Promise.resolve(gate.ctx.suspend()).catch(() => {});
        audioGateRef.current = null;
      }
      if (webFullscreenRef.current) {
        webFullscreenRef.current = false;
        resumeVisibleBrowserWebviews();
      }
      art.pause();
      art.video.removeAttribute("src");
      art.video.load();
      art.destroy(false);
      artRef.current = null;
    };
  }, []);
  /* eslint-enable react-hooks/exhaustive-deps */

  // 网页全屏会把 $player 移到 body（ArtPlayer FULLSCREEN_WEB_IN_BODY=true），
  // 媒体主题作用域必须跟着元素走，否则全屏底回落到 body 的应用主题 token（#1979）。
  useEffect(() => {
    const player = artRef.current?.template?.$player;
    if (!player) return;
    if (mediaDark) player.dataset.mediaTheme = "dark";
    else delete player.dataset.mediaTheme;
  }, [mediaDark]);

  // 点击模型（#1862）：单击画面切控制条显隐、右键切播放/暂停、双击进网页全屏，
  // 均不弹右键菜单。ArtPlayer 内置 click 会 toggle 播放，故在 document 捕获阶段
  // 先于其 target 监听拦截；网页全屏会把 $player 移入 body，捕获监听仍按
  // $player.contains(target) 过滤，独立与内嵌同一模型。
  useEffect(() => {
    const CHROME_SELECTOR =
      ".art-bottom, .art-settings, .art-contextmenus, .art-layers, .art-info, .art-notice, .art-loading";
    const inChrome = (target: HTMLElement | null): boolean =>
      !!target?.closest(CHROME_SELECTOR);
    const onCaptureClick = (e: MouseEvent) => {
      const art = artRef.current;
      if (!art) return;
      const target = e.target as HTMLElement | null;
      if (!target || !art.template.$player.contains(target)) return;
      if (inChrome(target)) return;
      e.stopPropagation();
      // round-10：2 态（预览/编辑嵌入）单击画面中心播放标识 → 切播放/暂停
      if (embeddedRef.current && target.closest(".art-state")) {
        const v = art.video;
        if (v.paused) void art.play()?.catch?.(() => {});
        else art.pause();
        return;
      }
      // round-10：预览态嵌入（占位内联，非 overlay 宿主）单击画面其他区域 =
      // 选中块（出 8 把手）。独立媒体页签保持 #1862 单击切控制条显隐。
      if (embeddedRef.current && !slotOverlayRef.current) {
        const slot = art.template.$player.closest(
          ".preview-media-slot",
        ) as HTMLElement | null;
        if (slot) {
          selectPreviewMediaSlot(slot);
          return;
        }
      }
      // stopPropagation 会阻断 ArtPlayer 在 document 冒泡阶段的 isFocus 置位，
      // 手动补置，保持「点击画面后媒体热键可用」的既有能力（#1862）。
      if (!art.isInput) {
        (art as unknown as { isFocus: boolean }).isFocus = true;
      }
      if (clickTimer.current) {
        window.clearTimeout(clickTimer.current);
        clickTimer.current = null;
        return;
      }
      clickTimer.current = window.setTimeout(() => {
        clickTimer.current = null;
        const a = artRef.current;
        if (a) a.controls.show = !a.controls.show;
      }, 250);
    };
    const onCaptureDblClick = (e: MouseEvent) => {
      const art = artRef.current;
      if (!art) return;
      const target = e.target as HTMLElement | null;
      if (!target || !art.template.$player.contains(target)) return;
      if (inChrome(target)) return;
      e.preventDefault();
      e.stopPropagation();
      if (clickTimer.current) {
        window.clearTimeout(clickTimer.current);
        clickTimer.current = null;
      }
      art.fullscreenWeb = !art.fullscreenWeb;
    };
    // 编辑态覆盖层根 pointer-events:none，右键命中的是 `.cm-media-widget` 占位
    // 而非 `$player`（#2467）。此时按 paneId@slotKey 精确匹配回本播放器的占位，
    // 两个内嵌视频各匹配各的，不会互相误触。
    const matchesOwnSlot = (target: HTMLElement): boolean => {
      if (!slotOverlayRef.current) return false;
      const pane = paneIdRef.current;
      if (!pane) return false;
      const from = slotKeyRef.current;
      const selector =
        from && from !== pane
          ? `[data-media-slot="${CSS.escape(pane)}"][data-media-from="${CSS.escape(from)}"]`
          : `[data-media-slot="${CSS.escape(pane)}"]`;
      const slot = target.closest(selector);
      return !!slot && slot.classList.contains("cm-media-widget");
    };
    const onCaptureContextMenu = (e: MouseEvent) => {
      const art = artRef.current;
      if (!art) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const inPlayer = art.template.$player.contains(target);
      if (!inPlayer) {
        // 编辑态：覆盖层 pointer-events:none，右键落点可能是占位本体，也可能是
        // 铺满整行的 ::before 热区（左右各 -50vw）。只有指针真在播放器画面盒内
        // 才响应右键播放/暂停；画面外（热区伸展区 / 占位内黑边）不触发。
        if (!matchesOwnSlot(target)) return;
        const r = art.template.$player.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          return;
      }
      if (inChrome(target)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const v = art.video;
      if (v.paused) void art.play()?.catch?.(() => {});
      else art.pause();
    };
    document.addEventListener("click", onCaptureClick, true);
    document.addEventListener("dblclick", onCaptureDblClick, true);
    document.addEventListener("contextmenu", onCaptureContextMenu, true);
    return () => {
      document.removeEventListener("click", onCaptureClick, true);
      document.removeEventListener("dblclick", onCaptureDblClick, true);
      document.removeEventListener("contextmenu", onCaptureContextMenu, true);
      if (clickTimer.current) {
        window.clearTimeout(clickTimer.current);
        clickTimer.current = null;
      }
    };
  }, []);

  // #2453：嵌入态控制条 hover 显隐。ArtPlayer 的 art-hover / art-control-show
  // 会在指针滑入时常显，嵌入态改为「默认隐藏、滑入显示、移出延时隐藏」。
  // 用 document pointermove + 边界判定而非 $player 的 pointerenter：编辑态覆盖层
  // 根 pointer-events:none，$player 收不到指针事件，只有文档级能覆盖两种模式。
  useEffect(() => {
    if (!embeddedRef.current) return;
    const art = artRef.current;
    const player = art?.template?.$player;
    if (!art || !player) return;
    let inside = false;
    let hideTimer: number | null = null;
    const show = () => {
      if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
        hideTimer = null;
      }
      art.controls.show = true;
    };
    const hide = () => {
      if (hideTimer !== null) window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        hideTimer = null;
        art.controls.show = false;
      }, 250);
    };
    const onMove = (e: PointerEvent) => {
      const r = player.getBoundingClientRect();
      const isIn =
        e.clientX >= r.left &&
        e.clientX <= r.right &&
        e.clientY >= r.top &&
        e.clientY <= r.bottom;
      if (isIn && !inside) {
        inside = true;
        show();
      } else if (!isIn && inside) {
        inside = false;
        hide();
      }
    };
    document.addEventListener("pointermove", onMove);
    return () => {
      document.removeEventListener("pointermove", onMove);
      if (hideTimer !== null) window.clearTimeout(hideTimer);
    };
  }, []);

  // 反向对账（#944 / #1148）：系统级退出原生全屏（Esc / 三指手势 / Cmd+Ctrl+F）不触发
  // fullscreenWeb 事件，网页状态残留、setDecorations(false) 遗留。订阅窗口 resize，
  // 用 isFullscreen() 把状态拉回同步；仅在「期望原生全屏」或「原生全屏已激活」时
  // 对账，避免把 widthMode === "page"（网页全屏但窗口非全屏）的合法态误判为漂移。
  // #1148：原生被外部进入（窗口全屏按钮 / TabBar 空白双击）时对账结果为无动作——
  // 窗口级全屏不联动视频网页全屏，视频保持原位。
  useEffect(() => {
    if (!isTauriEnv()) return;
    let win: ReturnType<typeof getCurrentWindow>;
    try {
      win = getCurrentWindow();
    } catch {
      return;
    }
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void win
      .onResized(() => {
        void win
          .isFullscreen()
          .then((native) => {
            if (cancelled) return;
            if (!native && widthModeRef.current !== "fullscreen") return;
            const action = reconcileFullscreen(
              webFullscreenRef.current,
              native,
            );
            if (
              action.webFullscreen === null &&
              action.decorations === null &&
              action.nativeFullscreen === null &&
              !action.resetWidthMode
            ) {
              return;
            }
            if (action.webFullscreen !== null) {
              // 经 ArtPlayer 既有 fullscreenWeb 路径同步状态 / 宽度档 / 装饰，不另写一套
              const art = artRef.current;
              if (art && art.fullscreenWeb !== action.webFullscreen) {
                art.fullscreenWeb = action.webFullscreen;
              }
              webFullscreenRef.current = action.webFullscreen;
              setWebFullscreen(action.webFullscreen);
              const nextMode: WidthMode = action.webFullscreen
                ? "fullscreen"
                : "default";
              widthModeRef.current = nextMode;
              setWidthModeState(nextMode);
            }
            // 经守卫下发：与 syncWindowFullscreen 共用同一条在飞链，
            // 否则对账链与用户触发的进入/退出链会并发互相覆盖（#1838）。
            if (
              action.decorations !== null &&
              action.nativeFullscreen !== null
            ) {
              syncWindowFullscreen(action.nativeFullscreen);
            } else if (action.decorations !== null) {
              void win.setDecorations(action.decorations).catch(() => {});
            } else if (action.nativeFullscreen !== null) {
              void win.setFullscreen(action.nativeFullscreen).catch(() => {});
            }
          })
          .catch(() => {});
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
      windowFullscreenGuardRef.current?.reset();
    };
  }, [syncWindowFullscreen]);

  // 播放源切换（媒体 tab 切换）：经 switchTo 更新，不重建实例（画中画/播放状态保持）。
  useEffect(() => {
    const art = artRef.current;
    if (!art) return;
    if (url === targetUrlRef.current) return;
    applyRate(1);
    const thumbVideo = thumbVideoRef.current;
    if (thumbVideo) {
      thumbVideo.src = url;
      thumbVideo.load();
    }
    void switchTo(url)
      .then(() => applyMuteState(art))
      .catch(() => {});
  }, [url, applyMuteState, applyRate, switchTo]);

  // 续播位置更新（#1837）：悬浮小窗订阅到当前位置后 seek（仅 seek，不播放）。
  // 跳过与当前值相同的 seek，避免 onTimeUpdate 持续回写把用户拖动拉回。
  const lastAppliedResumeRef = useRef(0);
  useEffect(() => {
    const art = artRef.current;
    if (!art) return;
    if (initialTime <= 0) return;
    if (Math.abs(lastAppliedResumeRef.current - initialTime) < 0.05) return;
    lastAppliedResumeRef.current = initialTime;
    art.currentTime = initialTime;
  }, [initialTime]);

  // 媒体类型切换（video ↔ audio）：清空海报，并收起只对画面有意义的控件
  useEffect(() => {
    const art = artRef.current;
    if (!art) return;
    art.poster = "";
    const visual = [
      "screenshot",
      "pip",
      "visual",
      "width",
      "fullscreen",
      "rotate",
    ];
    for (const name of visual) {
      const node = containerRef.current?.querySelector<HTMLElement>(
        `.art-control[data-name="${name}"]`,
      );
      if (node) node.style.display = fileKind === "audio" ? "none" : "";
    }
  }, [fileKind]);

  // activeSubtitle ref 同步（供 hotkey 闭包读取最新值）
  useEffect(() => {
    activeSubtitleRef.current = activeSubtitle;
  }, [activeSubtitle]);

  // 音频频谱图：Web Audio AnalyserNode → canvas
  useEffect(() => {
    if (fileKind !== "audio") return;
    const art = artRef.current;
    const canvas = canvasRef.current;
    if (!art || !canvas) return;

    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let source: MediaElementAudioSourceNode | null = null;
    let gain: GainNode | null = null;
    let rafId = 0;
    const ctx2d = canvas.getContext("2d");

    const setupAudio = () => {
      if (audioCtx) return;
      try {
        const AC =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        gain = audioCtx.createGain();
        source = audioCtx.createMediaElementSource(art.video);
        source.connect(analyser);
        analyser.connect(gain);
        gain.connect(audioCtx.destination);
        const setMuted = (m: boolean) => {
          if (!gain) return;
          gain.gain.value = m ? 0 : 1;
          markAudioGate(m);
        };
        audioGateRef.current = { gain, ctx: audioCtx, setMuted };
        setMuted(isMediaMuted(filePath));
        void audioCtx.resume();
      } catch {
        // Web Audio 不可用（如 CORS 限制）：保留 poster
      }
    };

    const draw = () => {
      rafId = requestAnimationFrame(draw);
      if (!ctx2d || !analyser) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.clearRect(0, 0, w, h);
      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      const bars = 48;
      const gap = 3;
      const bw = (w - gap * (bars - 1)) / bars;
      for (let i = 0; i < bars; i++) {
        const v = data[Math.floor((i / bars) * data.length)] / 255;
        const bh = Math.max(3, v * (h - 8));
        const x = i * (bw + gap);
        const y = h - bh - 2;
        ctx2d.fillStyle = `rgba(129, 140, 248, ${0.35 + v * 0.65})`;
        ctx2d.fillRect(x, y, bw, bh);
      }
    };

    const onPlay = () => {
      setupAudio();
      // 暂停时 suspend 了 AudioContext（A-5.4 暂停立即无声），播放时恢复。
      if (audioCtx?.state === "suspended") void audioCtx.resume();
      // 起播瞬间浏览器可能复位 muted/volume：按唯一真源补一次闸门，消除漏音窗口（#1945）。
      audioGateRef.current?.setMuted(isMediaMuted(filePath));
      if (!rafId) draw();
    };
    const onPause = () => {
      // Web Audio 管线独立于 video.pause()：不断流会残留约 1 秒声音（真机反馈）。
      if (audioCtx?.state === "running") void audioCtx.suspend();
    };
    art.on("video:play", onPlay);
    art.on("video:pause", onPause);

    return () => {
      cancelAnimationFrame(rafId);
      art.off("video:play", onPlay);
      art.off("video:pause", onPause);
      audioGateRef.current = null;
      try {
        source?.disconnect();
        analyser?.disconnect();
        gain?.disconnect();
        if (audioCtx?.state === "running") void audioCtx.suspend();
        void audioCtx?.close();
      } catch {
        // 忽略
      }
    };
  }, [fileKind, filePath, markAudioGate]);

  const applyFrame = useCallback((next: Partial<typeof frame>) => {
    setFrame((prev) => {
      const merged = { ...prev, ...next };
      const zoom = Math.min(4, Math.max(1, merged.zoom));
      const limit = (zoom - 1) * 240;
      return {
        ...merged,
        zoom,
        panX: zoom === 1 ? 0 : Math.min(limit, Math.max(-limit, merged.panX)),
        panY: zoom === 1 ? 0 : Math.min(limit, Math.max(-limit, merged.panY)),
      };
    });
  }, []);

  applyFrameRef.current = applyFrame;

  const resetFrame = useCallback(() => {
    gestureBrightnessRef.current = false;
    setFrame({
      rotation: 0,
      zoom: 1,
      brightness: 1,
      contrast: 1,
      panX: 0,
      panY: 0,
    });
  }, []);

  useEffect(() => {
    const video = artRef.current?.video;
    if (!video) return;
    // 90°/270° 元素已预置为纵横互换并居中，transform 前置 translate(-50%,-50%)
    // 保持居中锚点，pan/zoom 语义不变（#1844）。180° 画面倒置但比例不变
    // （#2454）：外框走旋转适配但元素不互换、不偏移，故无需居中锚点。
    const swapped = frame.rotation % 180 !== 0;
    const rotated = frame.rotation % 360 !== 0;
    const base = swapped
      ? `translate(-50%, -50%) translate(${frame.panX}px, ${frame.panY}px) rotate(${frame.rotation}deg)`
      : `translate(${frame.panX}px, ${frame.panY}px) rotate(${frame.rotation}deg)`;
    video.style.transform = `${base} scale(${frame.zoom})`;
    video.style.filter = `brightness(${frame.brightness}) contrast(${frame.contrast})`;
    if (lastFitRotationRef.current !== frame.rotation) {
      lastFitRotationRef.current = frame.rotation;
      const art = artRef.current;
      if (art && !art.fullscreenWeb) refitForRotationRef.current(rotated);
    }
  }, [frame]);

  useEffect(() => {
    resetFrame();
  }, [url, resetFrame]);

  useEffect(() => clearBrightnessTimers, [clearBrightnessTimers]);

  useEffect(() => {
    const el = artRef.current?.template.$player;
    if (!el) return;
    let startZoom = 1;
    const onStart = () => {
      startZoom = frameRef.current.zoom;
    };
    const onChange = (e: Event) => {
      const scale = (e as unknown as { scale?: number }).scale;
      if (scale) applyFrame({ zoom: startZoom * scale });
    };
    const onWheel = (e: WheelEvent) => {
      // Ctrl/Cmd+wheel 是捏合缩放（macOS 触控板捏合也走这里），语义保持不变。
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        applyFrame({
          zoom: frameRef.current.zoom * (e.deltaY < 0 ? 1.1 : 0.9),
        });
        return;
      }
      // 无修饰键 wheel = 触控板双指上下滑动（#1149）：左半调亮度、右半调音量。
      // round-10：只在全屏生效；非全屏交还页面滚动，避免滚画面时误改亮度与音量。
      if (!webFullscreenRef.current && !document.fullscreenElement) return;
      // 亮度走函数式 setState 累积，避免连续事件间读到过期的 frameRef。
      const step = wheelGestureStep(e.deltaY, e.deltaMode);
      if (step === 0) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      if (wheelGestureSide(rect, e.clientX) === "left") {
        setFrame((prev) => {
          const next = clampBrightness(prev.brightness + step);
          // 到达边界不再残留标记，避免之后拖面板亮度滑条误弹 HUD。
          if (next !== prev.brightness) gestureBrightnessRef.current = true;
          return { ...prev, brightness: next };
        });
      } else {
        const art = artRef.current;
        if (!art) return;
        art.volume = clampVolume(art.volume + step);
      }
    };
    el.addEventListener("gesturestart", onStart);
    el.addEventListener("gesturechange", onChange);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("gesturestart", onStart);
      el.removeEventListener("gesturechange", onChange);
      el.removeEventListener("wheel", onWheel);
    };
  }, [applyFrame]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let drag: { x: number; y: number; panX: number; panY: number } | null =
      null;
    const onDown = (e: PointerEvent) => {
      if (frameRef.current.zoom <= 1) return;
      const target = e.target as HTMLElement;
      if (target.closest(".art-bottom, .art-controls")) return;
      drag = {
        x: e.clientX,
        y: e.clientY,
        panX: frameRef.current.panX,
        panY: frameRef.current.panY,
      };
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      applyFrame({
        panX: drag.panX + (e.clientX - drag.x),
        panY: drag.panY + (e.clientY - drag.y),
      });
    };
    const onUp = () => {
      drag = null;
    };
    el.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [applyFrame]);

  const mediaItems = playlist;

  // 播放器浮层位于 ArtPlayer 深色壳内，用继承色而非新增色值（token 门禁 A 项）。
  const playlistHeaderBtnStyle: React.CSSProperties = {
    width: 20,
    height: 20,
    lineHeight: "18px",
    padding: 0,
    border: "none",
    borderRadius: 4,
    background: "transparent",
    color: "inherit",
    fontSize: 14,
    cursor: "pointer",
    opacity: 0.85,
  };

  // 浮层底色/文字走 --app-* token（#1946）：内联样式优先级高于样式表，
  // 只改 CSS 够不到，必须在组件内联里换成语义 token（浅色浅底深字 / 暗色深底浅字）。
  const popoverStyle: React.CSSProperties = {
    position: popoverFixed ? "fixed" : "absolute",
    left: popoverAnchor.left,
    bottom: popoverFixed ? popoverAnchor.bottom : popoverAnchor.bottom + 8,
    zIndex: popoverFixed ? 100000 : 100,
    borderRadius: 8,
    background: "var(--app-surface)",
    backdropFilter: "blur(8px)",
    color: "var(--app-text)",
    fontSize: 12,
    boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
    // 长清单（快捷键 18 行）按按钮上方可用高度收缩并滚动，末行不被裁、
    // 不溢出播放器底；未量到可用高度时回落 70% 既有口径。
    maxHeight: popoverMaxH > 0 ? `${popoverMaxH}px` : "70%",
    overflowY: "auto",
  };

  // #2468：按钮与浮层间保留 8px 视觉间距，但间隙无元素覆盖——指针穿越时
  // 既不在按钮也不在菜单，180ms 宽限倒计时继续，菜单在到达前消失。这里加一条
  // 透明 hover 桥覆盖间隙（不遮挡其他控件、不参与视觉），进入即取消关闭。
  // 宽度与浮层一致、水平对齐浮层，垂直夹在按钮顶与菜单底之间。
  const popoverBridgeStyle: React.CSSProperties = {
    position: popoverFixed ? "fixed" : "absolute",
    left: popoverAnchor.left,
    bottom: popoverAnchor.bottom,
    width: popoverWidthFor(popover),
    height: 8,
    zIndex: popoverFixed ? 100000 : 100,
    background: "transparent",
  };

  const popoverPanel = (
    <>
      {/* 倍速菜单（从按钮处弹出） */}
      {popover === "rate" && (
        <div
          className="rate-menu"
          role="menu"
          style={{ ...popoverStyle, width: 88, padding: "4px 0" }}
          onMouseEnter={cancelPopoverClose}
          onPointerDown={cancelPopoverClose}
          onPointerMove={cancelPopoverClose}
          onMouseLeave={schedulePopoverClose}
        >
          {PLAYBACK_RATES.map((r) => (
            <button
              key={r.value}
              type="button"
              role="menuitemradio"
              aria-checked={rate === r.value}
              className="rate-menu-item"
              data-rate={r.value}
              onClick={() => {
                applyRate(r.value);
                setPopover(null);
              }}
              style={{
                display: "block",
                width: "100%",
                padding: "7px 12px",
                border: "none",
                background:
                  rate === r.value ? "var(--app-accent-soft)" : "none",
                color:
                  rate === r.value ? "var(--app-text)" : "var(--app-text-2)",
                fontSize: 12,
                textAlign: "left",
                cursor: "pointer",
              }}
            >
              <span
                style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
              >
                <RateDial rate={r.value} />
                {r.label}
              </span>
              {rate === r.value ? " ✓" : ""}
            </button>
          ))}
        </div>
      )}

      {/* 宽度档菜单（速率左侧）：满页面宽度 / 全屏，恰好两档 */}
      {popover === "width" && (
        <div
          className="width-menu"
          role="menu"
          data-testid="width-menu"
          style={{ ...popoverStyle, width: 150, padding: "4px 0" }}
          onMouseEnter={cancelPopoverClose}
          onPointerDown={cancelPopoverClose}
          onPointerMove={cancelPopoverClose}
          onMouseLeave={schedulePopoverClose}
        >
          {(
            [
              { mode: "page", label: "满页面宽度" },
              { mode: "fullscreen", label: "全屏" },
            ] as const
          ).map((item) => (
            <button
              key={item.mode}
              type="button"
              role="menuitemradio"
              aria-checked={widthMode === item.mode}
              className="width-menu-item"
              data-width-mode={item.mode}
              onClick={() => {
                applyWidthMode(item.mode);
                setPopover(null);
              }}
              style={{
                display: "block",
                width: "100%",
                padding: "7px 12px",
                border: "none",
                background:
                  widthMode === item.mode ? "var(--app-accent-soft)" : "none",
                color:
                  widthMode === item.mode
                    ? "var(--app-text)"
                    : "var(--app-text-2)",
                fontSize: 12,
                textAlign: "left",
                cursor: "pointer",
              }}
            >
              {item.label}
              {widthMode === item.mode ? " ✓" : ""}
            </button>
          ))}
        </div>
      )}

      {/* 播放列表浮层（从按钮处弹出） */}
      {popover === "visual" && (
        <div
          data-testid="visual-panel"
          style={{ ...popoverStyle, width: 210, padding: 10 }}
          onMouseEnter={cancelPopoverClose}
          onPointerDown={cancelPopoverClose}
          onPointerMove={cancelPopoverClose}
          onMouseLeave={schedulePopoverClose}
        >
          <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
            <button
              type="button"
              data-testid="visual-zoom-in"
              title="放大画面"
              onClick={() => applyFrame({ zoom: frameRef.current.zoom * 1.2 })}
              style={{ display: "flex", alignItems: "center", gap: 4 }}
            >
              <Icon name="zoomIn" size={18} />
              放大
            </button>
            <button
              type="button"
              data-testid="visual-zoom-out"
              title="缩小画面"
              onClick={() => applyFrame({ zoom: frameRef.current.zoom / 1.2 })}
              style={{ display: "flex", alignItems: "center", gap: 4 }}
            >
              <Icon name="zoomOut" size={18} />
              缩小
            </button>
          </div>
          <label style={{ display: "block", marginBottom: 6 }}>
            亮度
            <input
              data-testid="visual-brightness"
              type="range"
              min={50}
              max={150}
              step={5}
              value={Math.round(frame.brightness * 100)}
              onChange={(e) =>
                applyFrame({ brightness: Number(e.target.value) / 100 })
              }
              style={{ width: "100%" }}
            />
          </label>
          <label style={{ display: "block", marginBottom: 6 }}>
            对比度
            <input
              data-testid="visual-contrast"
              type="range"
              min={60}
              max={160}
              step={5}
              value={Math.round(frame.contrast * 100)}
              onChange={(e) =>
                applyFrame({ contrast: Number(e.target.value) / 100 })
              }
              style={{ width: "100%" }}
            />
          </label>
          <button type="button" data-testid="visual-reset" onClick={resetFrame}>
            重置
          </button>
        </div>
      )}

      {popover === "playlist" && (
        <div
          data-testid="playlist-panel"
          style={{ ...popoverStyle, width: 260 }}
          onMouseEnter={cancelPopoverClose}
          onPointerDown={cancelPopoverClose}
          onPointerMove={cancelPopoverClose}
          onMouseLeave={schedulePopoverClose}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "8px 10px",
              borderBottom: "1px solid var(--app-border)",
            }}
          >
            <span
              dangerouslySetInnerHTML={{
                __html: `播放列表（${mediaItems.length}）`,
              }}
            />
            <span style={{ display: "flex", gap: 4 }}>
              <button
                type="button"
                data-testid="playlist-add"
                title="添加文件"
                aria-label="添加文件"
                onClick={(e) => {
                  e.stopPropagation();
                  void addPickedMediaToPlaylist();
                }}
                style={playlistHeaderBtnStyle}
              >
                +
              </button>
              <button
                type="button"
                data-testid="playlist-remove"
                title="移除选中项"
                aria-label="移除选中项"
                onClick={(e) => {
                  e.stopPropagation();
                  removeSelectedFromPlaylist();
                }}
                style={playlistHeaderBtnStyle}
              >
                −
              </button>
            </span>
          </div>
          {mediaItems.length === 0 && (
            <div style={{ padding: 12, color: "var(--app-text-3)" }}>
              无同目录媒体文件
            </div>
          )}
          {mediaItems.map((item, i) => (
            <div
              key={item.path}
              data-testid="playlist-item-row"
              data-selected={i === selectedIndex ? "true" : "false"}
              onClick={() => {
                // 单击仅置选中（250ms 内无第二次点击才生效）；双击立即播放。
                cancelRowClick();
                rowClickTimer.current = window.setTimeout(() => {
                  rowClickTimer.current = null;
                  selectRow(i);
                }, 250);
              }}
              onDoubleClick={() => {
                cancelRowClick();
                selectRow(i);
                void playIndex(i);
                setPopover(null);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "7px 10px",
                cursor: "pointer",
                background:
                  i === currentIndex
                    ? "var(--app-accent-soft)"
                    : i === selectedIndex
                      ? "var(--app-sunken)"
                      : "transparent",
                color:
                  i === currentIndex || i === selectedIndex
                    ? "var(--app-text)"
                    : "var(--app-text-2)",
              }}
            >
              <span>
                <Icon
                  name={item.kind === "audio" ? "audio" : "video"}
                  size={18}
                />
              </span>
              <span
                data-testid="playlist-item-name"
                style={{
                  flex: 1,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {item.name}
              </span>
              {i === currentIndex && <span>●</span>}
            </div>
          ))}
        </div>
      )}

      {/* 字幕选择浮层（从按钮处弹出） */}
      {popover === "subtitle" && (
        <div
          data-testid="subtitle-panel"
          style={{ ...popoverStyle, width: 230 }}
          onMouseEnter={cancelPopoverClose}
          onPointerDown={cancelPopoverClose}
          onPointerMove={cancelPopoverClose}
          onMouseLeave={schedulePopoverClose}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "8px 10px",
              borderBottom: "1px solid var(--app-border)",
            }}
          >
            <span>字幕</span>
          </div>
          {subtitleList.length === 0 && (
            <div style={{ padding: 10, color: "var(--app-text-3)" }}>
              无同目录字幕文件（.srt/.ass/.vtt）
            </div>
          )}
          <div
            onClick={() => void selectSubtitle("")}
            style={{
              padding: "7px 10px",
              cursor: "pointer",
              color: !activeSubtitle ? "var(--app-text)" : "var(--app-text-2)",
            }}
          >
            {activeSubtitle ? "○" : "●"} 关闭字幕
          </div>
          {subtitleList.map((sub) => (
            <div
              key={sub.path}
              onClick={() => void selectSubtitle(sub.path)}
              style={{
                padding: "7px 10px",
                cursor: "pointer",
                color:
                  activeSubtitle === sub.name
                    ? "var(--app-text)"
                    : "var(--app-text-2)",
              }}
            >
              {activeSubtitle === sub.name ? "●" : "○"} {sub.name}
            </div>
          ))}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "8px 10px",
              borderTop: "1px solid var(--app-border)",
            }}
          >
            <span>位置:</span>
            <button
              onClick={() => toggleSubtitlePos()}
              style={{
                background: "none",
                border: "1px solid var(--app-border-strong)",
                borderRadius: 4,
                color: "var(--app-text)",
                padding: "2px 8px",
                cursor: "pointer",
                fontSize: 12,
              }}
            >
              {subtitlePos === "bottom" ? "下方" : "上方"}
            </button>
          </div>
        </div>
      )}

      {/* 快捷键说明浮层（从按钮处弹出） */}
      {popover === "hints" && (
        <div
          data-testid="hints-panel"
          style={{ ...popoverStyle, width: 168 }}
          onMouseEnter={cancelPopoverClose}
          onPointerDown={cancelPopoverClose}
          onPointerMove={cancelPopoverClose}
          onMouseLeave={schedulePopoverClose}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "8px 10px",
              borderBottom: "1px solid var(--app-border)",
            }}
          >
            <span>快捷键</span>
          </div>
          <div
            style={{
              padding: "8px 10px",
              display: "grid",
              gridTemplateColumns: "auto 1fr",
              gap: "6px 12px",
            }}
          >
            {SHORTCUT_ROWS.map(([k, d]) => (
              <div key={k} style={{ display: "contents" }}>
                <span style={{ color: "var(--app-text-3)" }}>{k}</span>
                <span>{d}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );

  return (
    <div
      ref={rootRef}
      data-media-theme={mediaDark ? "dark" : undefined}
      style={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%",
      }}
    >
      <div
        ref={containerRef}
        style={{
          width: "100%",
          flex: 1,
          minHeight: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      />
      {/* 音频频谱覆盖层（仅 audio，且播放中） */}
      {fileKind === "audio" && (
        <canvas
          ref={canvasRef}
          width={480}
          height={90}
          style={{
            position: "absolute",
            left: "50%",
            bottom: 90,
            transform: "translateX(-50%)",
            width: "70%",
            height: 72,
            pointerEvents: "none",
            opacity: 0.9,
          }}
        />
      )}
      {brightnessHud &&
        brightnessHudHost &&
        createPortal(
          <div
            data-testid="brightness-indicator"
            className="vp-brightness-hud"
            style={{ opacity: brightnessHud.visible ? 1 : 0 }}
          >
            <span>亮度 {Math.round(brightnessHud.value * 100)}%</span>
          </div>,
          brightnessHudHost,
        )}

      {thumb && (
        <div
          data-testid="video-thumb"
          style={{
            position: "absolute",
            left: Math.max(4, thumb.left - 80),
            bottom: thumb.bottom,
            zIndex: 20,
            width: 160,
            borderRadius: 6,
            overflow: "hidden",
            background: "var(--app-surface)",
            boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
            // 就绪才亮：帧已在画布上，硬出现无闪感（不加 transition，#1953 复测③）。
            opacity: thumbReady ? 1 : 0,
            pointerEvents: "none",
          }}
        >
          <canvas ref={thumbCanvasRef} width={160} height={90} />
        </div>
      )}

      {shotNotice && (
        <div
          data-testid="shot-toast"
          style={{
            position: "absolute",
            left: shotNotice.left,
            bottom: shotNotice.bottom,
            transform: "translateX(-50%)",
            zIndex: 120,
            padding: "4px 10px",
            borderRadius: 999,
            background: "var(--app-surface)",
            color: "var(--app-text)",
            fontSize: 11,
            whiteSpace: "nowrap",
            pointerEvents: "none",
          }}
        >
          {shotNotice.text}
        </div>
      )}

      {error && (
        <div
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--app-text)",
            background: "var(--app-surface)",
          }}
        >
          {error}
        </div>
      )}

      {popover &&
        (popoverFixed
          ? createPortal(
              <div data-media-theme={mediaDark ? "dark" : undefined}>
                <div ref={popoverPanelRef} style={{ display: "contents" }}>
                  {popoverPanel}
                </div>
                <div
                  className="vp-popover-bridge"
                  style={popoverBridgeStyle}
                  onMouseEnter={cancelPopoverClose}
                  onPointerEnter={cancelPopoverClose}
                  onPointerMove={cancelPopoverClose}
                />
              </div>,
              document.body,
            )
          : (
            <>
              <div ref={popoverPanelRef} style={{ display: "contents" }}>
                {popoverPanel}
              </div>
              <div
                className="vp-popover-bridge"
                style={popoverBridgeStyle}
                onMouseEnter={cancelPopoverClose}
                onPointerEnter={cancelPopoverClose}
                onPointerMove={cancelPopoverClose}
              />
            </>
          ))}

      {/* 时间戳笔记窗口：可拖动 + 可调整大小 */}
      {showNote && (
        <div
          data-testid="timestamp-note"
          style={{
            position: "absolute",
            left: noteRect.x,
            top: noteRect.y,
            width: noteRect.w,
            height: noteRect.h,
            zIndex: webFullscreen ? 2147483000 : 110,
            borderRadius: 8,
            background: "var(--app-surface)",
            backdropFilter: "blur(8px)",
            color: "var(--app-text)",
            fontSize: 12,
            display: "flex",
            flexDirection: "column",
            boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
            overflow: "hidden",
          }}
        >
          {/* 标题栏（可拖动） */}
          <div
            onPointerDown={(e) => {
              noteDragRef.current = {
                mode: "move",
                startX: e.clientX,
                startY: e.clientY,
                startRect: { ...noteRect },
              };
            }}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "4px 10px",
              cursor: "move",
              borderBottom: "1px solid var(--app-border)",
              flexShrink: 0,
              userSelect: "none",
            }}
          >
            <span>
              <Icon name="text" size={18} className="mr-1 inline-block" />
              记录 @ {formatTime(noteTime)}
            </span>
            <button
              onClick={() => {
                setShowNote(false);
                artRef.current?.play();
              }}
              style={{
                background: "none",
                border: "none",
                color: "var(--app-text)",
                cursor: "pointer",
                fontSize: 11,
              }}
            >
              <Icon name="close" size={18} />
            </button>
          </div>
          {/* 输入区（弹性放大） */}
          <textarea
            autoFocus
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="输入笔记内容，Ctrl/⌘+回车保存…"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void saveNote();
              }
              if (e.key === "Escape") {
                setShowNote(false);
                artRef.current?.play();
              }
            }}
            style={{
              flex: 1,
              width: "100%",
              boxSizing: "border-box",
              background: "var(--app-sunken)",
              border: "none",
              borderBottom: "1px solid var(--app-border)",
              borderRadius: 0,
              color: "var(--app-text)",
              fontSize: 13,
              padding: 6,
              resize: "none",
              outline: "none",
              fontFamily: "inherit",
            }}
          />
          {/* 底部操作条 */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "3px 8px",
              flexShrink: 0,
            }}
          >
            <span style={{ color: "var(--app-text-3)", fontSize: 10 }}>
              写入 inbox
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                onClick={() => {
                  setShowNote(false);
                  artRef.current?.play();
                }}
                style={{
                  background: "none",
                  border: "1px solid var(--app-border-strong)",
                  borderRadius: 4,
                  color: "var(--app-text)",
                  padding: "2px 10px",
                  cursor: "pointer",
                  fontSize: 11,
                }}
              >
                取消
              </button>
              <button
                onClick={() => void saveNote()}
                style={{
                  background: "var(--app-accent-fill)",
                  border: "none",
                  borderRadius: 4,
                  color: "var(--app-on-accent)",
                  padding: "2px 10px",
                  cursor: "pointer",
                  fontSize: 11,
                }}
              >
                保存
              </button>
            </div>
          </div>
          {/* 四角隐形 resize 热区（无可见三角） */}
          <NoteResizeCorners
            onStart={(dir, e) => {
              e.stopPropagation();
              noteDragRef.current = {
                mode: "resize",
                resizeDir: dir,
                startX: e.clientX,
                startY: e.clientY,
                startRect: { ...noteRect },
              };
            }}
          />
        </div>
      )}
    </div>
  );
}

/** 笔记窗口四角隐形 resize 热区（无可见三角，光标提示方向） */
function NoteResizeCorners({
  onStart,
}: {
  onStart: (dir: "nw" | "ne" | "sw" | "se", e: React.PointerEvent) => void;
}) {
  const corners: Array<{
    dir: "nw" | "ne" | "sw" | "se";
    style: React.CSSProperties;
  }> = [
    { dir: "nw", style: { left: 0, top: 0, cursor: "nwse-resize" } },
    { dir: "ne", style: { right: 0, top: 0, cursor: "nesw-resize" } },
    { dir: "sw", style: { left: 0, bottom: 0, cursor: "nesw-resize" } },
    { dir: "se", style: { right: 0, bottom: 0, cursor: "nwse-resize" } },
  ];
  return (
    <>
      {corners.map((c) => (
        <div
          key={c.dir}
          onPointerDown={(e) => onStart(c.dir, e)}
          style={{
            position: "absolute",
            width: 10,
            height: 10,
            ...c.style,
            zIndex: 2,
          }}
        />
      ))}
    </>
  );
}
