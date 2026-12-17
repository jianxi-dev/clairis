/**
 * 媒体播放器状态（按格持有）
 *
 * 背景：多个栏目可以同时打开视频/音频。单源单例会让「第二栏打开视频」把
 * 第一栏的播放器换源，表现为先前的视频黑屏。这里按格（paneId，缺省用
 * 文件路径）各持有一个源与可见性；宿主为每个格渲染独立 VideoPlayer。
 *
 * - 媒体 tab 激活 → 该格 visible=true，播放器覆盖该格内容区
 * - 切到其他 tab → 该格 visible=false，播放不中断，移出视口
 * - 其他格的操作不影响本格
 */


export interface MediaSource {
  filePath: string;
  url: string;
  fileKind: "video" | "audio";
  /** 媒体所属格的 leaf id。缺省时按文件路径隔离。 */
  paneId?: string;
  /**
   * 内嵌上下文（MD 内嵌视频 / 悬浮小窗）→ VideoPlayer embedded=true。
   * 独立媒体页签为 false（#1859：宽度档仍 embedded-only，全屏全上下文可用）。
   */
  embedded?: boolean;
  /**
   * 内嵌块级 key（编辑态同格多个视频块按 `data-media-from` 区分，#2254）。
   * 缺省（预览态单占位 / 独立页签）时按 paneId 去重，与既有口径一致。
   */
  slotKey?: string;
  /**
   * 注册来源模式（预览态 / 编辑态）。**不进 mediaKey**：同一视频块在两态间
   * 必须复用同一播放器实例（#2743）。宿主据此区分「同一占位的两种几何」，
   * 切模式时重测，不沿用另一态的 rect（round-10 真机「预览→编辑画面漂移」）。
   */
  slotMode?: "preview" | "edit";
  /**
   * 注册时所属文档路径（预览态由 PreviewView 透传）。用于「源可见性绑定活动
   * 文档」门禁：切页签后旧文档的预览源不得在新文档上显示（round-10 残留）。
   * **不进 mediaKey**——两态复用同一实例的 #2743 契约不变。
   */
  docPath?: string;
}

export interface MediaPlayerState {
  /** 当前所有媒体源，按格键去重 */
  sources: MediaSource[];
  /** 格键 → 是否显示在内容区 */
  visibility: Record<string, boolean>;
  /** 最近一次 show 的源（兼容旧调用方/测试） */
  source: MediaSource | null;
  /** 最近一次 show 的源是否可见（兼容旧调用方/测试） */
  visible: boolean;
  /**
   * 最近一次 show 的源的播放位置（秒）。
   * 悬浮小窗据此在当前位置续播（#1837：不再只取首帧）。
   */
  currentTime: number;
  /**
   * 编辑态视频块的缩放手柄是否可见（#2456）。
   *
   * 键 = `mediaKey(source)`。把手画在覆盖层内（`MediaPlayerHost`），不在
   * widget 里——覆盖层 z-index 40 盖住正文流，留在 widget 会被画面压住。
   * 由 `image.ts` 的选中态写入，宿主订阅后重渲染。仅选中态驱动（round-7：
   * 悬停不再出把手，避免画面右侧悬浮即选中）。
   */
  handleVisible: Record<string, boolean>;
}

export function mediaKey(source: MediaSource): string {
  const pane = source.paneId ?? source.filePath;
  return source.slotKey ? `${pane}@${source.slotKey}` : pane;
}

/** 网页全屏退出事件：VideoPlayer 在 `fullscreenWeb` 转 false 时派发，
 * MediaPlayerHost 订阅以重读 slot / 内容区 rect 并 refit（#2466）。 */
export const MEDIA_FULLSCREEN_EXIT_EVENT = "media:fullscreen-exit";

let sources: MediaSource[] = [];
let visible: Record<string, boolean> = {};
let handleVisible: Record<string, boolean> = {};
let lastKey: string | null = null;
let currentTime = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

export const mediaPlayer = {
  /** 媒体 tab 激活：写入该格的源并显示；其他格保持不变 */
  show(source: MediaSource) {
    const key = mediaKey(source);
    const index = sources.findIndex((s) => mediaKey(s) === key);
    const sameSource =
      index >= 0 &&
      sources[index].url === source.url &&
      sources[index].filePath === source.filePath &&
      // slotMode 变化必须 emit（round-11）：宿主的选择器按模式限定
      // （.cm-media-widget / .preview-media-slot），模式不变则沿用旧 rect，
      // 切模式后覆盖层会停在另一态的占位几何（真机「预览→编辑画面漂移」）。
      sources[index].slotMode === source.slotMode;
    const next = sources.slice();
    if (index >= 0) next[index] = source;
    else next.push(source);
    const wasVisible = visible[key] === true;
    sources = next;
    visible = { ...visible, [key]: true };
    lastKey = key;
    if (!sameSource || !wasVisible) emit();
  },
  /** 某个格的媒体 tab 切走：保持播放，移出视口。缺省收起最近一次 show 的格。 */
  minimize(paneId?: string) {
    const key = paneId ?? lastKey;
    if (!key || visible[key] !== true) {
      return;
    }
    visible = { ...visible, [key]: false };
    emit();
  },
  /**
   * 占位从 DOM 消失（切文档 / 块删除 / 视图拆除）：销毁源，不再保留实例。
   * 与 `minimize` 的区别是生命周期——`minimize` 服务「切走再切回继续播」，
   * 此处服务「占位已不存在」，源留着只会残留画面 / 声音（#2376）。
   */
  destroy(key: string) {
    const index = sources.findIndex((s) => mediaKey(s) === key);
    if (index < 0) return;
    sources = sources.filter((s) => mediaKey(s) !== key);
    const nextVisible = { ...visible };
    delete nextVisible[key];
    visible = nextVisible;
    if (handleVisible[key]) {
      handleVisible = { ...handleVisible };
      delete handleVisible[key];
    }
    if (lastKey === key) {
      lastKey = sources.length ? mediaKey(sources[sources.length - 1]) : null;
      currentTime = 0;
    }
    emit();
  },
  /** 关闭媒体：传路径只停匹配文件；不传则清空全部 */
  stop(filePath?: string) {
      if (filePath === undefined) {
      if (sources.length === 0) return;
      sources = [];
      visible = {};
      handleVisible = {};
      lastKey = null;
        currentTime = 0;
        emit();
        return;
      }
    const next = sources.filter((s) => s.filePath !== filePath);
    if (next.length === sources.length) return;
    const nextVisible = { ...visible };
    for (const s of sources) {
      if (s.filePath === filePath) delete nextVisible[mediaKey(s)];
    }
    sources = next;
    visible = nextVisible;
    if (lastKey && !sources.some((s) => mediaKey(s) === lastKey)) {
      lastKey = sources.length ? mediaKey(sources[sources.length - 1]) : null;
      currentTime = 0;
    }
    emit();
  },
  /**
   * 编辑态视频块缩放手柄显隐（#2456）。
   *
   * 只改目标键，不动其它源；`emit` 让 `MediaPlayerHost` 重渲染把手层。
   * 同值也 emit（round-10）：选中态可能已在别处写入而宿主尚未挂载把手层
   * （DOM 重建 / updateDOM 复用 / 切模式后重渲染），早退会让「选中但无把手」
   * 一直留着。多一次重渲染的代价远小于状态失同步。
   */
  setHandleVisible(key: string, next: boolean) {
    handleVisible = { ...handleVisible, [key]: next };
    emit();
  },
  /** 记录某源播放位置（秒）：供悬浮小窗在当前位置续播（#1837） */
  setCurrentTime(key: string, time: number) {
    if (!Number.isFinite(time) || time < 0) return;
    if (lastKey !== key) return;
    if (Math.abs(currentTime - time) < 0.05) return;
    currentTime = time;
    emit();
  },
  getState(): MediaPlayerState {
    const source = lastKey
      ? (sources.find((s) => mediaKey(s) === lastKey) ?? null)
      : null;
    return {
      sources,
      visibility: visible,
      source,
      visible: lastKey ? visible[lastKey] === true : false,
      currentTime,
      handleVisible,
    };
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
