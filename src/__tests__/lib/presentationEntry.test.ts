import { describe, expect, it } from "vitest";
import {
  canPresent,
  resolvePresentationMedia,
} from "../../lib/presentation/entry";

describe("canPresent", () => {
  it("纯空白 / 空串不可进入", () => {
    expect(canPresent("")).toBe(false);
    expect(canPresent("   \n\n  ")).toBe(false);
  });

  it("有正文即可进入", () => {
    expect(canPresent("# 标题\n\n正文")).toBe(true);
  });

  it("非字符串不可进入", () => {
    expect(canPresent(null)).toBe(false);
    expect(canPresent(undefined)).toBe(false);
  });
});

describe("resolvePresentationMedia", () => {
  it("无文档路径时解析器恒返回 null", () => {
    const resolve = resolvePresentationMedia(null);
    expect(resolve("a.png")).toBeNull();
  });
});
