import type { FrontmatterType } from "./frontmatter";
import type { IconName } from "../ui/icons";

/**
 * 字段类型注册表（doc-property-field-types D2）。
 *
 * 唯一类型清单：选择区、类型菜单、设置页别名映射与模板编辑器全部从本表派生，
 * 不留第二份常量。Rust 侧 `config.rs` 的两处 `check_enum` 白名单与之同步，
 * 由 `src/__tests__/lib/propFieldTypes.test.ts` 读文件对账（差异严格为 0）。
 *
 * 顺序即选择区 / 菜单的显示顺序（12 类 + 列表 = 13 项）。
 */

/** 分组（选择区按此分组渲染）。 */
export type PropFieldGroup = "基础" | "选择" | "链接与联系" | "媒体" | "兼容";

/** YAML 存储形态（不改存储模型：新类型只落在既有四种形态上）。 */
export type PropFieldStorage = "string" | "number" | "boolean" | "string[]";

/** 注册表内类型 id（不含 unknown 收编态）。 */
export type PropFieldTypeId = Exclude<FrontmatterType, "unknown">;

export interface PropFieldType {
  id: PropFieldTypeId;
  label: string;
  group: PropFieldGroup;
  storage: PropFieldStorage;
  icon: IconName;
}

export const PROP_FIELD_TYPES: readonly PropFieldType[] = [
  { id: "text", label: "文本", group: "基础", storage: "string", icon: "text" },
  { id: "number", label: "数字", group: "基础", storage: "number", icon: "fieldNumber" },
  { id: "date", label: "日期", group: "基础", storage: "string", icon: "calendar" },
  { id: "datetime", label: "日期时间", group: "基础", storage: "string", icon: "clock" },
  { id: "tags", label: "标签", group: "选择", storage: "string[]", icon: "fieldTags" },
  { id: "select", label: "单选", group: "选择", storage: "string", icon: "fieldSelect" },
  { id: "multiselect", label: "多选", group: "选择", storage: "string[]", icon: "fieldMultiselect" },
  { id: "boolean", label: "开关", group: "选择", storage: "boolean", icon: "fieldSwitch" },
  { id: "url", label: "网址", group: "链接与联系", storage: "string", icon: "fieldUrl" },
  { id: "phone", label: "电话", group: "链接与联系", storage: "string", icon: "fieldPhone" },
  { id: "email", label: "电子邮件", group: "链接与联系", storage: "string", icon: "fieldEmail" },
  { id: "file", label: "文件和媒体", group: "媒体", storage: "string[]", icon: "attachment" },
  { id: "array", label: "列表", group: "兼容", storage: "string[]", icon: "fieldList" },
];

/** 全部类型 id（注册表 13 项，不含 unknown 收编态）。 */
export const PROP_FIELD_TYPE_IDS: readonly PropFieldTypeId[] =
  PROP_FIELD_TYPES.map((t) => t.id);

const TYPE_BY_ID: ReadonlyMap<FrontmatterType, PropFieldType> = new Map(
  PROP_FIELD_TYPES.map((t) => [t.id, t]),
);

/** 是否为注册表内的类型 id。 */
export function isPropFieldType(value: string): value is FrontmatterType {
  return TYPE_BY_ID.has(value as FrontmatterType);
}

/** 旧类型归一：历史配置中的 checkbox 收敛为 boolean（UI 不再暴露 checkbox）。 */
export function normalizePropFieldType(value: string): FrontmatterType | null {
  if (value === "checkbox") return "boolean";
  return isPropFieldType(value) ? value : null;
}

/** 类型中文名；未识别（含 unknown）返回「未识别」。 */
export function propFieldLabel(type: FrontmatterType): string {
  return TYPE_BY_ID.get(type)?.label ?? "未识别";
}

/** 类型图标概念键；未识别（含 unknown）返回「question」。 */
export function propFieldIcon(type: FrontmatterType): IconName {
  return TYPE_BY_ID.get(type)?.icon ?? "question";
}

/** 按分组返回类型（组序 = 首次出现顺序，组内保持注册表顺序）。 */
export function propFieldTypesByGroup(): {
  group: PropFieldGroup;
  types: readonly PropFieldType[];
}[] {
  const groups: PropFieldGroup[] = [];
  const byGroup = new Map<PropFieldGroup, PropFieldType[]>();
  for (const t of PROP_FIELD_TYPES) {
    if (!byGroup.has(t.group)) {
      byGroup.set(t.group, []);
      groups.push(t.group);
    }
    byGroup.get(t.group)!.push(t);
  }
  return groups.map((group) => ({ group, types: byGroup.get(group)! }));
}
