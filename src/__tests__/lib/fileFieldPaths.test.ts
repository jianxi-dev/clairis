import { describe, expect, it } from "vitest";
import {
  fileBaseName,
  fileDirName,
  resolveFilePath,
  toRelativePath,
} from "../../lib/fileFieldPaths";

describe("fileFieldPaths", () => {
  it("fileBaseName 取末段", () => {
    expect(fileBaseName("/a/b/c.pdf")).toBe("c.pdf");
    expect(fileBaseName("c.pdf")).toBe("c.pdf");
    expect(fileBaseName("https://x.com/a.png")).toBe("a.png");
    expect(fileBaseName("C:\\Users\\x\\a.pdf")).toBe("a.pdf");
  });

  it("fileDirName 取目录", () => {
    expect(fileDirName("/a/b/c.pdf")).toBe("/a/b");
    expect(fileDirName("c.pdf")).toBe("");
    expect(fileDirName("C:\\docs\\note.md")).toBe("C:/docs");
  });

  it("同目录绝对路径归一为文件名", () => {
    expect(toRelativePath("/doc/a.pdf", "/doc")).toBe("a.pdf");
  });

  it("子目录绝对路径归一为相对路径", () => {
    expect(toRelativePath("/doc/sub/a.pdf", "/doc")).toBe("sub/a.pdf");
  });

  it("跨目录绝对路径以 ../ 回溯", () => {
    expect(toRelativePath("/other/a.pdf", "/doc")).toBe("../other/a.pdf");
  });

  it("无目录或非绝对路径原样返回", () => {
    expect(toRelativePath("a.pdf", "")).toBe("a.pdf");
    expect(toRelativePath("rel/a.pdf", "/doc")).toBe("rel/a.pdf");
  });

  it("Windows 盘符路径：同盘归一，跨盘保留原值", () => {
    expect(toRelativePath("C:\\docs\\a.pdf", "C:\\docs")).toBe("a.pdf");
    expect(toRelativePath("D:\\other\\a.pdf", "C:\\docs")).toBe(
      "D:\\other\\a.pdf",
    );
  });

  it("resolveFilePath 解析相对值为绝对", () => {
    expect(resolveFilePath("sub/a.pdf", "/doc/note.md")).toBe("/doc/sub/a.pdf");
  });

  it("resolveFilePath 保留绝对路径与 URL", () => {
    expect(resolveFilePath("/abs/a.pdf", "/doc/note.md")).toBe("/abs/a.pdf");
    expect(resolveFilePath("https://x.com/a.pdf", "/doc/note.md")).toBe(
      "https://x.com/a.pdf",
    );
    expect(resolveFilePath("C:\\docs\\a.pdf", "C:\\docs\\note.md")).toBe(
      "C:\\docs\\a.pdf",
    );
  });

  it("Windows 文档目录拼相对值为 POSIX 绝对路径", () => {
    expect(resolveFilePath("sub\\a.pdf", "C:\\docs\\note.md")).toBe(
      "C:/docs/sub/a.pdf",
    );
  });

  it("无文档目录时相对值原样返回", () => {
    expect(resolveFilePath("a.pdf", "")).toBe("a.pdf");
  });
});
