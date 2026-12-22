// browser-agent-actions-6b：浏览器动作层纯前端模型测试。
// 覆盖 appNotice 通知动作模型（票 3.2 / D6）与确认卡动作标签（票 2.2 / D4）。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearAppNotice,
  getAppNotice,
  notifyApp,
  resetAppNotice,
  subscribeAppNotice,
  type AppNotice,
} from "../lib/appNotice";

describe("appNotice 通知动作模型（票 3.2）", () => {
  beforeEach(() => {
    resetAppNotice();
  });

  it("notifyApp 带 action 时保留 label 与 path", () => {
    notifyApp("下载完成：/Downloads/report.docx", {
      label: "用标月打开",
      path: "/Downloads/report.docx",
    });
    const notice = getAppNotice();
    expect(notice).not.toBeNull();
    expect(notice?.text).toBe("下载完成：/Downloads/report.docx");
    expect(notice?.action?.label).toBe("用标月打开");
    expect(notice?.action?.path).toBe("/Downloads/report.docx");
  });

  it("notifyApp 无 action 时 action 为 undefined", () => {
    notifyApp("下载失败：https://example.com/a.zip");
    const notice = getAppNotice();
    expect(notice?.action).toBeUndefined();
  });

  it("相同文本去重不产生新通知（action 不覆盖）", () => {
    const seen: Array<AppNotice | null> = [];
    const off = subscribeAppNotice(() => seen.push(getAppNotice()));
    notifyApp("下载完成：/a.xlsx", { label: "用标月打开", path: "/a.xlsx" });
    notifyApp("下载完成：/a.xlsx", { label: "用标月打开", path: "/a.xlsx" });
    off();
    expect(seen.length).toBe(1);
  });

  it("不同文本推进 seq 并替换 action", () => {
    notifyApp("下载完成：/a.xlsx", { label: "用标月打开", path: "/a.xlsx" });
    const first = getAppNotice();
    notifyApp("下载失败：/b.zip");
    const second = getAppNotice();
    expect(second?.seq).toBe((first?.seq ?? 0) + 1);
    expect(second?.text).toBe("下载失败：/b.zip");
    expect(second?.action).toBeUndefined();
  });

  it("clearAppNotice 清空当前提示；resetAppNotice 清空去重记忆后同文本可再次通知", () => {
    notifyApp("下载完成：/a.docx", { label: "用标月打开", path: "/a.docx" });
    clearAppNotice();
    expect(getAppNotice()).toBeNull();
    // 去重记忆仍在：同文本再次 notify 是 no-op
    notifyApp("下载完成：/a.docx", { label: "用标月打开", path: "/a.docx" });
    expect(getAppNotice()).toBeNull();
    // reset 清空去重记忆与 seq：同文本可再次通知，seq 重新从 1 起
    resetAppNotice();
    notifyApp("下载完成：/a.docx", { label: "用标月打开", path: "/a.docx" });
    expect(getAppNotice()?.seq).toBe(1);
    expect(getAppNotice()?.action?.label).toBe("用标月打开");
  });
});
