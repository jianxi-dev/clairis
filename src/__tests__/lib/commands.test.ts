import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorView } from "@codemirror/view";
import { INSERT_SNIPPET_ID } from "../../lib/commands/builtins";
import {
  clearCommands,
  clearConflictWarnings,
  conflictWarnings,
  executeCommand,
  hasCommand,
  isCommandEnabled,
  listCommands,
  registerCommand,
} from "../../lib/commands/registry";
import { useStore } from "../../stores/index";

function viewStub(doc: string, from: number, to: number) {
  const calls: Array<Record<string, any>> = [];
  const view = {
    state: {
      selection: { main: { from, to } },
      sliceDoc: (a: number, b: number) => doc.slice(a, b),
    },
    dispatch: (spec: Record<string, any>) => calls.push(spec),
    focus: () => {},
  } as unknown as EditorView;
  return { view, calls };
}

// 既有约定：builtins 在模块加载时注册一次，跨用例累积（不清注册表）。
// 新增的「统一注册表」用例需要隔离，在该 describe 内自行清理。
describe("新建 Excalidraw 白板命令（drawio-editing 3.1 / D8）", () => {
  beforeEach(() => {
    useStore.getState().reset();
  });

  it("new-excalidraw-file 建无标题 excalidraw 页签，种子为最小场景 JSON", () => {
    expect(hasCommand("new-excalidraw-file")).toBe(true);
    executeCommand("new-excalidraw-file", {});
    const tab = Object.values(useStore.getState().tabs)[0];
    expect(tab).toBeDefined();
    expect(tab.fileKind).toBe("excalidraw");
    expect(tab.title).toBe("未命名");
    expect(tab.path).toBeNull();
    const parsed = JSON.parse(tab.content) as Record<string, unknown>;
    expect(parsed.type).toBe("excalidraw");
    expect(Array.isArray(parsed.elements)).toBe(true);
  });
});

describe("新建 Drawio 图命令（drawio-editing 3.2 / D8）", () => {
  beforeEach(() => {
    useStore.getState().reset();
  });

  it("new-drawio-file 建无标题 drawio 页签，种子为最小 mxfile XML", () => {
    expect(hasCommand("new-drawio-file")).toBe(true);
    executeCommand("new-drawio-file", {});
    const tab = Object.values(useStore.getState().tabs)[0];
    expect(tab).toBeDefined();
    expect(tab.fileKind).toBe("drawio");
    expect(tab.title).toBe("未命名");
    expect(tab.path).toBeNull();
    expect(tab.content).toContain("<mxfile");
    expect(tab.content).toContain("<mxGraphModel");
    expect(tab.content).toContain('<mxCell id="0"');
  });
});

describe("命令注册表", () => {
  it("未登记 id 返回 false 且不产生编辑", () => {
    const { view, calls } = viewStub("abc", 0, 3);
    expect(executeCommand("unknown-command", { view })).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("insert-snippet 把选区替换为引用片段", () => {
    const { view, calls } = viewStub("hello", 0, 5);
    expect(hasCommand(INSERT_SNIPPET_ID)).toBe(true);
    expect(executeCommand(INSERT_SNIPPET_ID, { view, language: "html" })).toBe(
      true,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.changes).toEqual({
      from: 0,
      to: 5,
      insert: "<blockquote><p>片段：hello</p></blockquote>\n",
    });
  });

  it("insert-snippet 只在 HTML 编辑器启用", () => {
    const { view, calls } = viewStub("hello", 0, 5);
    expect(isCommandEnabled(INSERT_SNIPPET_ID, { view, language: "css" })).toBe(
      false,
    );
    expect(executeCommand(INSERT_SNIPPET_ID, { view, language: "css" })).toBe(
      false,
    );
    expect(calls).toHaveLength(0);
    expect(
      isCommandEnabled(INSERT_SNIPPET_ID, { view, language: "html" }),
    ).toBe(true);
  });

  it("空选区插入模板", () => {
    const { view, calls } = viewStub("", 0, 0);
    expect(executeCommand(INSERT_SNIPPET_ID, { view, language: "html" })).toBe(
      true,
    );
    expect(calls[0]?.changes.insert).toContain("片段：在此写你的内容");
  });
});

describe("统一注册表 —— 聚合 / 冲突 / 路由（票 1.2）", () => {
  beforeEach(() => {
    clearCommands();
  });

  afterEach(() => {
    clearConflictWarnings();
  });

  it("listCommands 枚举全部已注册命令（含插件 source）", () => {
    registerCommand({
      id: "builtin-a",
      label: "内置 A",
      icon: "sparkle",
      scope: "global",
      source: "builtin",
      run: () => {},
    });
    registerCommand({
      id: "plugin:demo-pack:sample",
      label: "演示命令",
      icon: "sparkle",
      scope: "global",
      source: "plugin",
      pluginId: "demo-pack",
      run: () => {},
    });
    const ids = listCommands().map((c) => c.id);
    expect(ids).toContain("builtin-a");
    expect(ids).toContain("plugin:demo-pack:sample");
  });

  it("listCommands(filter) 按 source 过滤", () => {
    registerCommand({
      id: "builtin-a",
      label: "内置 A",
      icon: "sparkle",
      scope: "global",
      source: "builtin",
      run: () => {},
    });
    registerCommand({
      id: "plugin:demo-pack:sample",
      label: "演示命令",
      icon: "sparkle",
      scope: "global",
      source: "plugin",
      pluginId: "demo-pack",
      run: () => {},
    });
    expect(listCommands({ source: "plugin" }).map((c) => c.id)).toEqual([
      "plugin:demo-pack:sample",
    ]);
    expect(listCommands({ source: "builtin" }).map((c) => c.id)).toEqual([
      "builtin-a",
    ]);
  });

  it("同 id 冲突：高 priority 生效，落选者不在 listCommands，聚合告警 1 条", () => {
    registerCommand({
      id: "dup",
      label: "低优先",
      icon: "sparkle",
      scope: "global",
      source: "plugin",
      pluginId: "pack-low",
      priority: 1,
      run: () => {},
    });
    registerCommand({
      id: "dup",
      label: "高优先",
      icon: "sparkle",
      scope: "global",
      source: "plugin",
      pluginId: "pack-high",
      priority: 9,
      run: () => {},
    });
    const dup = listCommands().filter((c) => c.id === "dup");
    expect(dup).toHaveLength(1);
    expect(dup[0]).toMatchObject({ pluginId: "pack-high", priority: 9 });
    const warnings = conflictWarnings();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("dup");
    expect(warnings[0]).toContain("pack-low");
  });

  it("相同冲突重复发生不重复累积告警（Set 语义）", () => {
    const low = {
      id: "dup",
      label: "低优先",
      icon: "sparkle",
      scope: "global" as const,
      source: "plugin" as const,
      pluginId: "pack-low",
      priority: 1,
      run: () => {},
    };
    const high = {
      id: "dup",
      label: "高优先",
      icon: "sparkle",
      scope: "global" as const,
      source: "plugin" as const,
      pluginId: "pack-high",
      priority: 9,
      run: () => {},
    };
    registerCommand(low);
    registerCommand(high);
    registerCommand(low);
    registerCommand(low);
    expect(conflictWarnings()).toHaveLength(1);
    expect(conflictWarnings()[0]).toContain("pack-low");
  });

  it("冲突告警可清空，且不清注册表", () => {
    registerCommand({
      id: "dup",
      label: "低",
      icon: "sparkle",
      scope: "global",
      priority: 1,
      run: () => {},
    });
    registerCommand({
      id: "dup",
      label: "高",
      icon: "sparkle",
      scope: "global",
      priority: 5,
      run: () => {},
    });
    expect(conflictWarnings()).toHaveLength(1);
    clearConflictWarnings();
    expect(conflictWarnings()).toHaveLength(0);
    expect(listCommands().filter((c) => c.id === "dup")).toHaveLength(1);
  });

  it("priority 缺省视为 0；同优先级拒后到者并告警", () => {
    registerCommand({
      id: "tie",
      label: "先",
      icon: "sparkle",
      scope: "global",
      source: "plugin",
      pluginId: "pack-a",
      run: () => {},
    });
    registerCommand({
      id: "tie",
      label: "后",
      icon: "sparkle",
      scope: "global",
      source: "plugin",
      pluginId: "pack-b",
      run: () => {},
    });
    const tie = listCommands().filter((c) => c.id === "tie");
    expect(tie).toHaveLength(1);
    expect(tie[0]?.label).toBe("先");
    expect(tie[0]).toMatchObject({ pluginId: "pack-a" });
    expect(conflictWarnings()).toHaveLength(1);
    expect(conflictWarnings()[0]).toContain("pack-b");
  });

  it("executeCommand 未登记 id 返回 false 且无副作用", () => {
    const { view, calls } = viewStub("abc", 0, 3);
    expect(executeCommand("nope", { view })).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("editor 域命令路由到 orchestration/commands.ts 兼容后端", async () => {
    const orchestration = await import("../../editors/orchestration/commands");
    orchestration.clearCommands();
    const spy = vi.fn();
    orchestration.registerCommand("orchestration-route", spy);
    registerCommand({
      id: "orchestration-route",
      label: "兼容路由",
      icon: "sparkle",
      scope: "editor",
      source: "builtin",
      run: () => true,
    });
    const { view } = viewStub("hello", 0, 5);
    expect(executeCommand("orchestration-route", { view })).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    orchestration.clearCommands();
  });

  it("非 editor 域命令不路由到 orchestration 后端", async () => {
    const orchestration = await import("../../editors/orchestration/commands");
    orchestration.clearCommands();
    const spy = vi.fn();
    orchestration.registerCommand("global-route", spy);
    registerCommand({
      id: "global-route",
      label: "全局命令",
      icon: "sparkle",
      scope: "global",
      source: "builtin",
      run: () => {},
    });
    expect(executeCommand("global-route", {})).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    orchestration.clearCommands();
  });
});
