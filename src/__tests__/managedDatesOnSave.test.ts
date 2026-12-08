import { describe, expect, it } from "vitest";
import { withManagedDatesForSave } from "../lib/managedDatesOnSave";

const ymd = (sec: number) => {
  const d = new Date(sec * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

describe("withManagedDatesForSave（D11）", () => {
  const created = 1718956800;
  const updated = 1719043200;

  it("两键都缺失：一次性补 created / updated，正文不动", () => {
    const doc = "---\ntitle: 无日期\n---\n\n# 正文\n";
    const r = withManagedDatesForSave(doc, created, updated);
    expect(r.changed).toBe(true);
    expect(r.text).toContain(`created: ${ymd(created)}`);
    expect(r.text).toContain(`updated: ${ymd(updated)}`);
    expect(r.text).toContain("# 正文");
  });

  it("已存在键不覆盖，只补缺失项", () => {
    const doc =
      "---\ntitle: 已存在\ncreated: 2020-01-01\n---\n\n# 正文\n";
    const r = withManagedDatesForSave(doc, created, updated);
    expect(r.text).toContain("created: 2020-01-01");
    expect(r.text).toContain(`updated: ${ymd(updated)}`);
    expect(r.text).not.toContain(`created: ${ymd(created)}`);
  });

  it("两键都存在：不产生变更", () => {
    const doc =
      "---\ntitle: 完整\ncreated: 2020-01-01\nupdated: 2020-01-02\n---\n\n# 正文\n";
    const r = withManagedDatesForSave(doc, created, updated);
    expect(r.changed).toBe(false);
    expect(r.text).toBe(doc);
  });

  it("created 不可用：不生成 created，只补 updated", () => {
    const doc = "---\ntitle: 无创建时间\n---\n\n# 正文\n";
    const r = withManagedDatesForSave(doc, null, updated);
    expect(r.changed).toBe(true);
    expect(r.text).not.toContain("created:");
    expect(r.text).toContain(`updated: ${ymd(updated)}`);
  });

  it("无 frontmatter：在正文前新建块，正文保留", () => {
    const doc = "# 只有正文\n";
    const r = withManagedDatesForSave(doc, created, updated);
    expect(r.changed).toBe(true);
    expect(r.text.startsWith("---\n")).toBe(true);
    expect(r.text).toContain(`created: ${ymd(created)}`);
    expect(r.text.endsWith("# 只有正文\n")).toBe(true);
  });
});
