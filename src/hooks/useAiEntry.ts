import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isTauriEnv } from "../utils/tauri";
import { useEditorStore } from "../stores/editorStore";
import { isBrowserKind, useStore } from "../stores/index";
import type { Tab } from "../types";
import { findLeaf } from "../lib/paneTree";
import { getEditorView } from "../editors/editorRef";
import { reloadAppConfig, saveAppConfig, WRITE_TOOLS } from "./useConfig";
import { notifyShapeLibraryChanged } from "../lib/shapeLibrary";
import { humanizeAgentError } from "../lib/aiErrors";
import {
  captureContextSnapshot,
  readDomSelectionText,
  snapshotSourceRef,
  type ContextSnapshot,
} from "../lib/agent/contextSnapshot";
import type { SuggestionRecord } from "../lib/agent/suggestions";
import {
  buildEvidencePack,
  mergeSavedEvidenceCards,
  toEvidenceCard,
  type EvidenceCard,
  type EvidenceUnit,
} from "../lib/agent/evidence";
import {
  applySpec,
  humanizeChange,
  presetById,
  viewSpecEquals,
  type ViewSpec,
} from "../lib/aiViewSpec";

export interface AiEntryMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  isError?: boolean;
  changed?: boolean;
  /** 发送瞬间冻结的上下文快照（票 2.4 / design §D3）。 */
  snapshot?: ContextSnapshot | null;
  /** 结构化引用（票 2.8）；仅在 assistant 消息上有值。 */
  citations?: AgentCitation[];
  warnings?: string[];
  /** 显式技能调用标注（票 2.2 / A-4.2）：仅技能回合有值。 */
  skill?: AgentSkillRef | null;
}

/** 显式技能调用引用（票 2.2 / 与 Rust `ExplicitSkillRef` 同形，camelCase）。 */
export interface AgentSkillRef {
  pluginId: string;
  pluginName: string;
  name: string;
  permissions: string[];
}

export interface AiSnapshotInfo {
  name: string;
  time: Date | null;
}

/**
 * 右侧 Agent 边栏的会话（design §D7）：每个会话独立持有一份对话，
 * 切换会话不共享上下文。`messages` 是会话内的唯一对话真相。
 */
export interface AgentSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: AiEntryMessage[];
  /** 发起时冻结的上下文快照（票 2.4 / design §D7）。 */
  context?: ContextSnapshot | null;
}

/** 显式附加浏览器页签上限（design D3 / A-2.2）。 */
export const MAX_ATTACHED_BROWSER_TABS = 5;

export interface BrowserTabSummary {
  tabId: string;
  title: string;
  url: string;
}

export interface BrowserTurnContext {
  browserTabs: BrowserTabSummary[];
  activeBrowserTabId: string | null;
  attachedBrowserTabIds: string[];
}

/** 回合浏览器上下文：当前页签取聚焦栏活动页签，附加集合只保留存活的浏览器页签（去重、排除当前、≤5）。 */
export function collectBrowserTurnContext(
  tabs: Record<string, Tab>,
  activeTabId: string | null,
  attachedIds: string[],
): BrowserTurnContext {
  const browserTabs: BrowserTabSummary[] = Object.values(tabs)
    .filter((t) => isBrowserKind(t.fileKind))
    .map((t) => ({
      tabId: t.id,
      title: t.browserState?.title || t.title,
      url: t.browserState?.url || "",
    }));
  const activeTab = activeTabId ? tabs[activeTabId] : undefined;
  const activeBrowserTabId =
    activeTab && isBrowserKind(activeTab.fileKind) ? activeTab.id : null;
  const alive = new Set(browserTabs.map((t) => t.tabId));
  const attachedBrowserTabIds: string[] = [];
  for (const raw of attachedIds) {
    const id = raw.trim();
    if (!id || id === activeBrowserTabId || !alive.has(id)) continue;
    if (attachedBrowserTabIds.includes(id)) continue;
    if (attachedBrowserTabIds.length >= MAX_ATTACHED_BROWSER_TABS) break;
    attachedBrowserTabIds.push(id);
  }
  return { browserTabs, activeBrowserTabId, attachedBrowserTabIds };
}

/** 浏览器任务单步日志（票 3.1 / design §D6，字段与 Rust camelCase 同形）。 */
export interface BrowserTaskStep {
  index: number;
  tool: string;
  tabId?: string;
  mode?: string;
  url?: string;
  title?: string;
  status: string;
  elapsedMs: number;
}

/** 浏览器任务记录（票 3.1）：落 `user-state/browser-tasks/<id>.json`。 */
export interface BrowserTaskRecord {
  id: string;
  title: string;
  sourceId?: string;
  goal: string;
  status: "running" | "paused" | "done" | "failed" | "cancelled";
  steps: BrowserTaskStep[];
  tabs: string[];
  evidenceRefs: string[];
  createdAt: string;
  updatedAt: string;
}

/** 待确认浏览器动作的字段摘要（type 动作的「将发送字段」）。 */
export interface BrowserPendingActionField {
  selector: string;
  fieldType: string;
  summary: string;
}

/** 待确认浏览器动作记录（票 2.1 / 2.2）：落 `user-state/browser-actions/<id>.json`。 */
export interface BrowserPendingAction {
  id: string;
  turnId: string;
  action: string;
  tabId?: string;
  pageUrl?: string;
  selector?: string;
  targetText?: string;
  targetUrl?: string;
  payloadSummary: string;
  fields?: BrowserPendingActionField[];
  text?: string;
  url?: string;
  suggestedName?: string;
  status: "pending" | "confirmed" | "rejected" | "failed";
  createdAt?: string;
  updatedAt?: string;
  decidedAt?: string;
  result?: unknown;
}

/** 任务状态中文标签（面板展示）。 */
export function browserTaskStatusLabel(status: string): string {
  switch (status) {
    case "running":
      return "运行中";
    case "paused":
      return "已暂停";
    case "done":
      return "已完成";
    case "failed":
      return "失败";
    case "cancelled":
      return "已取消";
    default:
      return status;
  }
}

/** 会话 id 安全 slug：仅 `[A-Za-z0-9._-]`，且不含 `.` / `..` / 路径分隔。 */
export const SESSION_ID_RE = /^[A-Za-z0-9._-]+$/;

export function isSafeSessionId(id: string): boolean {
  return (
    SESSION_ID_RE.test(id) &&
    id !== "." &&
    id !== ".." &&
    !id.includes("/") &&
    !id.includes("\\")
  );
}

/**
 * 待确认的改动。`summary` 是人话描述（预设改动确定可知；自由对话暂为空，
 * 由确认卡给出一句通用说明）。
 */
export interface AiPendingConfirm {
  text: string;
  kind: string;
  summary: string;
}

const UNDO_VISIBLE_MS = 3000;
const SNAPSHOT_LIMIT = 10;

/**
 * session-silent 密度下本会话已确认过的改动类别。同类第二次起静默执行。
 * 模块级、不持久化；只由 `__resetAiSession`（测试/整体重置）清空。
 */
const seenKinds = new Set<string>();

let loadSessionsInFlight: Promise<void> | null = null;

/**
 * `agent_turn_progress` 监听（模块级单例）：只在 Tauri 环境注册一次，
 * 事件到达时投影到 store；非本回合的事件直接忽略。
 */
let progressListenerInFlight: Promise<UnlistenFnLike> | null = null;
type UnlistenFnLike = () => void;

/** 测试钩子：最近一次注册的进度回调（供 vitest 触发事件）。 */
export let progressHandlerForTest:
  ((event: { payload: Record<string, unknown> }) => void) | null = null;

function applyProgressEvent(event: { payload: Record<string, unknown> }): void {
  const payload = event.payload ?? {};
  const store = useAiEntryStore.getState();
  if (!store.turnId || payload.turnId !== store.turnId) return;
  store.setTurnProgress({
    phase: typeof payload.phase === "string" ? payload.phase : "",
    toolName:
      typeof payload.toolName === "string" ? payload.toolName : undefined,
    callIndex:
      typeof payload.callIndex === "number" ? payload.callIndex : undefined,
    elapsedMs:
      typeof payload.elapsedMs === "number" ? payload.elapsedMs : undefined,
  });
}

async function ensureProgressListener(): Promise<void> {
  if (!isTauriEnv()) return;
  if (progressListenerInFlight) return;
  progressHandlerForTest = applyProgressEvent;
  progressListenerInFlight = (async () => {
    try {
      const unlisten = await listen<Record<string, unknown>>(
        "agent_turn_progress",
        applyProgressEvent,
      );
      return unlisten;
    } catch {
      return () => {};
    }
  })();
  await progressListenerInFlight;
}

/** 测试与整仓重置用：清空「本会话已确认类别」。 */
export function __resetAiSession(): void {
  seenKinds.clear();
  loadSessionsInFlight = null;
  progressListenerInFlight = null;
  progressHandlerForTest = null;
  useAiEntryStore.setState({
    attachedBrowserTabIds: [],
    browserTasks: [],
    pendingBrowserActions: [],
    pendingSkill: null,
  });
}

export function parseSnapshotTime(name: string): Date | null {
  const m = /^settings-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(
    name,
  );
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatSnapshotTime(name: string): string {
  const d = parseSnapshotTime(name);
  if (!d) return name;
  const pad = (n: number) => String(n).padStart(2, "0");
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (sameDay(d, today)) return `今天 ${hm}`;
  if (sameDay(d, yesterday)) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** 只保留与 after 不同的字段；供 executeViewChange 应用最小补丁。 */
export function diffViewSpec(
  before: ViewSpec,
  after: ViewSpec,
): Partial<ViewSpec> {
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(after) as Array<keyof ViewSpec>) {
    if (before[key] !== after[key]) patch[key] = after[key];
  }
  return patch as Partial<ViewSpec>;
}

export interface AgentCitation {
  evidenceId: string;
  sourceRef: {
    sourceId: string;
    docKey: string;
    kind: string;
    title: string;
    locator: {
      unitId?: string;
      sheet?: string;
      range?: string;
      headingPath?: string[];
      slide?: number;
      shapeId?: string;
    };
    quote: string;
    revision: string;
    capturedAt: string;
  };
}

export interface AgentToolCallSummary {
  name: string;
  argsSummary: string;
  durationMs: number;
  resultBytes: number;
  truncated: boolean;
}

export interface AgentReply {
  text: string;
  turns: number;
  toolCalls: AgentToolCallSummary[];
  citations: AgentCitation[];
  warnings: string[];
  turnId: string;
}

/** 回合进度（`agent_turn_progress` 事件投影）。 */
export interface AgentTurnProgress {
  phase: string;
  toolName?: string;
  callIndex?: number;
  elapsedMs?: number;
}

interface AiEntryState {
  // 既有：对话与撤销状态（input/submitting/undo 为全局瞬时态；messages 已下沉到会话）
  overlayOpen: boolean;
  input: string;
  submitting: boolean;
  runningSessionId: string | null;
  turnId: string | null;
  turnProgress: AgentTurnProgress | null;
  pendingConfirm: AiPendingConfirm | null;
  undoVisible: boolean;
  undoTarget: string | null;
  undoPreConfig: unknown | null;
  undoPreSpec: ViewSpec | null;
  panelOpen: boolean;
  snapshots: AiSnapshotInfo[];
  snapshotsLoading: boolean;

  // 右侧 Agent 边栏宿主
  agentSidebarOpen: boolean;
  activeSessionId: string;
  sessions: Record<string, AgentSession>;
  evidenceCards: EvidenceCard[];
  evidenceLoading: boolean;
  suggestions: SuggestionRecord[];
  browserTasks: BrowserTaskRecord[];
  browserTasksLoading: boolean;
  pendingBrowserActions: BrowserPendingAction[];

  /** 显式附加的浏览器页签 id（仅内存态，不持久化；上限 5）。 */
  attachedBrowserTabIds: string[];
  attachBrowserTab: (tabId: string) => { ok: boolean; reason?: string };
  detachBrowserTab: (tabId: string) => void;
  clearAttachedBrowserTabs: () => void;
  pruneAttachedBrowserTabs: (validTabIds: string[]) => void;

  openOverlay: () => void;
  closeOverlay: () => void;
  toggleOverlay: () => void;
  setInput: (value: string) => void;
  /** 当前待发送的显式技能（票 2.2 / A-4.2）；null 表示普通回合。 */
  pendingSkill: AgentSkillRef | null;
  setPendingSkill: (skill: AgentSkillRef | null) => void;
  requestSubmit: (text: string, kind?: string) => void;
  confirmPendingSubmit: () => void;
  cancelPendingSubmit: () => void;
  cancelTurn: () => void;
  executeViewChange: (
    patch: Partial<ViewSpec>,
    kind: string,
    summary: string,
  ) => void;
  requestApplyPreset: (id: string) => void;
  runUndo: () => Promise<void>;
  openPanel: () => void;
  closePanel: () => void;
  loadSnapshots: () => Promise<void>;
  restoreSnapshot: (name: string) => Promise<void>;
  reshowUndo: () => void;
  undoFadeLater: () => void;

  toggleAgentSidebar: () => void;
  openAgentSidebar: () => void;
  closeAgentSidebar: () => void;

  // 多会话（design §D7）
  createSession: () => void;
  switchSession: (id: string) => void;
  renameSession: (id: string, title: string) => void;
  deleteSession: (id: string) => void;
  loadSessions: () => Promise<void>;
  continueInSidebar: () => void;
  setTurnProgress: (progress: AgentTurnProgress | null) => void;

  // 证据卡（票 2.4）
  loadEvidenceCards: () => Promise<void>;
  saveEvidenceCard: (unit: EvidenceUnit | EvidenceCard) => Promise<void>;
  deleteEvidenceCard: (id: string) => Promise<void>;
  // 浏览器任务（票 3.1 / 3.3）
  loadBrowserTasks: () => Promise<void>;
  cancelBrowserTask: (id: string) => Promise<void>;
  pauseBrowserTask: (id: string) => Promise<void>;
  resumeBrowserTask: (id: string) => Promise<void>;
  // 浏览器动作待确认队列（票 2.2）
  loadBrowserActions: () => Promise<void>;
  confirmBrowserAction: (id: string, destination?: string) => Promise<void>;
  rejectBrowserAction: (id: string) => Promise<void>;
  captureSnapshot: () => ContextSnapshot | null;
  loadSuggestions: () => Promise<void>;
  rejectSuggestion: (turnId: string, hunkId?: string) => Promise<void>;
  acceptSuggestion: (
    turnId: string,
    hunkId?: string,
  ) => Promise<{ kind: "accepted" | "stale" | "targetClosed" | "noop" }>;
}

/** 活动会话的消息（组件与测试的唯一读取口径）。 */
export function selectActiveSessionMessages(s: AiEntryState): AiEntryMessage[] {
  return s.sessions[s.activeSessionId]?.messages ?? [];
}

/** 活动会话（不存在时回落空会话，供标题等只读展示）。 */
export function selectActiveSession(s: AiEntryState): AgentSession | null {
  return s.sessions[s.activeSessionId] ?? null;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** 快照路由用：按 panelId 取该格当前页签（无 active-view 回退）。 */
function tabForSnapshot(snapshot: ContextSnapshot) {
  const state = useStore.getState();
  const leaf = findLeaf(state.paneRoot, snapshot.panelId);
  const tabId = leaf?.activeTabId ?? snapshot.tabId;
  return state.tabs[tabId];
}

function makeSession(id: string, title = "新对话"): AgentSession {
  const at = nowIso();
  return { id, title, createdAt: at, updatedAt: at, messages: [] };
}

let _sessionCounter = 0;
function nextSessionId(): string {
  _sessionCounter += 1;
  return `s-${Date.now().toString(36)}-${_sessionCounter}`;
}

let _idCounter = 0;
function nextId(): string {
  _idCounter += 1;
  return `ai-${Date.now()}-${_idCounter}`;
}

function newTurnId(): string {
  const cryptoObj =
    typeof globalThis !== "undefined"
      ? (globalThis.crypto as Crypto | undefined)
      : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  return `turn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

let undoTimer: ReturnType<typeof setTimeout> | null = null;
function clearUndoTimer(): void {
  if (undoTimer) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
}

/** 预设待确认时保存其最小补丁；自由对话路径为 null。 */
let pendingViewPatch: Partial<ViewSpec> | null = null;

/**
 * 确认密度判定：
 * - always：永远弹确认卡；
 * - never：从不弹，立即执行；
 * - session-silent（默认）：本会话该类别首次弹，其后静默。
 */
function shouldConfirm(kind: string): boolean {
  const density =
    useEditorStore.getState().config.aiConfirmDensity ?? "session-silent";
  if (density === "always") return true;
  if (density === "never") return false;
  return !seenKinds.has(kind);
}

export const useAiEntryStore = create<AiEntryState>()((set, get) => {
  /**
   * 把消息追加进指定会话（缺省为活动会话）；同时 best-effort 落盘
   * （非 Tauri 环境跳过）。异步回合须显式带上发起时的 sessionId，
   * 防止用户切到别的会话后回复串进当前会话。
   */
  function appendMessage(
    message: AiEntryMessage,
    sessionId: string = get().activeSessionId,
  ): void {
    const { sessions } = get();
    const session = sessions[sessionId];
    if (!session) return;
    const next: AgentSession = {
      ...session,
      updatedAt: nowIso(),
      messages: [...session.messages, message],
    };
    set({ sessions: { ...sessions, [sessionId]: next } });
    persistSession(next);
  }

  function persistSession(session: AgentSession): void {
    if (!isTauriEnv()) return;
    void invoke("sessions_save", { session }).catch(() => {
      // 落盘失败不打断对话，也不刷控制台。
    });
  }

  function submitCore(text: string): void {
    const trimmed = text.trim();
    if (!trimmed || get().submitting) return;
    const sessionId = get().activeSessionId;
    const turnId = newTurnId();
    const snapshot = get().captureSnapshot();
    const skill = get().pendingSkill;
    set({
      input: "",
      submitting: true,
      runningSessionId: sessionId,
      turnId,
      turnProgress: { phase: "prepare" },
      pendingSkill: null,
    });
    appendMessage(
      { id: nextId(), role: "user", content: trimmed, snapshot },
      sessionId,
    );
    {
      const { sessions } = get();
      const session = sessions[sessionId];
      if (session) {
        const next: AgentSession = { ...session, context: snapshot };
        set({ sessions: { ...sessions, [sessionId]: next } });
        persistSession(next);
      }
    }
    void ensureProgressListener();

    if (!isTauriEnv()) {
      set({
        submitting: false,
        runningSessionId: null,
        turnId: null,
        turnProgress: null,
      });
      appendMessage(
        {
          id: nextId(),
          role: "assistant",
          content: "AI 功能需要在桌面版中使用。",
          isError: true,
        },
        sessionId,
      );
      return;
    }

    const snapshotTab = snapshot ? tabForSnapshot(snapshot) : undefined;
    const hasSelection =
      snapshot !== null && snapshot.selection.to > snapshot.selection.from;
    // 已存页面证据卡并入本轮证据包（票 2.3 / design D5）：即使无快照（浏览器
    // 页签场景）也要带上已存卡，故 base 为空数组时也走合并。
    const snapshotUnits = snapshot
      ? buildEvidencePack({
          sourceRef: snapshotSourceRef(snapshot, snapshotTab),
          selection: hasSelection
            ? {
                from: snapshot.selection.from,
                to: snapshot.selection.to,
                text: snapshot.beforeText,
              }
            : null,
          docText: snapshot.beforeText,
        }).units
      : [];
    const evidenceUnits = mergeSavedEvidenceCards(
      snapshotUnits,
      get().evidenceCards,
      useStore.getState().currentSourceId,
    );
    const handleId = snapshotTab?.documentHandle?.id;
    const turnStore = useStore.getState();
    const turnLeaf = findLeaf(turnStore.paneRoot, turnStore.focusedPaneId);
    const browserTurn = collectBrowserTurnContext(
      turnStore.tabs,
      turnLeaf?.activeTabId ?? null,
      get().attachedBrowserTabIds,
    );

    void (async () => {
      try {
        const before = await invoke<string[]>("list_config_snapshots");
        const preConfig = await invoke("load_config");
        const beforeSnapshot =
          before.length > 0 ? before[before.length - 1] : null;

        const currentSourceId = useStore.getState().currentSourceId;
        const reply = await invoke<AgentReply>("run_agent_turn", {
          messages: [{ role: "user", content: trimmed }],
          turnId,
          ...(evidenceUnits.length > 0 ? { evidence: evidenceUnits } : {}),
          ...(handleId ? { handleId } : {}),
          ...(snapshot
            ? { panelId: snapshot.panelId, tabId: snapshot.tabId }
            : {}),
          ...(currentSourceId === "all"
            ? { allSources: true }
            : currentSourceId
              ? { sourceId: currentSourceId }
              : {}),
          browserTabs: browserTurn.browserTabs,
          activeBrowserTabId: browserTurn.activeBrowserTabId,
          attachedBrowserTabIds: browserTurn.attachedBrowserTabIds,
          ...(skill
            ? {
                explicitSkill: {
                  pluginId: skill.pluginId,
                  name: skill.name,
                },
              }
            : {}),
        });
        const after = await invoke<string[]>("list_config_snapshots");
        const changed = after.length > before.length;
        // bug #1484：AI 写类工具落盘可能撞上前端保存的 echo 窗口被整包丢弃，
        // 只要本回合调用过写工具就 force 重载（越过窗口，不打断编辑器内容）。
        // 但 tool_calls 含失败调用（Rust 侧无条件记名），写失败时磁盘未变、
        // changed 为 false——此时只重载，不进撤销分支（否则撤销指向同一份配置）。
        const wrote = (reply.toolCalls ?? []).some((c) =>
          WRITE_TOOLS.has(c.name),
        );
        const shapeTouched = (reply.toolCalls ?? []).some((c) =>
          c.name.startsWith("shape_library_"),
        );

        if (wrote) reloadAppConfig(true);
        if (shapeTouched) notifyShapeLibraryChanged();

        if (changed) {
          set({
            undoTarget: beforeSnapshot,
            undoPreConfig: preConfig,
            undoPreSpec: null,
            undoVisible: true,
          });
          clearUndoTimer();
          undoTimer = setTimeout(
            () => set({ undoVisible: false }),
            UNDO_VISIBLE_MS,
          );
        }

        set({
          submitting: false,
          runningSessionId: null,
          turnId: null,
          turnProgress: null,
        });
        appendMessage(
          {
            id: nextId(),
            role: "assistant",
            content: reply.text || "已完成。",
            changed,
            citations: reply.citations ?? [],
            warnings: reply.warnings ?? [],
            skill,
          },
          sessionId,
        );
        void get().loadSuggestions();
        void get().loadBrowserTasks();
        void get().loadBrowserActions();
      } catch (err) {
        set({
          submitting: false,
          runningSessionId: null,
          turnId: null,
          turnProgress: null,
        });
        appendMessage(
          {
            id: nextId(),
            role: "assistant",
            content: humanizeAgentError(err),
            isError: true,
          },
          sessionId,
        );
        void get().loadBrowserTasks();
        void get().loadBrowserActions();
      }
    })();
  }

  return {
    overlayOpen: false,
    input: "",
    pendingSkill: null,
    submitting: false,
    runningSessionId: null,
    turnId: null,
    turnProgress: null,
    pendingConfirm: null,
    undoVisible: false,
    undoTarget: null,
    undoPreConfig: null,
    undoPreSpec: null,
    panelOpen: false,
    snapshots: [],
    snapshotsLoading: false,
    agentSidebarOpen: false,
    activeSessionId: "default",
    sessions: { default: makeSession("default") },
    evidenceCards: [],
    evidenceLoading: false,
    suggestions: [],
    browserTasks: [],
    browserTasksLoading: false,
    pendingBrowserActions: [],
    attachedBrowserTabIds: [],

    attachBrowserTab: (tabId) => {
      const id = tabId.trim();
      if (!id) return { ok: false, reason: "无效的浏览器页签" };
      const state = useStore.getState();
      const leaf = findLeaf(state.paneRoot, state.focusedPaneId);
      const activeTab = leaf?.activeTabId
        ? state.tabs[leaf.activeTabId]
        : undefined;
      if (
        activeTab &&
        isBrowserKind(activeTab.fileKind) &&
        activeTab.id === id
      ) {
        return { ok: false, reason: "当前页签无需附加" };
      }
      const attached = get().attachedBrowserTabIds;
      if (attached.includes(id)) return { ok: true };
      if (attached.length >= MAX_ATTACHED_BROWSER_TABS) {
        return {
          ok: false,
          reason: `最多附加 ${MAX_ATTACHED_BROWSER_TABS} 个浏览器页签`,
        };
      }
      set({ attachedBrowserTabIds: [...attached, id] });
      return { ok: true };
    },

    detachBrowserTab: (tabId) => {
      set((s) => ({
        attachedBrowserTabIds: s.attachedBrowserTabIds.filter(
          (id) => id !== tabId,
        ),
      }));
    },

    clearAttachedBrowserTabs: () => set({ attachedBrowserTabIds: [] }),

    pruneAttachedBrowserTabs: (validTabIds) => {
      const valid = new Set(validTabIds);
      const attached = get().attachedBrowserTabIds;
      const next = attached.filter((id) => valid.has(id));
      if (next.length !== attached.length) {
        set({ attachedBrowserTabIds: next });
      }
    },

    captureSnapshot: () => {
      const state = useStore.getState();
      const panelId = state.focusedPaneId;
      const leaf = findLeaf(state.paneRoot, panelId);
      const tabId = leaf?.activeTabId ?? null;
      const tab = tabId ? state.tabs[tabId] : undefined;
      return captureContextSnapshot({
        panelId,
        tab,
        domSelectionText: readDomSelectionText(),
      });
    },

    loadEvidenceCards: () => {
      if (!isTauriEnv()) {
        set({ evidenceCards: [], evidenceLoading: false });
        return Promise.resolve();
      }
      set({ evidenceLoading: true });
      return Promise.resolve(invoke<EvidenceCard[]>("evidence_list"))
        .then((list) => {
          set({
            evidenceCards: Array.isArray(list) ? list : [],
            evidenceLoading: false,
          });
        })
        .catch(() => set({ evidenceLoading: false }));
    },

    saveEvidenceCard: async (unit) => {
      const card = "capturedAt" in unit ? unit : toEvidenceCard(unit);
      if (isTauriEnv()) {
        await invoke("evidence_save", { unit: card });
      }
      await get().loadEvidenceCards();
    },

    deleteEvidenceCard: async (id) => {
      if (isTauriEnv()) {
        await invoke("evidence_delete", { id });
      }
      await get().loadEvidenceCards();
    },

    loadSuggestions: () => {
      if (!isTauriEnv()) {
        set({ suggestions: [] });
        return Promise.resolve();
      }
      return Promise.resolve(invoke<SuggestionRecord[]>("suggestions_list"))
        .then((list) => {
          set({ suggestions: Array.isArray(list) ? list : [] });
        })
        .catch(() => {});
    },

    loadBrowserTasks: () => {
      if (!isTauriEnv()) {
        set({ browserTasks: [], browserTasksLoading: false });
        return Promise.resolve();
      }
      set({ browserTasksLoading: true });
      return Promise.resolve(invoke<BrowserTaskRecord[]>("browser_task_list"))
        .then((list) => {
          set({
            browserTasks: Array.isArray(list) ? list : [],
            browserTasksLoading: false,
          });
        })
        .catch(() => set({ browserTasksLoading: false }));
    },

    cancelBrowserTask: async (id) => {
      if (!isTauriEnv()) return;
      await invoke("browser_task_cancel", { id }).catch(() => {
        // 取消失败不打断界面；下次刷新仍以磁盘状态为准。
      });
      await get().loadBrowserTasks();
    },

    pauseBrowserTask: async (id) => {
      if (!isTauriEnv()) return;
      await invoke("browser_task_pause", { id }).catch(() => {
        // 暂停失败不打断界面；下次刷新仍以磁盘状态为准。
      });
      await get().loadBrowserTasks();
    },

    resumeBrowserTask: async (id) => {
      if (!isTauriEnv()) return;
      await invoke("browser_task_resume", { id }).catch(() => {
        // 继续失败（如已终态）不打断界面；下次刷新仍以磁盘状态为准。
      });
      await get().loadBrowserTasks();
    },

    loadBrowserActions: () => {
      if (!isTauriEnv()) {
        set({ pendingBrowserActions: [] });
        return Promise.resolve();
      }
      return Promise.resolve(
        invoke<BrowserPendingAction[]>("browser_pending_action_list"),
      )
        .then((list) => {
          set({
            pendingBrowserActions: Array.isArray(list) ? list : [],
          });
        })
        .catch(() => {});
    },

    confirmBrowserAction: async (id, destination) => {
      if (!isTauriEnv()) return;
      await invoke("browser_pending_action_confirm", {
        id,
        ...(destination ? { destination } : {}),
      }).catch(() => {
        // 确认失败不打断界面；重新拉取磁盘状态（可能已被处理 / 失败）。
      });
      await get().loadBrowserActions();
    },

    rejectBrowserAction: async (id) => {
      if (!isTauriEnv()) return;
      await invoke("browser_pending_action_reject", { id }).catch(() => {});
      await get().loadBrowserActions();
    },

    rejectSuggestion: async (turnId, hunkId) => {
      if (isTauriEnv()) {
        await invoke("suggestion_reject", {
          turnId,
          ...(hunkId ? { hunkId } : {}),
        });
      }
      await get().loadSuggestions();
    },

    acceptSuggestion: async (turnId, hunkId) => {
      const rec = get().suggestions.find((s) => s.turnId === turnId);
      if (!rec) return { kind: "noop" };
      const hunks =
        rec.hunks && rec.hunks.length > 0
          ? rec.hunks
          : [
              {
                id: rec.id,
                anchor: rec.anchor,
                beforeText: rec.beforeText,
                afterText: rec.afterText,
                status: rec.status,
              },
            ];
      const targets = hunks.filter(
        (h) => h.status === "pending" && (!hunkId || h.id === hunkId),
      );
      if (targets.length === 0) return { kind: "noop" };

      const panelId = rec.panelId ?? "";
      const tabId = rec.tabId ?? "";
      const store = useStore.getState();
      const leaf = panelId ? findLeaf(store.paneRoot, panelId) : null;
      const view = panelId ? getEditorView(panelId) : null;
      if (!view || !panelId || (tabId && leaf?.activeTabId !== tabId)) {
        return { kind: "targetClosed" };
      }

      const live = view.state.doc.toString();
      const locate = (h: { anchor?: unknown; beforeText: string }): number => {
        const anchor = (h.anchor ?? rec.anchor) as
          { kind?: string; from?: unknown; to?: unknown } | undefined;
        const hasRange =
          anchor &&
          typeof anchor.from === "number" &&
          typeof anchor.to === "number" &&
          anchor.from >= 0 &&
          anchor.to >= anchor.from &&
          anchor.to <= live.length;
        if (hasRange) {
          const from = anchor.from as number;
          const to = anchor.to as number;
          return live.slice(from, to) === h.beforeText ? from : -1;
        }
        const first = live.indexOf(h.beforeText);
        if (first < 0) return -1;
        return live.indexOf(h.beforeText, first + 1) < 0 ? first : -1;
      };
      const located = targets.map((h) => ({ h, from: locate(h) }));
      if (located.some((x) => x.from < 0)) {
        if (isTauriEnv()) {
          await invoke("suggestion_stale", {
            turnId,
            ...(hunkId ? { hunkId } : {}),
            reason: "anchor_mismatch",
          }).catch(() => {});
        }
        await get().loadSuggestions();
        return { kind: "stale" };
      }

      if (!isTauriEnv()) return { kind: "noop" };
      const ordered = [...located].sort((a, b) => b.from - a.from);
      for (const item of ordered) {
        const { h, from } = item;
        const to = from + h.beforeText.length;
        view.dispatch({
          changes: { from, to, insert: h.afterText },
          userEvent: "input.suggest",
        });
        await invoke("suggestion_accept", {
          turnId,
          ...(hunkId || hunks.length > 1 ? { hunkId: h.id } : {}),
          undoRecord: {
            from,
            to,
            beforeText: h.beforeText,
            afterText: h.afterText,
            opId: `sug-${turnId}-${h.id}`,
          },
        }).catch(() => {});
      }
      view.focus();
      await get().loadSuggestions();
      return { kind: "accepted" };
    },

    openOverlay: () => set({ overlayOpen: true }),
    closeOverlay: () =>
      set({ overlayOpen: false, input: "", pendingConfirm: null }),
    toggleOverlay: () =>
      set((s) => ({
        overlayOpen: !s.overlayOpen,
        input: s.overlayOpen ? "" : s.input,
        pendingConfirm: null,
      })),

    setInput: (value) => set({ input: value }),

    setPendingSkill: (skill) => set({ pendingSkill: skill }),

    requestSubmit: (text, kind = "view") => {
      const trimmed = text.trim();
      if (!trimmed || get().submitting) return;
      if (shouldConfirm(kind)) {
        pendingViewPatch = null;
        set({ pendingConfirm: { text: trimmed, kind, summary: "" } });
        return;
      }
      submitCore(trimmed);
    },

    confirmPendingSubmit: () => {
      const pending = get().pendingConfirm;
      if (!pending) return;
      set({ pendingConfirm: null });
      seenKinds.add(pending.kind);
      const patch = pendingViewPatch;
      pendingViewPatch = null;
      if (patch) {
        get().executeViewChange(patch, pending.kind, pending.summary);
        return;
      }
      submitCore(pending.text);
    },

    // 取消确认时一并清技能标注（票 2.2 / nit #9）：否则「选技能 → 提交需确认的
    // 指令 → 取消」会让 `pendingSkill` 残留，下一回合意外带上该技能。
    cancelPendingSubmit: () => {
      pendingViewPatch = null;
      set({ pendingConfirm: null, pendingSkill: null });
    },

    cancelTurn: () => {
      const { turnId, submitting } = get();
      if (!submitting || !turnId) return;
      void invoke("agent_cancel", { turnId }).catch(() => {
        // 取消请求失败不打断界面；后端回合仍会自然结束。
      });
    },

    setTurnProgress: (progress) => set({ turnProgress: progress }),

    executeViewChange: (patch, kind, summary) => {
      const preSpec = useStore.getState().captureViewSpec();
      const nextSpec = applySpec(preSpec, patch);
      seenKinds.add(kind);
      if (viewSpecEquals(preSpec, nextSpec)) {
        appendMessage({
          id: nextId(),
          role: "assistant",
          content: summary || "没有需要调整的地方。",
          changed: false,
        });
        return;
      }
      useStore.getState().applyViewSpec(patch);
      set({
        undoPreSpec: preSpec,
        undoTarget: null,
        undoPreConfig: null,
        undoVisible: true,
      });
      appendMessage({
        id: nextId(),
        role: "assistant",
        content: summary || "已调整视图。",
        changed: true,
      });
      clearUndoTimer();
      undoTimer = setTimeout(
        () => set({ undoVisible: false }),
        UNDO_VISIBLE_MS,
      );
      void saveAppConfig();
    },

    requestApplyPreset: (id) => {
      const preset = presetById(id);
      if (!preset) return;
      const before = useStore.getState().captureViewSpec();
      const after = preset.apply(before);
      const summary = humanizeChange(before, after);
      const patch = diffViewSpec(before, after);
      const kind = "view";
      if (shouldConfirm(kind)) {
        pendingViewPatch = patch;
        set({
          pendingConfirm: {
            text: `预设：${preset.label}`,
            kind,
            summary,
          },
        });
        return;
      }
      pendingViewPatch = null;
      get().executeViewChange(patch, kind, summary);
    },

    runUndo: async () => {
      const { undoTarget, undoPreConfig, undoPreSpec } = get();
      if (!undoTarget && !undoPreConfig && !undoPreSpec) return;
      clearUndoTimer();
      set({
        undoVisible: false,
        undoTarget: null,
        undoPreConfig: null,
        undoPreSpec: null,
      });
      try {
        if (undoTarget) {
          await invoke("restore_config_snapshot", { name: undoTarget });
          reloadAppConfig(true);
        } else if (undoPreConfig) {
          await invoke("save_config", { config: undoPreConfig });
          reloadAppConfig(true);
        }
        if (undoPreSpec) {
          // 同步还原视图规格；reloadAppConfig 为 fire-and-forget，且缺字段不覆盖
          useStore.getState().setViewSpec(undoPreSpec);
          void saveAppConfig();
        }
        appendMessage({
          id: nextId(),
          role: "assistant",
          content:
            undoTarget || undoPreSpec ? "已恢复到改动前。" : "已恢复默认。",
        });
      } catch (err) {
        appendMessage({
          id: nextId(),
          role: "assistant",
          content: humanizeAgentError(err),
          isError: true,
        });
      }
    },

    openPanel: () => {
      set({ panelOpen: true });
      void get().loadSnapshots();
    },
    closePanel: () => set({ panelOpen: false }),

    loadSnapshots: async () => {
      set({ snapshotsLoading: true });
      try {
        const names = await invoke<string[]>("list_config_snapshots");
        const infos = names
          .slice(-SNAPSHOT_LIMIT)
          .reverse()
          .map((name) => ({ name, time: parseSnapshotTime(name) }));
        set({ snapshots: infos, snapshotsLoading: false });
      } catch {
        set({ snapshotsLoading: false });
      }
    },

    restoreSnapshot: async (name) => {
      try {
        await invoke("restore_config_snapshot", { name });
        reloadAppConfig(true);
        await get().loadSnapshots();
        appendMessage({
          id: nextId(),
          role: "assistant",
          content: "已恢复到选中的历史状态。",
        });
      } catch (err) {
        appendMessage({
          id: nextId(),
          role: "assistant",
          content: humanizeAgentError(err),
          isError: true,
        });
      }
    },

    reshowUndo: () => {
      if (!get().undoTarget && !get().undoPreConfig && !get().undoPreSpec)
        return;
      clearUndoTimer();
      set({ undoVisible: true });
    },
    undoFadeLater: () => {
      if (!get().undoVisible) return;
      clearUndoTimer();
      undoTimer = setTimeout(
        () => set({ undoVisible: false }),
        UNDO_VISIBLE_MS,
      );
    },

    toggleAgentSidebar: () => {
      const next = !get().agentSidebarOpen;
      set({ agentSidebarOpen: next });
      if (next) {
        void get().loadEvidenceCards();
        void get().loadSuggestions();
        void get().loadBrowserTasks();
      }
    },
    openAgentSidebar: () => {
      set({ agentSidebarOpen: true });
      void get().loadEvidenceCards();
      void get().loadSuggestions();
      void get().loadBrowserTasks();
    },
    closeAgentSidebar: () => set({ agentSidebarOpen: false }),

    createSession: () => {
      const id = nextSessionId();
      const session = makeSession(id);
      pendingViewPatch = null;
      set((s) => ({
        sessions: { ...s.sessions, [id]: session },
        activeSessionId: id,
        pendingConfirm: null,
      }));
      persistSession(session);
    },

    switchSession: (id) => {
      if (!get().sessions[id]) return;
      pendingViewPatch = null;
      set({ activeSessionId: id, pendingConfirm: null });
    },

    renameSession: (id, title) => {
      const trimmed = title.trim();
      const session = get().sessions[id];
      if (!session || !trimmed || session.title === trimmed) return;
      const next: AgentSession = {
        ...session,
        title: trimmed,
        updatedAt: nowIso(),
      };
      set((s) => ({ sessions: { ...s.sessions, [id]: next } }));
      persistSession(next);
    },

    deleteSession: (id) => {
      const { sessions, activeSessionId } = get();
      if (!sessions[id]) return;
      const remaining = { ...sessions };
      delete remaining[id];
      if (isTauriEnv()) {
        invoke("sessions_delete", { id }).catch(() => {
          // 删除失败不打断界面；下次启动仍会读到该会话。
        });
      }
      if (Object.keys(remaining).length === 0) {
        const fresh = makeSession(nextSessionId());
        pendingViewPatch = null;
        set({
          sessions: { [fresh.id]: fresh },
          activeSessionId: fresh.id,
          pendingConfirm: null,
        });
        persistSession(fresh);
        return;
      }
      if (activeSessionId === id) {
        const latest = Object.values(remaining).sort((a, b) =>
          b.updatedAt.localeCompare(a.updatedAt),
        )[0];
        pendingViewPatch = null;
        set({
          sessions: remaining,
          activeSessionId: latest.id,
          pendingConfirm: null,
        });
        return;
      }
      set({ sessions: remaining });
    },

    loadSessions: () => {
      if (!isTauriEnv()) return Promise.resolve();
      if (loadSessionsInFlight) return loadSessionsInFlight;
      const run = (async () => {
        try {
          const list = await invoke<AgentSession[]>("sessions_list");
          const valid = Array.isArray(list)
            ? list.filter(
                (s) => s && isSafeSessionId(s.id) && Array.isArray(s.messages),
              )
            : [];
          if (valid.length === 0) {
            const fresh = makeSession("default");
            set({
              sessions: { default: fresh },
              activeSessionId: "default",
            });
            return;
          }
          const sessions: Record<string, AgentSession> = {};
          for (const s of valid) {
            const at = nowIso();
            sessions[s.id] = {
              id: s.id,
              title:
                typeof s.title === "string" && s.title ? s.title : "新对话",
              createdAt:
                typeof s.createdAt === "string" && s.createdAt
                  ? s.createdAt
                  : at,
              updatedAt:
                typeof s.updatedAt === "string" && s.updatedAt
                  ? s.updatedAt
                  : at,
              messages: s.messages,
              ...(s.context && typeof s.context === "object"
                ? { context: s.context }
                : {}),
            };
          }
          const active = Object.values(sessions).sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt),
          )[0].id;
          set({ sessions, activeSessionId: active });
        } catch {
          // 读取失败保持内存默认会话，不崩。
        }
      })().finally(() => {
        loadSessionsInFlight = null;
      });
      loadSessionsInFlight = run;
      return run;
    },

    continueInSidebar: () => {
      set({ overlayOpen: false, input: "", agentSidebarOpen: true });
      void get().loadEvidenceCards();
      void get().loadSuggestions();
      void get().loadBrowserTasks();
    },
  };
});

// e2e 桥：与 `__biaoyue_store__` 同构（既有用例与技能回合共用此句柄）。
if (typeof window !== "undefined") {
  (window as unknown as Record<string, unknown>).__biaoyue_ai_store__ =
    useAiEntryStore;
}
