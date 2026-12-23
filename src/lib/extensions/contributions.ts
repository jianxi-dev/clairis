/* 插件贡献清单（票 2.4 / 设计 D9 / A-5.1–A-5.3）。
 *
 * 设置→扩展详情的「已启用贡献」清单按包**实际声明**逐类列出：命令 / 技能 /
 * 菜单 / 工具条 / 主题 / 片段 / 效果 / 素材 / 内容 / 斜杠 / 选区。每类给出
 * 调用示例（⌘P 搜索词 / 菜单路径 / 斜杠输入 / 选区触发等）与可选「试用」动作。
 *
 * 纯函数、无 React 依赖：形状全部来自 `list_extension_packages` 的
 * `ExtensionPackage`（camelCase），与 Rust 投影同形。未声明类型不出现。
 */

/** 贡献类型（11 类，顺序即清单展示顺序）。 */
export type ContributionType =
  | "commands"
  | "skills"
  | "menus"
  | "toolbar"
  | "theme"
  | "snippets"
  | "effects"
  | "assets"
  | "content"
  | "slash"
  | "selection";

export const CONTRIBUTION_TYPES: ContributionType[] = [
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
];

export const CONTRIBUTION_TYPE_LABELS: Record<ContributionType, string> = {
  commands: "命令",
  skills: "技能",
  menus: "菜单",
  toolbar: "工具条",
  theme: "主题",
  snippets: "片段",
  effects: "效果",
  assets: "素材",
  content: "内容",
  slash: "斜杠",
  selection: "选区",
};

/** 试用动作：host 型直接执行宿主命令；skill 型进入 Agent 技能回合。 */
export type ContributionTry =
  { kind: "host"; hostCommand: string } | { kind: "skill"; skillName: string };

/** 单条贡献项（同类型可能多条）。 */
export interface ContributionEntry {
  /** 展示名：命令/斜杠/选区取 label，技能取 name，其余取 id 或首项标识。 */
  name: string;
  /** 调用示例（非空）。 */
  example: string;
  /** 可选试用动作。 */
  try?: ContributionTry;
}

/** 单类贡献分组。 */
export interface ContributionGroup {
  type: ContributionType;
  label: string;
  entries: ContributionEntry[];
}

/** 插件命令投影项（camelCase，与 Rust `CommandCatalogEntry` 同形）。 */
export interface ContributionCommand {
  id: string;
  label?: string;
  title?: string;
  execution?: string;
  hostCommand?: string;
  skillName?: string;
}

/** 技能投影项（camelCase，与 Rust `SkillContribution` 同形）。 */
export interface ContributionSkill {
  name: string;
}

/** `ExtensionPackage` 中与贡献相关的最小形状（camelCase，与 Rust 投影同形）。 */
export interface ContributionPackage {
  id: string;
  name: string;
  permissions: string[];
  commands?: ContributionCommand[];
  skills?: ContributionSkill[];
  contributes?: Record<string, unknown>;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nonEmpty(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** 条目展示名：投影用 label、manifest 用 title，缺省回落 id。 */
function displayName(entry: Record<string, unknown>): string {
  return nonEmpty(entry.label as string)
    ? (entry.label as string)
    : nonEmpty(entry.title as string)
      ? (entry.title as string)
      : nonEmpty(entry.id as string)
        ? (entry.id as string)
        : "(未命名)";
}

/** 斜杠 / 选区条目 → 试用动作。 */
function tryOf(entry: Record<string, unknown>): ContributionTry | undefined {
  const execution = entry.execution;
  if (execution === "host") {
    const host = entry.hostCommand;
    return nonEmpty(host as string)
      ? { kind: "host", hostCommand: host as string }
      : undefined;
  }
  if (execution === "skill") {
    return nonEmpty(entry.skillName as string)
      ? { kind: "skill", skillName: entry.skillName as string }
      : undefined;
  }
  return undefined;
}

/** 收集某类贡献分组；未声明 / 空 → 返回 null（清单里不出现）。 */
function buildGroup(
  type: ContributionType,
  pkg: ContributionPackage,
): ContributionGroup | null {
  const contributes = pkg.contributes ?? {};
  switch (type) {
    case "commands": {
      const list = asArray(pkg.commands);
      if (list.length === 0) return null;
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: list.map((raw) => {
          const entry = asRecord(raw);
          const name = displayName(entry);
          const tr = tryOf(entry);
          return {
            name,
            example: `⌘P 搜索「${name}」`,
            ...(tr ? { try: tr } : {}),
          };
        }),
      };
    }
    case "skills": {
      const list = asArray(pkg.skills);
      if (list.length === 0) return null;
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: list.map((raw) => {
          const entry = asRecord(raw);
          const name = nonEmpty(entry.name as string)
            ? (entry.name as string)
            : "(未命名)";
          return {
            name,
            example: `右侧栏输入 / 选择「${name}」`,
            try: { kind: "skill", skillName: name },
          };
        }),
      };
    }
    case "slash": {
      const list = asArray(contributes.slash);
      if (list.length === 0) return null;
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: list.map((raw) => {
          const entry = asRecord(raw);
          const name = displayName(entry);
          const tr = tryOf(entry);
          return {
            name,
            example: `编辑器输入 /${name}`,
            ...(tr ? { try: tr } : {}),
          };
        }),
      };
    }
    case "selection": {
      const list = asArray(contributes.selection);
      if (list.length === 0) return null;
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: list.map((raw) => {
          const entry = asRecord(raw);
          const name = displayName(entry);
          const tr = tryOf(entry);
          return {
            name,
            example: `选中文本后点胶囊「${name}」`,
            ...(tr ? { try: tr } : {}),
          };
        }),
      };
    }
    case "menus": {
      const list = asArray(contributes.menus);
      if (list.length === 0) return null;
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: list.map((raw) => {
          const entry = asRecord(raw);
          const name = nonEmpty(entry.label as string)
            ? (entry.label as string)
            : nonEmpty(entry.id as string)
              ? (entry.id as string)
              : "(未命名)";
          const groupLabel = nonEmpty(entry.group as string)
            ? `菜单「${entry.group as string}」`
            : "菜单";
          return { name, example: `${groupLabel} → ${name}` };
        }),
      };
    }
    case "toolbar": {
      const list = asArray(contributes.toolbar);
      if (list.length === 0) return null;
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: list.map((raw) => {
          const name = typeof raw === "string" && raw.trim() ? raw : "(未命名)";
          return { name, example: `工具条「${name}」` };
        }),
      };
    }
    case "theme": {
      const value = contributes.theme;
      if (
        !value ||
        (Array.isArray(value) && value.length === 0) ||
        (typeof value === "object" &&
          !Array.isArray(value) &&
          Object.keys(value).length === 0)
      ) {
        return null;
      }
      if (Array.isArray(value) && value.length > 0) {
        return {
          type,
          label: CONTRIBUTION_TYPE_LABELS[type],
          entries: value.map((raw, i) => ({
            name: typeof raw === "string" && raw.trim() ? raw : `主题 ${i + 1}`,
            example: "外观区切换主题",
          })),
        };
      }
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: [{ name: "主题", example: "外观区切换主题" }],
      };
    }
    case "snippets": {
      const list = asArray(contributes.snippets);
      if (list.length === 0) return null;
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: list.map((raw) => {
          const entry = asRecord(raw);
          const name = nonEmpty(entry.label as string)
            ? (entry.label as string)
            : nonEmpty(entry.id as string)
              ? (entry.id as string)
              : "(未命名)";
          return { name, example: `斜杠菜单片段「${name}」` };
        }),
      };
    }
    case "effects": {
      const list = asArray(contributes.effects);
      if (list.length === 0) return null;
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: list.map((raw) => {
          const entry = asRecord(raw);
          const name = nonEmpty(entry.id as string)
            ? (entry.id as string)
            : "(未命名)";
          return { name, example: `效果「${name}」随外观/阅读应用` };
        }),
      };
    }
    case "assets": {
      const list = asArray(contributes.assets);
      if (list.length === 0) return null;
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: list.map((raw) => {
          const entry = asRecord(raw);
          const name = nonEmpty(entry.id as string)
            ? (entry.id as string)
            : "(未命名)";
          return { name, example: `素材「${name}」供引用` };
        }),
      };
    }
    case "content": {
      const list = asArray(contributes.content);
      if (list.length === 0) return null;
      return {
        type,
        label: CONTRIBUTION_TYPE_LABELS[type],
        entries: list.map((raw) => {
          const entry = asRecord(raw);
          const name = nonEmpty(entry.id as string)
            ? (entry.id as string)
            : "(未命名)";
          return { name, example: `内容「${name}」供引用` };
        }),
      };
    }
    default:
      return null;
  }
}

/** 按包实际声明收集全部贡献分组（未声明类型不出现；空贡献返回空数组）。 */
export function collectContributions(
  pkg: ContributionPackage,
): ContributionGroup[] {
  return CONTRIBUTION_TYPES.map((type) => buildGroup(type, pkg)).filter(
    (g): g is ContributionGroup => g !== null,
  );
}

/** 贡献类别汇总文案（卸载确认卡用）：按实际声明拼接标签，空 → 「无贡献」。 */
export function contributionSummary(pkg: ContributionPackage): string {
  const hits = collectContributions(pkg).map((g) => g.label);
  return hits.length > 0 ? hits.join("、") : "无贡献";
}

/** 入口摘要卡用：每类贡献类型 + 条目名 + 是否含可试用入口。 */
export interface ContributionSummaryItem {
  type: ContributionType;
  label: string;
  names: string[];
  tryable: boolean;
}

export function summarizeContributions(
  pkg: ContributionPackage,
): ContributionSummaryItem[] {
  return collectContributions(pkg).map((g) => ({
    type: g.type,
    label: g.label,
    names: g.entries.map((e) => e.name),
    tryable: g.entries.some((e) => e.try !== undefined),
  }));
}
