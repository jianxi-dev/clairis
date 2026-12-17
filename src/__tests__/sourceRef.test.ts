import { describe, expect, it } from "vitest";
import type { SourceLocator, SourceRef } from "../types";

/**
 * 票 2.3：SourceRef 结构契约。字段名必须与 Rust 侧
 * `#[serde(rename_all = "camelCase")]` 序列化结果逐一对齐。
 *
 * 顶层键集与 locator 子键集在此以类型级断言锁定：任何一侧增删字段，
 * 本文件会编译失败（`tsc --noEmit` 报错），从而阻止两套漂移。
 */

type Expect<T extends true> = T;
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

type SourceRefKeys = keyof SourceRef;
type ExpectedSourceRefKeys =
  | "sourceId"
  | "docKey"
  | "kind"
  | "title"
  | "locator"
  | "quote"
  | "revision"
  | "capturedAt";

type LocatorKeys = keyof SourceLocator;
type ExpectedLocatorKeys =
  | "sheet"
  | "range"
  | "headingPath"
  | "slide"
  | "shapeId"
  | "unitId";

type _SourceRefKeysMatch = Expect<Equal<SourceRefKeys, ExpectedSourceRefKeys>>;
type _LocatorKeysMatch = Expect<Equal<LocatorKeys, ExpectedLocatorKeys>>;

describe("SourceRef 结构契约（票 2.3）", () => {
  it("完整引用对象携带全部契约字段", () => {
    const ref: SourceRef = {
      sourceId: "local",
      docKey: "local:notes/a.md",
      kind: "markdown",
      title: "A",
      locator: {
        sheet: "Sheet1",
        range: "A1:B2",
        headingPath: ["第一章", "1.1"],
        slide: 3,
        shapeId: "shape-9",
        unitId: "p-12",
      },
      quote: "引文",
      revision: "a".repeat(64),
      capturedAt: "2026-12-17T10:00:00.000Z",
    };

    expect(Object.keys(ref).sort()).toEqual(
      [
        "capturedAt",
        "docKey",
        "kind",
        "locator",
        "quote",
        "revision",
        "sourceId",
        "title",
      ].sort(),
    );
    expect(Object.keys(ref.locator).sort()).toEqual(
      ["headingPath", "range", "shapeId", "sheet", "slide", "unitId"].sort(),
    );
  });

  it("locator 无字段时仍为空对象，形状稳定", () => {
    const ref: SourceRef = {
      sourceId: "local",
      docKey: "local:notes/a.md",
      kind: "markdown",
      title: "A",
      locator: {},
      quote: "",
      revision: "a".repeat(64),
      capturedAt: "2026-12-17T10:00:00.000Z",
    };

    expect(ref.locator).toEqual({});
    expect(Object.keys(ref.locator)).toHaveLength(0);
  });
});