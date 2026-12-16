/**
 * 站点图标（BR-18）：Rust browser_favicon 拉取 + 落盘缓存，前端模块级
 * 二次缓存（按 host 归一键）+ 在途去重 + 失败态会话缓存（不再重复请求）。
 */
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useReducer } from "react";
import { isTauriEnv } from "../utils/tauri";

type FaviconState = { dataUrl: string } | "failed";
const cache = new Map<string, FaviconState>();
const inFlight = new Set<string>();
const subs = new Set<() => void>();

/** http(s) URL → host 归一缓存键（非 http(s) 返回 null，不发起请求）。 */
function faviconKey(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const u = new URL(url);
    return u.host.toLowerCase() || null;
  } catch {
    return null;
  }
}

function ensureLoad(url: string): void {
  const key = faviconKey(url);
  if (!key || !isTauriEnv()) return;
  if (cache.has(key) || inFlight.has(key)) return;
  inFlight.add(key);
  invoke<string | null>("browser_favicon", { url })
    .then((dataUrl) => {
      cache.set(key, dataUrl ? { dataUrl } : "failed");
      for (const fn of subs) fn();
    })
    .catch(() => {
      cache.set(key, "failed");
      for (const fn of subs) fn();
    })
    .finally(() => inFlight.delete(key));
}

/** 站点图标 hook：返回 dataUrl 或 null（失败/未到/无 URL，回落图标由调用方渲染）。 */
export function useFavicon(url: string | null | undefined): string | null {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!url) return;
    ensureLoad(url);
    const fn = () => bump();
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  }, [url]);
  if (!url) return null;
  const key = faviconKey(url);
  if (!key) return null;
  const state = cache.get(key);
  return state && state !== "failed" ? state.dataUrl : null;
}
