import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import {
  extractPluginSlash,
  loadPluginSlashCommands,
  loadUserExtensions,
  pluginSlashToCommand,
  snippetToCommand,
  type PluginSlashEntry,
  type UserSnippet,
} from "../../editors/user-extensions";

function snippet(overrides: Partial<UserSnippet> = {}): UserSnippet {
  return {
    id: "weekly-review",
    label: "周报模板",
    keywords: ["zhoubao", "weekly"],
    icon: "DocTextOutlined",
    body: "## 本周\n\n- 完成：\n",
    ...overrides,
  };
}

describe("snippetToCommand", () => {
  it("映射 code/label/icon/正文到命令", () => {
    const cmd = snippetToCommand(snippet());
    expect(cmd.id).toBe("weekly-review");
    expect(cmd.code).toBe("weekly-review");
    expect(cmd.label).toBe("周报模板");
    expect(cmd.icon).toBe("DocTextOutlined");
    expect(cmd.group).toBe("我的片段");
    expect(cmd.insert?.(EditorState.create({ doc: "" }))?.text).toBe(
      "## 本周\n\n- 完成：\n",
    );
    expect(cmd.inline).not.toBe(true);
  });

  it("keywords 作为别名，缺省 icon 时省略", () => {
    const cmd = snippetToCommand(
      snippet({ icon: undefined, keywords: [], body: "正文" }),
    );
    expect(cmd.aliases).toEqual([]);
    expect(cmd.icon).toBeUndefined();
    expect(cmd.inline).toBe(true);
  });

  it("按正文单行性标注 inline", () => {
    expect(snippetToCommand(snippet({ body: "单行片段" })).inline).toBe(true);
    expect(snippetToCommand(snippet({ body: "两行\n片段" })).inline).not.toBe(
      true,
    );
    expect(snippetToCommand(snippet({ body: "尾部换行\n" })).inline).not.toBe(
      true,
    );
    // 边界：空串是单行（无害）；CRLF 是换行。
    expect(snippetToCommand(snippet({ body: "" })).inline).toBe(true);
    expect(snippetToCommand(snippet({ body: "a\r\nb" })).inline).not.toBe(true);
  });
});

describe("loadUserExtensions", () => {
  it("把 snippets 映射成命令", async () => {
    const commands = await loadUserExtensions(async () => ({
      snippets: [
        snippet(),
        snippet({ id: "daily", label: "日报", body: "今日\n" }),
      ],
      templates: [],
      theme: { tokens: {}, warnings: [] },
      warnings: [],
    }));
    expect(commands.map((cmd) => cmd.id)).toEqual(["weekly-review", "daily"]);
    expect(commands[0].label).toBe("周报模板");
    expect(commands[1].insert?.(EditorState.create({ doc: "" }))?.text).toBe(
      "今日\n",
    );
  });

  it("空返回得到空列表", async () => {
    await expect(
      loadUserExtensions(async () => ({ snippets: [] })),
    ).resolves.toEqual([]);
  });

  it("返回形状不对得到空列表", async () => {
    await expect(loadUserExtensions(async () => null)).resolves.toEqual([]);
    await expect(
      loadUserExtensions(async () => ({ snippets: "nope" })),
    ).resolves.toEqual([]);
    await expect(loadUserExtensions(async () => ({}))).resolves.toEqual([]);
  });

  it("调用抛错时静默返回空列表", async () => {
    await expect(
      loadUserExtensions(async () => {
        throw new Error("list_extensions unavailable");
      }),
    ).resolves.toEqual([]);
  });
});

describe("pluginSlashToCommand", () => {
  const entry: PluginSlashEntry = {
    id: "plugin:demo-pack:open-panel",
    label: "打开演示面板",
    icon: "sparkle",
    keywords: ["demo"],
    pluginId: "demo-pack",
    execution: "host",
    hostCommand: "open-settings",
  };

  it("映射为「插件」分组并带插件名与执行模型", () => {
    const cmd = pluginSlashToCommand(entry);
    expect(cmd.id).toBe("plugin:demo-pack:open-panel");
    expect(cmd.group).toBe("插件");
    expect(cmd.pluginName).toBe("demo-pack");
    expect(cmd.execution).toBe("host");
    expect(cmd.hostCommand).toBe("open-settings");
    expect(cmd.aliases).toEqual(["demo"]);
  });

  it("缺 hostCommand 时省略", () => {
    const cmd = pluginSlashToCommand({
      ...entry,
      execution: "skill",
      hostCommand: undefined,
    });
    expect(cmd.execution).toBe("skill");
    expect(cmd.hostCommand).toBeUndefined();
  });
});

describe("extractPluginSlash", () => {
  it("取出合法条目", () => {
    const list = extractPluginSlash({
      slash: [
        {
          id: "plugin:demo-pack:open-panel",
          label: "打开演示面板",
          icon: "sparkle",
          keywords: ["demo"],
          pluginId: "demo-pack",
          execution: "host",
          hostCommand: "open-settings",
        },
      ],
    });
    expect(list).toHaveLength(1);
    expect(list[0].pluginId).toBe("demo-pack");
  });

  it("形状不对返回空列表", () => {
    expect(extractPluginSlash(null)).toEqual([]);
    expect(extractPluginSlash({ slash: "nope" })).toEqual([]);
    expect(
      extractPluginSlash({
        slash: [{ id: "x", label: "y", execution: "recipe" }],
      }),
    ).toEqual([]);
  });
});

describe("loadPluginSlashCommands", () => {
  it("把 slash 投影映射成命令", async () => {
    const commands = await loadPluginSlashCommands(async () => ({
      slash: [
        {
          id: "plugin:demo-pack:open-panel",
          label: "打开演示面板",
          icon: "sparkle",
          keywords: [],
          pluginId: "demo-pack",
          execution: "host",
          hostCommand: "open-settings",
        },
      ],
    }));
    expect(commands.map((cmd) => cmd.group)).toEqual(["插件"]);
    expect(commands[0].pluginName).toBe("demo-pack");
  });

  it("空返回与异常都得到空列表", async () => {
    await expect(
      loadPluginSlashCommands(async () => ({ slash: [] })),
    ).resolves.toEqual([]);
    await expect(
      loadPluginSlashCommands(async () => {
        throw new Error("list_extensions unavailable");
      }),
    ).resolves.toEqual([]);
  });
});
