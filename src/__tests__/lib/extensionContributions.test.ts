import { describe, expect, it } from "vitest";
import {
  collectContributions,
  contributionSummary,
  summarizeContributions,
  type ContributionPackage,
} from "../../lib/extensions/contributions";

function pkg(
  overrides: Partial<ContributionPackage> = {},
): ContributionPackage {
  return {
    id: "demo-pack",
    name: "演示包",
    permissions: [],
    ...overrides,
  };
}

describe("collectContributions（票 2.4 / A-5.1）", () => {
  it("按实际声明逐类列出 11 类，未声明类型不出现", () => {
    const groups = collectContributions(
      pkg({
        commands: [
          {
            id: "plugin:demo-pack:open",
            label: "打开演示",
            execution: "host",
            hostCommand: "open-settings",
          },
        ],
        skills: [{ name: "演示技能" }],
        contributes: {
          menus: [{ id: "demo-menu", label: "演示菜单", group: "pane-header" }],
          toolbar: ["format-bold"],
          theme: { "--app-accent": "#c2410c" },
          snippets: [{ id: "demo-snippet", label: "演示片段" }],
          effects: [{ id: "demo-glow", primitive: "glow", params: {} }],
          assets: [{ id: "demo-bg", path: "assets/bg.png", kind: "image" }],
          content: [{ id: "demo-riddle", type: "riddle", payload: {} }],
          slash: [
            {
              id: "plugin:demo-pack:run",
              label: "运行演示",
              execution: "skill",
              skillName: "演示技能",
            },
          ],
          selection: [
            {
              id: "plugin:demo-pack:sel",
              label: "选区演示",
              execution: "host",
              hostCommand: "open-settings",
            },
          ],
        },
      }),
    );
    expect(groups.map((g) => g.type)).toEqual([
      "commands",
      "skills",
      "menus",
      "toolbar",
      "theme",
      "snippets",
      "effects",
      "assets",
      "content",
      "slash",
      "selection",
    ]);
  });

  it("每条调用示例非空", () => {
    const groups = collectContributions(
      pkg({
        commands: [
          { id: "plugin:demo-pack:open", label: "打开演示", execution: "host" },
        ],
        skills: [{ name: "演示技能" }],
        contributes: {
          slash: [
            {
              id: "plugin:demo-pack:run",
              label: "运行演示",
              execution: "skill",
            },
          ],
          selection: [
            {
              id: "plugin:demo-pack:sel",
              label: "选区演示",
              execution: "host",
            },
          ],
          menus: [{ id: "demo-menu" }],
          toolbar: ["format-bold"],
          snippets: [{ id: "demo-snippet" }],
          effects: [{ id: "demo-glow" }],
          assets: [{ id: "demo-bg" }],
          content: [{ id: "demo-riddle" }],
        },
      }),
    );
    for (const g of groups) {
      for (const e of g.entries) {
        expect(e.example.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("斜杠/选区取 manifest 的 title 生成名称与调用示例（非 id）", () => {
    const groups = collectContributions(
      pkg({
        contributes: {
          slash: [
            {
              id: "plugin:demo-pack:run",
              title: "斜杠演示",
              execution: "skill",
              skillName: "演示技能",
            },
          ],
          selection: [
            {
              id: "plugin:demo-pack:sel",
              title: "选区演示",
              execution: "host",
              hostCommand: "open-settings",
            },
          ],
        },
      }),
    );
    const slash = groups.find((g) => g.type === "slash")!;
    expect(slash.entries[0]).toEqual({
      name: "斜杠演示",
      example: "编辑器输入 /斜杠演示",
      try: { kind: "skill", skillName: "演示技能" },
    });
    const selection = groups.find((g) => g.type === "selection")!;
    expect(selection.entries[0]).toEqual({
      name: "选区演示",
      example: "选中文本后点胶囊「选区演示」",
      try: { kind: "host", hostCommand: "open-settings" },
    });
  });

  it("命令缺 label 时退回 title（与 manifest 投影容错）", () => {
    const groups = collectContributions(
      pkg({
        commands: [
          {
            id: "plugin:demo-pack:open",
            title: "打开演示",
            execution: "host",
            hostCommand: "open-grid",
          },
        ],
      }),
    );
    expect(groups[0].entries[0]).toEqual({
      name: "打开演示",
      example: "⌘P 搜索「打开演示」",
      try: { kind: "host", hostCommand: "open-grid" },
    });
  });

  it("空贡献包返回空数组（清单不出现）", () => {
    expect(collectContributions(pkg())).toEqual([]);
    expect(collectContributions(pkg({ contributes: {} }))).toEqual([]);
    expect(
      collectContributions(
        pkg({ contributes: { menus: [], toolbar: [], slash: [] } }),
      ),
    ).toEqual([]);
    expect(collectContributions(pkg({ contributes: { theme: {} } }))).toEqual(
      [],
    );
  });

  it("host 型条目带 host 试用；skill 型条目带 skill 试用", () => {
    const groups = collectContributions(
      pkg({
        commands: [
          {
            id: "plugin:demo-pack:open",
            label: "打开演示",
            execution: "host",
            hostCommand: "open-settings",
          },
          {
            id: "plugin:demo-pack:skill",
            label: "技能演示",
            execution: "skill",
            skillName: "演示技能",
          },
        ],
        contributes: {
          slash: [
            {
              id: "plugin:demo-pack:run",
              label: "运行演示",
              execution: "host",
              hostCommand: "open-settings",
            },
          ],
        },
      }),
    );
    const commands = groups.find((g) => g.type === "commands")!;
    expect(commands.entries[0].try).toEqual({
      kind: "host",
      hostCommand: "open-settings",
    });
    expect(commands.entries[1].try).toEqual({
      kind: "skill",
      skillName: "演示技能",
    });
    const slash = groups.find((g) => g.type === "slash")!;
    expect(slash.entries[0].try).toEqual({
      kind: "host",
      hostCommand: "open-settings",
    });
  });

  it("skill 型缺 skillName 时不产出试用（避免以标题当技能名）", () => {
    const groups = collectContributions(
      pkg({
        commands: [
          {
            id: "plugin:demo-pack:skill",
            label: "技能演示",
            execution: "skill",
          },
        ],
        contributes: {
          slash: [
            {
              id: "plugin:demo-pack:run",
              label: "运行演示",
              execution: "skill",
            },
          ],
        },
      }),
    );
    expect(groups[0].entries[0].try).toBeUndefined();
    expect(groups[1].entries[0].try).toBeUndefined();
  });

  it("非 host/skill 的 execution 不产生试用动作", () => {
    const groups = collectContributions(
      pkg({
        contributes: {
          slash: [
            { id: "plugin:demo-pack:x", label: "X", execution: "declarative" },
          ],
        },
      }),
    );
    expect(groups[0].entries[0].try).toBeUndefined();
  });
});

describe("contributionSummary（票 2.4 / 卸载确认卡全类型）", () => {
  it("汇总覆盖全部 11 类", () => {
    const summary = contributionSummary(
      pkg({
        commands: [{ id: "plugin:demo-pack:c", label: "C" }],
        skills: [{ name: "S" }],
        contributes: {
          menus: [{ id: "m" }],
          toolbar: ["format-bold"],
          theme: { "--app-accent": "#000" },
          snippets: [{ id: "s" }],
          effects: [{ id: "e" }],
          assets: [{ id: "a" }],
          content: [{ id: "c" }],
          slash: [{ id: "plugin:demo-pack:sl", label: "SL" }],
          selection: [{ id: "plugin:demo-pack:se", label: "SE" }],
        },
      }),
    );
    for (const label of [
      "命令",
      "技能",
      "菜单",
      "工具条",
      "主题",
      "片段",
      "效果",
      "素材",
      "内容",
      "斜杠",
      "选区",
    ]) {
      expect(summary).toContain(label);
    }
  });

  it("空贡献 → 「无贡献」", () => {
    expect(contributionSummary(pkg())).toBe("无贡献");
  });
});

describe("summarizeContributions（票 2.4 / 入口摘要卡）", () => {
  it("每类给出类型标签与条目名", () => {
    const items = summarizeContributions(
      pkg({
        commands: [
          { id: "plugin:demo-pack:open", label: "打开演示" },
          { id: "plugin:demo-pack:close", label: "关闭演示" },
        ],
        skills: [{ name: "演示技能" }],
      }),
    );
    expect(items).toEqual([
      {
        type: "commands",
        label: "命令",
        names: ["打开演示", "关闭演示"],
        tryable: false,
      },
      {
        type: "skills",
        label: "技能",
        names: ["演示技能"],
        tryable: true,
      },
    ]);
  });
});
