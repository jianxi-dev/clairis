import { afterEach, describe, expect, it } from "vitest";
import {
  docFieldTypesKey,
  migrateDocFieldTypes,
  readDocFieldTypes,
  writeDocFieldTypes,
} from "../../lib/docFieldTypes";

const DOC = "/Users/test/doc.md";

describe("docFieldTypes 持久化", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("写入后原样读回", () => {
    writeDocFieldTypes(DOC, { category: "date", status: "number" });
    expect(readDocFieldTypes(DOC)).toEqual({
      category: "date",
      status: "number",
    });
  });

  it("空映射删除键，读回空对象", () => {
    writeDocFieldTypes(DOC, { category: "date" });
    writeDocFieldTypes(DOC, {});
    expect(localStorage.getItem(docFieldTypesKey(DOC))).toBeNull();
    expect(readDocFieldTypes(DOC)).toEqual({});
  });

  it("损坏 JSON 视为无记录", () => {
    localStorage.setItem(docFieldTypesKey(DOC), "{bad");
    expect(readDocFieldTypes(DOC)).toEqual({});
  });

  it("非对象与未知类型被丢弃", () => {
    localStorage.setItem(docFieldTypesKey(DOC), JSON.stringify(["date"]));
    expect(readDocFieldTypes(DOC)).toEqual({});

    localStorage.setItem(
      docFieldTypesKey(DOC),
      JSON.stringify({ category: "date", note: "not-a-type" }),
    );
    expect(readDocFieldTypes(DOC)).toEqual({ category: "date" });
  });

  it("路径变更迁移覆盖到新键，旧键保留（#2337）", () => {
    writeDocFieldTypes("/a/old.md", { choice: "multiselect", phone: "phone" });
    migrateDocFieldTypes("/a/old.md", "/a/new.md");
    expect(readDocFieldTypes("/a/new.md")).toEqual({
      choice: "multiselect",
      phone: "phone",
    });
    expect(readDocFieldTypes("/a/old.md")).toEqual({
      choice: "multiselect",
      phone: "phone",
    });
  });

  it("迁移时新键已有类型优先，不覆盖（#2337）", () => {
    writeDocFieldTypes("/a/old.md", { choice: "multiselect", tags: "tags" });
    writeDocFieldTypes("/a/new.md", { choice: "select" });
    migrateDocFieldTypes("/a/old.md", "/a/new.md");
    expect(readDocFieldTypes("/a/new.md")).toEqual({
      choice: "select",
      tags: "tags",
    });
  });

  it("同键或空键迁移为无操作（#2337）", () => {
    writeDocFieldTypes("/a/old.md", { choice: "multiselect" });
    migrateDocFieldTypes("/a/old.md", "/a/old.md");
    migrateDocFieldTypes("", "/a/new.md");
    migrateDocFieldTypes("/a/old.md", "");
    expect(readDocFieldTypes("/a/new.md")).toEqual({});
  });
});