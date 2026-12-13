/**
 * 浏览器初始页（BR-21，browser-batch7）：新建页签未配置默认主页时的应用内
 * 起始页——搜索框 + 常用站点（全局历史去重 top）+ 设置入口。纯 DOM 层，
 * 无子 webview；首次导航由父层 openOrNavigate 创建。
 */
import { useState, type FormEvent } from "react";
import {
  historyTopSites,
  searchUrl,
  type BrowserHistoryEntry,
} from "../lib/browserHost";
import Icon from "./Icon";
import FaviconImg from "./FaviconImg";

interface BrowserStartPageProps {
  /** 全局历史（父层已拉取；空则常用站点区隐藏）。 */
  history: BrowserHistoryEntry[];
  onNavigate: (url: string) => void;
  onOpenSettings: () => void;
}

export default function BrowserStartPage({
  history,
  onNavigate,
  onOpenSettings,
}: BrowserStartPageProps) {
  const [query, setQuery] = useState("");
  const topSites = historyTopSites(history);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    onNavigate(searchUrl(q));
  };

  return (
    <div
      data-testid="browser-start-page"
      className="flex h-full w-full flex-col items-center overflow-y-auto bg-[var(--app-bg)] px-6 pt-[12vh]"
    >
      {/* 设置入口 */}
      <button
        type="button"
        data-testid="browser-settings-btn"
        title="浏览器设置"
        aria-label="浏览器设置"
        onClick={onOpenSettings}
        className="absolute right-3 top-3 rounded p-1.5 text-[var(--app-chrome-rest)] hover:bg-[var(--app-sunken)] hover:text-[var(--app-chrome-hover)]"
      >
        <Icon name="settings" size={18} />
      </button>

      <form onSubmit={onSubmit} className="flex w-full max-w-[520px] items-center gap-2">
        <div className="flex flex-1 items-center gap-2 rounded-lg border border-[var(--app-border)] bg-[var(--app-sunken)] px-3 py-2">
          <Icon name="search" size={18} className="shrink-0 text-[var(--app-text-3)]" />
          <input
            data-testid="browser-start-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索或输入网址"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--app-text)] outline-none placeholder:text-[var(--app-text-3)]"
          />
        </div>
      </form>

      {topSites.length > 0 && (
        <div className="mt-10 w-full max-w-[560px]">
          <div className="mb-2 text-[12px] text-[var(--app-text-3)]">常用站点</div>
          <div className="grid grid-cols-4 gap-2">
            {topSites.map((site) => (
              <button
                key={site.url}
                type="button"
                data-testid="browser-start-site"
                onClick={() => onNavigate(site.url)}
                className="flex flex-col items-center gap-1.5 rounded-lg border border-[var(--app-border)] px-2 py-3 hover:bg-[var(--app-sunken)]"
              >
                <FaviconImg url={site.url} fallback="globe" size={18} />
                <span className="w-full truncate text-center text-[12px] text-[var(--app-text)]">
                  {site.title || site.url}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

