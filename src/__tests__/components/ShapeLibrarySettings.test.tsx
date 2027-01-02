import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ShapeLibrarySettings from "../../components/ShapeLibrarySettings";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("../../utils/tauri", () => ({ isTauriEnv: () => true }));

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>';

describe("ShapeLibrarySettings", () => {
  let state: {
    library: {
      schemaVersion: number;
      items: Array<{
        id: string;
        label: string;
        palettes: string[];
        svg: string;
      }>;
      hiddenBuiltins: string[];
    };
    builtins: Array<{ id: string; label: string }>;
    snapshots: string[];
    warnings: string[];
  };

  beforeEach(() => {
    state = {
      library: { schemaVersion: 1, items: [], hiddenBuiltins: [] },
      builtins: [
        { id: "wechat", label: "微信" },
        { id: "github", label: "GitHub" },
      ],
      snapshots: [],
      warnings: [],
    };
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string, args: any) => {
      if (cmd === "load_shape_library") return structuredClone(state);
      if (cmd === "add_shape_library_item") {
        const idx = state.library.items.findIndex(
          (item) => item.id === args.item.id,
        );
        if (idx >= 0) state.library.items[idx] = args.item;
        else state.library.items.push(args.item);
        return structuredClone(state);
      }
      if (cmd === "remove_shape_library_item") {
        const before = state.library.items.length;
        state.library.items = state.library.items.filter(
          (item) => item.id !== args.id,
        );
        if (state.library.items.length === before) {
          state.library.hiddenBuiltins.push(args.id);
        }
        return structuredClone(state);
      }
      if (cmd === "restore_shape_library") {
        if (args?.id) {
          state.library.hiddenBuiltins = state.library.hiddenBuiltins.filter(
            (id) => id !== args.id,
          );
        } else {
          state.library.items = [];
          state.library.hiddenBuiltins = [];
        }
        return structuredClone(state);
      }
      if (cmd === "pick_shape_library_svg") {
        return { fileName: "star.svg", svg: SVG };
      }
      return null;
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("上传 SVG 添加自定义图形、删除、隐藏内置品牌并恢复默认", async () => {
    render(<ShapeLibrarySettings />);
    await waitFor(() =>
      expect(screen.getByTestId("shape-library-summary").textContent).toContain(
        "自定义 0 个",
      ),
    );

    fireEvent.click(screen.getByTestId("shape-library-pick"));
    await waitFor(() =>
      expect(screen.getByTestId("shape-library-file").textContent).toBe(
        "star.svg",
      ),
    );
    expect(
      (screen.getByTestId("shape-library-id") as HTMLInputElement).value,
    ).toBe("star");
    fireEvent.change(screen.getByTestId("shape-library-label"), {
      target: { value: "我的星标" },
    });
    fireEvent.change(screen.getByTestId("shape-library-id"), {
      target: { value: "my-star" },
    });
    expect(screen.getByTestId("shape-library-preview")).toBeTruthy();
    fireEvent.click(screen.getByTestId("shape-library-add"));
    await waitFor(() =>
      expect(screen.getByTestId("shape-library-item-my-star")).toBeTruthy(),
    );

    fireEvent.click(screen.getByTestId("shape-library-remove-my-star"));
    await waitFor(() =>
      expect(screen.queryByTestId("shape-library-item-my-star")).toBeNull(),
    );

    fireEvent.click(screen.getByTestId("shape-library-hide-wechat"));
    await waitFor(() =>
      expect(screen.getByTestId("shape-library-unhide-wechat")).toBeTruthy(),
    );
    fireEvent.click(screen.getByTestId("shape-library-unhide-wechat"));
    await waitFor(() =>
      expect(screen.getByTestId("shape-library-hide-wechat")).toBeTruthy(),
    );
    fireEvent.click(screen.getByTestId("shape-library-hide-wechat"));
    await waitFor(() =>
      expect(screen.getByTestId("shape-library-unhide-wechat")).toBeTruthy(),
    );

    // 再加一个自定义项后恢复默认
    fireEvent.click(screen.getByTestId("shape-library-pick"));
    await waitFor(() =>
      expect(
        (screen.getByTestId("shape-library-id") as HTMLInputElement).value,
      ).toBe("star"),
    );
    fireEvent.click(screen.getByTestId("shape-library-add"));
    await waitFor(() =>
      expect(screen.getByTestId("shape-library-item-star")).toBeTruthy(),
    );
    fireEvent.click(screen.getByTestId("shape-library-restore-default"));
    await waitFor(() => {
      expect(screen.getByTestId("shape-library-summary").textContent).toContain(
        "自定义 0 个",
      );
      expect(screen.getByTestId("shape-library-summary").textContent).toContain(
        "隐藏内置 0 个",
      );
    });
  });

  it("内置品牌搜索按 label/id 过滤", async () => {
    render(<ShapeLibrarySettings />);
    await waitFor(() =>
      expect(screen.getByTestId("shape-library-builtin-wechat")).toBeTruthy(),
    );
    fireEvent.change(screen.getByTestId("shape-library-builtin-search"), {
      target: { value: "github" },
    });
    expect(screen.queryByTestId("shape-library-builtin-wechat")).toBeNull();
    expect(screen.getByTestId("shape-library-builtin-github")).toBeTruthy();
  });
});
