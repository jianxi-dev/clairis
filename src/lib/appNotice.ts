/* 应用级轻提示 store：模块级（与数据面 store 同构），不进 zustand。
 *
 * 用途单一：键位面消费端把「冲突被拒 / 非法键位整体回滚」这类诊断信号
 * 冒泡到 UI。告警文本去重（同一文本只通知一次），避免每次 keydown 重放
 * 同一张坏面时刷屏。
 */

import { useSyncExternalStore } from "react";

export interface AppNotice {
  text: string;
  /** 单调序号，供组件重置自动消失计时。 */
  seq: number;
}

let current: AppNotice | null = null;
let lastText: string | null = null;
let seq = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/**
 * 发出一条应用提示。相同文本重复调用被去重（不产生新通知、不重置计时），
 * 因此坏面每次 keydown 重放也不会刷屏。
 */
export function notifyApp(text: string): void {
  const trimmed = text.trim();
  if (trimmed === "") return;
  if (trimmed === lastText) return;
  lastText = trimmed;
  seq += 1;
  current = { text: trimmed, seq };
  emit();
}

/** 当前提示（无则 null）。供 hook 的 getSnapshot。 */
export function getAppNotice(): AppNotice | null {
  return current;
}

/** 清空当前提示（组件自动消失时调用；不影响去重记忆）。 */
export function clearAppNotice(): void {
  current = null;
  emit();
}

/** 测试隔离：清空提示与去重记忆。 */
export function resetAppNotice(): void {
  current = null;
  lastText = null;
  seq = 0;
  emit();
}

export function subscribeAppNotice(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 订阅提示变化的 React hook。 */
export function useAppNotice(): AppNotice | null {
  useSyncExternalStore(subscribeAppNotice, getAppNotice, getAppNotice);
  return current;
}
