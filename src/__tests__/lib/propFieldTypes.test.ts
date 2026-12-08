import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  PROP_FIELD_TYPES,
  PROP_FIELD_TYPE_IDS,
  isPropFieldType,
  normalizePropFieldType,
  propFieldIcon,
  propFieldLabel,
  propFieldTypesByGroup,
} from "../../lib/propFieldTypes";
import { ICONS } from "../../ui/icons";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG_RS = resolve(HERE, "../../../src-tauri/src/config.rs");

const EXPECTED_ORDER = [
  "text",
  "number",
  "date",
  "datetime",
  "tags",
  "select",
  "multiselect",
  "boolean",
  "url",
  "phone",
  "email",
  "file",
  "array",
] as const;

const EXPECTED_LABELS: Record<string, string> = {
  text: "文本",
  number: "数字",
  date: "日期",
  datetime: "日期时间",
  tags: "标签",
  select: "单选",
  multiselect: "多选",
  boolean: "开关",
  url: "网址",
  phone: "电话",
  email: "电子邮件",
  file: "文件和媒体",
  array: "列表",
};

const EXPECTED_GROUPS: Record<string, string> = {
  text: "基础",
  number: "基础",
  date: "基础",
  datetime: "基础",
  tags: "选择",
  select: "选择",
  multiselect: "选择",
  boolean: "选择",
  url: "链接与联系",
  phone: "链接与联系",
  email: "链接与联系",
  file: "媒体",
  array: "兼容",
};

describe("字段类型注册表", () => {
  it("恰好 13 项且 id 唯一", () => {
    expect(PROP_FIELD_TYPES).toHaveLength(13);
    const ids = PROP_FIELD_TYPES.map((t) => t.id);
    expect(new Set(ids).size).toBe(13);
  });

  it("顺序与预期一致", () => {
    expect(PROP_FIELD_TYPES.map((t) => t.id)).toEqual([...EXPECTED_ORDER]);
    expect([...PROP_FIELD_TYPE_IDS]).toEqual([...EXPECTED_ORDER]);
  });

  it("label / group 与预期映射一致", () => {
    for (const t of PROP_FIELD_TYPES) {
      expect(t.label).toBe(EXPECTED_LABELS[t.id]);
      expect(t.group).toBe(EXPECTED_GROUPS[t.id]);
    }
  });

  it("每个 icon 概念键都存在于 ICONS", () => {
    for (const t of PROP_FIELD_TYPES) {
      expect(ICONS[t.icon], `${t.id} 的图标 ${t.icon} 应存在`).toBeTruthy();
    }
  });

  it("旧 checkbox 归一为 boolean", () => {
    expect(normalizePropFieldType("checkbox")).toBe("boolean");
    expect(normalizePropFieldType("boolean")).toBe("boolean");
    expect(normalizePropFieldType("unknown")).toBeNull();
    expect(normalizePropFieldType("not-a-type")).toBeNull();
  });

  it("unknown 收编态：label「未识别」、icon「question」", () => {
    expect(propFieldLabel("unknown")).toBe("未识别");
    expect(propFieldIcon("unknown")).toBe("question");
    expect(isPropFieldType("unknown")).toBe(false);
    expect(isPropFieldType("text")).toBe(true);
  });

  it("按分组返回且组内保持注册表顺序", () => {
    const groups = propFieldTypesByGroup();
    const flat = groups.flatMap((g) =>
      g.types.map((t) => [t.id, g.group] as const),
    );
    expect(flat.map(([id]) => id)).toEqual([...EXPECTED_ORDER]);
    for (const [id, group] of flat) {
      expect(group).toBe(EXPECTED_GROUPS[id]);
    }
  });
});

describe("注册表 ↔ Rust 白名单对账", () => {
  const source = readFileSync(CONFIG_RS, "utf8");

  function enumArray(field: string): string[] {
    const marker = `"${field}"`;
    const at = source.indexOf(marker);
    expect(at, `config.rs 应含 ${field}`).toBeGreaterThan(-1);
    const open = source.indexOf("[", at);
    let depth = 0;
    let end = open;
    for (let i = open; i < source.length; i += 1) {
      if (source[i] === "[") depth += 1;
      else if (source[i] === "]") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const block = source.slice(open, end + 1);
    return [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  }

  it("propTemplates.fields.type 白名单 = 注册表 + unknown + legacy checkbox", () => {
    const values = enumArray("propTemplates.fields.type");
    expect([...values].sort()).toEqual(
      [...PROP_FIELD_TYPE_IDS, "unknown", "checkbox"].sort(),
    );
  });

  it("propAliasMap.value 白名单 = 注册表 + legacy checkbox，不含 unknown", () => {
    const values = enumArray("propAliasMap.value");
    expect(values).not.toContain("unknown");
    expect([...values].sort()).toEqual(
      [...PROP_FIELD_TYPE_IDS, "checkbox"].sort(),
    );
  });

  it("注册表每个 id 都出现在 config.rs 中", () => {
    for (const id of PROP_FIELD_TYPE_IDS) {
      expect(source, `${id} 应出现在 config.rs`).toContain(`"${id}"`);
    }
  });
});
