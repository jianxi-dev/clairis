import { useCallback, useEffect, useMemo, useState } from "react";
import {
  EMPTY_SHAPE_LIBRARY,
  addShapeLibraryItem,
  loadShapeLibrary,
  pickShapeLibrarySvg,
  removeShapeLibraryItem,
  restoreShapeLibrary,
  type ShapeLibraryBuiltin,
  type ShapeLibraryDoc,
  type ShapePalette,
} from "../lib/shapeLibrary";
import { isTauriEnv } from "../utils/tauri";

type BusyAction =
  | "add"
  | "pick"
  | "restore"
  | `remove:${string}`
  | `hide:${string}`
  | `unhide:${string}`;

const PALETTE_LABEL: Record<ShapePalette, string> = {
  logos: "网页徽标",
  icons: "网页图标",
};

export default function ShapeLibrarySettings() {
  const [library, setLibrary] = useState<ShapeLibraryDoc>(EMPTY_SHAPE_LIBRARY);
  const [builtins, setBuiltins] = useState<ShapeLibraryBuiltin[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState<BusyAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [id, setId] = useState("");
  const [palettes, setPalettes] = useState<ShapePalette[]>(["logos", "icons"]);
  const [svg, setSvg] = useState("");
  const [fileName, setFileName] = useState("");
  const [query, setQuery] = useState("");

  const applyLoad = useCallback(
    (load: {
      library: ShapeLibraryDoc;
      builtins: ShapeLibraryBuiltin[];
      warnings: string[];
    }) => {
      setLibrary(load.library);
      setBuiltins(load.builtins);
      setWarnings(load.warnings);
    },
    [],
  );

  const refresh = useCallback(async () => {
    const load = await loadShapeLibrary();
    applyLoad(load);
    return load;
  }, [applyLoad]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const hidden = useMemo(
    () => new Set(library.hiddenBuiltins),
    [library.hiddenBuiltins],
  );

  const filteredBuiltins = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return builtins;
    return builtins.filter(
      (b) =>
        b.label.toLowerCase().includes(q) || b.id.toLowerCase().includes(q),
    );
  }, [builtins, query]);

  const run = useCallback(
    async (action: BusyAction, fn: () => Promise<void>) => {
      if (busy) return;
      setBusy(action);
      setError(null);
      setNotice(null);
      try {
        await fn();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(null);
      }
    },
    [busy],
  );

  const chooseSvg = () =>
    run("pick", async () => {
      const picked = await pickShapeLibrarySvg();
      if (!picked) return;
      setSvg(picked.svg);
      setFileName(picked.fileName);
      if (!label.trim()) {
        setLabel(picked.fileName.replace(/\.svg$/i, ""));
      }
      if (!id.trim()) {
        const stem = picked.fileName
          .replace(/\.svg$/i, "")
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 36);
        setId(stem || "custom-icon");
      }
    });

  const submitAdd = () =>
    run("add", async () => {
      const trimmedLabel = label.trim();
      const trimmedId = id.trim();
      if (!trimmedLabel) throw new Error("请填写显示名称");
      if (!trimmedId) throw new Error("请填写图形 ID");
      if (!svg.trim()) throw new Error("请选择 SVG 文件");
      if (palettes.length === 0) throw new Error("至少选择一个显示位置");
      const load = await addShapeLibraryItem({
        id: trimmedId,
        label: trimmedLabel,
        palettes,
        svg,
      });
      applyLoad(load);
      setSvg("");
      setFileName("");
      setLabel("");
      setId("");
      setPalettes(["logos", "icons"]);
      setNotice("已添加到图形库");
    });

  const handleRemove = (target: string) =>
    run(`remove:${target}`, async () => {
      const load = await removeShapeLibraryItem(target);
      applyLoad(load);
      setNotice("已删除自定义图形");
    });

  const handleHide = (target: string) =>
    run(`hide:${target}`, async () => {
      const load = await removeShapeLibraryItem(target);
      applyLoad(load);
      setNotice("已隐藏内置品牌");
    });

  const handleUnhide = (target: string) =>
    run(`unhide:${target}`, async () => {
      const load = await restoreShapeLibrary({ id: target });
      applyLoad(load);
      setNotice("已恢复内置品牌");
    });

  const handleRestoreDefault = () =>
    run("restore", async () => {
      const load = await restoreShapeLibrary();
      applyLoad(load);
      setNotice("已恢复默认图形库");
    });

  if (!isTauriEnv()) {
    return (
      <p
        className="text-sm text-[var(--app-text-3)]"
        data-testid="shape-library-disabled"
      >
        图形库管理仅在桌面版可用，浏览器预览不可用。
      </p>
    );
  }

  return (
    <div className="space-y-6" data-testid="shape-library-settings">
      <section>
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-[var(--app-text-strong)]">
            图形库
          </h2>
          <button
            type="button"
            data-testid="shape-library-restore-default"
            onClick={() => void handleRestoreDefault()}
            disabled={
              busy !== null ||
              (library.items.length === 0 &&
                library.hiddenBuiltins.length === 0)
            }
            className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            恢复默认
          </button>
        </div>
        <p className="text-xs text-[var(--app-text-3)]">
          自定义 SVG 与对内置品牌的隐藏/恢复；也可让 AI 通过 shape_library
          工具增删。内置品牌仅隐藏，不删除安装包资源。
        </p>
        <p
          className="mt-1 text-xs text-[var(--app-text-3)]"
          data-testid="shape-library-summary"
        >
          自定义 {library.items.length} 个 · 隐藏内置{" "}
          {library.hiddenBuiltins.length} 个 · 内置品牌 {builtins.length} 个
        </p>
        {warnings.length > 0 && (
          <ul
            className="mt-2 space-y-0.5 text-xs text-[var(--app-danger)]"
            data-testid="shape-library-warnings"
          >
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        )}
        {error && (
          <p
            className="mt-2 text-xs text-[var(--app-danger)]"
            data-testid="shape-library-error"
          >
            {error}
          </p>
        )}
        {notice && (
          <p
            className="mt-2 text-xs text-[var(--app-text-2)]"
            data-testid="shape-library-notice"
          >
            {notice}
          </p>
        )}
      </section>

      <section className="rounded border border-[var(--app-border)] p-3">
        <h3 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
          添加自定义图形
        </h3>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="shape-library-pick"
            onClick={() => void chooseSvg()}
            disabled={busy !== null}
            className="rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            选择 SVG 文件…
          </button>
          {fileName && (
            <span
              className="text-xs text-[var(--app-text-3)]"
              data-testid="shape-library-file"
            >
              {fileName}
            </span>
          )}
          {svg && (
            <img
              alt="SVG 预览"
              data-testid="shape-library-preview"
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
              className="h-10 w-10 rounded border border-[var(--app-border)] object-contain p-1"
            />
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-[var(--app-text-2)]">
            显示名称
            <input
              data-testid="shape-library-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={40}
              placeholder="例如：团队图标"
              className="mt-1 w-full rounded border border-[var(--app-border)] bg-transparent px-2 py-1 text-sm text-[var(--app-text)]"
            />
          </label>
          <label className="text-xs text-[var(--app-text-2)]">
            图形 ID
            <input
              data-testid="shape-library-id"
              value={id}
              onChange={(e) => setId(e.target.value)}
              maxLength={40}
              placeholder="小写字母/数字/短横线"
              className="mt-1 w-full rounded border border-[var(--app-border)] bg-transparent px-2 py-1 text-sm text-[var(--app-text)]"
            />
          </label>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[var(--app-text-2)]">
          {(["logos", "icons"] as ShapePalette[]).map((p) => (
            <label key={p} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                data-testid={`shape-library-palette-${p}`}
                checked={palettes.includes(p)}
                onChange={(e) =>
                  setPalettes((prev) =>
                    e.target.checked
                      ? Array.from(new Set([...prev, p]))
                      : prev.filter((x) => x !== p),
                  )
                }
              />
              显示到{PALETTE_LABEL[p]}
            </label>
          ))}
        </div>
        <button
          type="button"
          data-testid="shape-library-add"
          onClick={() => void submitAdd()}
          disabled={busy !== null}
          className="mt-3 rounded border border-[var(--app-border)] px-3 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          添加到图形库
        </button>
      </section>

      <section>
        <h3 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
          自定义图形
        </h3>
        {library.items.length === 0 ? (
          <p
            className="text-xs text-[var(--app-text-3)]"
            data-testid="shape-library-empty"
          >
            暂无自定义图形
          </p>
        ) : (
          <ul className="space-y-1.5" data-testid="shape-library-items">
            {library.items.map((item) => (
              <li
                key={item.id}
                data-testid={`shape-library-item-${item.id}`}
                className="flex items-center gap-2 rounded border border-[var(--app-border)] px-2 py-1.5"
              >
                <img
                  alt=""
                  src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(item.svg)}`}
                  className="h-8 w-8 shrink-0 rounded border border-[var(--app-border)] object-contain p-1"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-[var(--app-text)]">
                    {item.label}
                  </span>
                  <span className="block truncate text-xs text-[var(--app-text-3)]">
                    {item.id} ·{" "}
                    {item.palettes.map((p) => PALETTE_LABEL[p]).join(" / ")}
                  </span>
                </span>
                <button
                  type="button"
                  data-testid={`shape-library-remove-${item.id}`}
                  onClick={() => void handleRemove(item.id)}
                  disabled={busy !== null}
                  className="shrink-0 rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  删除
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-medium text-[var(--app-text-strong)]">
          内置品牌
        </h3>
        <input
          data-testid="shape-library-builtin-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索名称或 ID…"
          className="mb-2 w-full rounded border border-[var(--app-border)] bg-transparent px-2 py-1 text-sm text-[var(--app-text)]"
        />
        <ul
          className="max-h-72 space-y-1 overflow-y-auto pr-1"
          data-testid="shape-library-builtins"
        >
          {filteredBuiltins.map((b) => {
            const isHidden = hidden.has(b.id);
            return (
              <li
                key={b.id}
                data-testid={`shape-library-builtin-${b.id}`}
                className="flex items-center gap-2 rounded px-2 py-1 hover:bg-[var(--app-sunken)]"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-[var(--app-text)]">
                    {b.label}
                  </span>
                  <span className="block truncate text-xs text-[var(--app-text-3)]">
                    {b.id}
                    {isHidden ? " · 已隐藏" : ""}
                  </span>
                </span>
                {isHidden ? (
                  <button
                    type="button"
                    data-testid={`shape-library-unhide-${b.id}`}
                    onClick={() => void handleUnhide(b.id)}
                    disabled={busy !== null}
                    className="shrink-0 rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    恢复
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid={`shape-library-hide-${b.id}`}
                    onClick={() => void handleHide(b.id)}
                    disabled={busy !== null}
                    className="shrink-0 rounded border border-[var(--app-border)] px-2 py-1 text-xs text-[var(--app-text-2)] hover:bg-[var(--app-sunken)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    隐藏
                  </button>
                )}
              </li>
            );
          })}
          {filteredBuiltins.length === 0 && (
            <li className="text-xs text-[var(--app-text-3)]">
              没有匹配的内置品牌
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}
