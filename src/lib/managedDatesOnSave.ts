import {
  parseFrontmatter,
  writeFrontmatterOrdered,
  type FrontmatterField,
  type FrontmatterWriteResult,
} from "./frontmatter";

function localYmd(sec: number): string {
  const d = new Date(sec * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface ManagedDatesSaveResult extends FrontmatterWriteResult {
  changed: boolean;
}

/**
 * 首次保存时把缺失的 created / updated 与正文一起写回（D11）。
 *
 * - 只补缺失键；已存在的键原样保留，不覆盖。
 * - 两键在同一 frontmatter 块变更里一次性写入，调用方用单个 CM 事务派发，
 *   因而可一次撤销。
 * - created 取文件创建时间；不可用（null）时不写 created，updated 取保存时刻。
 */
export function withManagedDatesForSave(
  content: string,
  createdSec: number | null,
  updatedSec: number,
): ManagedDatesSaveResult {
  const parsed = parseFrontmatter(content);
  const present = new Set(parsed.fields.map((f) => f.key));
  const additions: FrontmatterField[] = [];
  if (!present.has("created") && createdSec !== null) {
    const value = localYmd(createdSec);
    additions.push({ key: "created", type: "date", value, display: value });
  }
  if (!present.has("updated")) {
    const value = localYmd(updatedSec);
    additions.push({ key: "updated", type: "date", value, display: value });
  }
  if (additions.length === 0) {
    return {
      text: content,
      from: parsed.start,
      to: parsed.end,
      block: parsed.block,
      changed: false,
    };
  }
  return {
    ...writeFrontmatterOrdered(content, [...parsed.fields, ...additions]),
    changed: true,
  };
}
