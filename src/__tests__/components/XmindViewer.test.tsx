import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import XmindViewer, {
  type OutlineTopic,
} from "../../components/Content/XmindViewer";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    invokeMock(cmd, args),
}));

/** 构造受控大纲节点（字段与 Rust OutlineTopic camelCase 对齐）。 */
const TOPIC = (title: string, children: OutlineTopic[] = []): OutlineTopic => ({
  title,
  children,
});

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("XmindViewer 只读渲染", () => {
  it("渲染根标题与子主题层级（嵌套列表）", async () => {
    invokeMock.mockResolvedValue([
      TOPIC("根标题", [
        TOPIC("子主题一", [TOPIC("孙主题")]),
        TOPIC("子主题二"),
      ]),
    ]);
    const { container } = render(<XmindViewer filePath="/tmp/a.xmind" />);
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xmind-viewer-content"]'),
      ).not.toBeNull();
    });
    const titles = Array.from(
      container.querySelectorAll('[data-testid="xmind-topic-title"]'),
    ).map((el) => el.textContent);
    expect(titles).toEqual(["根标题", "子主题一", "孙主题", "子主题二"]);
    // 层级：根 depth 0，子 depth 1，孙 depth 2
    const depths = Array.from(
      container.querySelectorAll('[data-testid="xmind-topic"]'),
    ).map((el) => el.getAttribute("data-depth"));
    expect(depths).toEqual(["0", "1", "2", "1"]);
  });

  it("子主题可折叠展开（点 toggle 收起再展开）", async () => {
    invokeMock.mockResolvedValue([
      TOPIC("根标题", [TOPIC("子主题一", [TOPIC("孙主题")])]),
    ]);
    const { container, getAllByTestId } = render(
      <XmindViewer filePath="/tmp/a.xmind" />,
    );
    await waitFor(() => {
      expect(
        container.querySelector('[data-testid="xmind-viewer-content"]'),
      ).not.toBeNull();
    });
    // 默认展开（depth<2）
    expect(container.textContent).toContain("孙主题");
    // 收起根（第一个 toggle 是根节点的）
    fireEvent.click(getAllByTestId("xmind-toggle")[0]);
    await waitFor(() => {
      expect(container.textContent).not.toContain("孙主题");
    });
    // 再展开
    fireEvent.click(getAllByTestId("xmind-toggle")[0]);
    await waitFor(() => {
      expect(container.textContent).toContain("孙主题");
    });
  });

  it("只读：无 contenteditable、无 CM6 编辑器、无文本输入控件", async () => {
    invokeMock.mockResolvedValue([TOPIC("根标题", [TOPIC("子主题")])]);
    const { container } = render(<XmindViewer filePath="/tmp/a.xmind" />);
    await waitFor(() => {
      expect(container.querySelector("ul")).not.toBeNull();
    });
    expect(container.querySelector("[contenteditable]")).toBeNull();
    expect(container.querySelector(".cm-editor")).toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("空思维导图显示空态提示", async () => {
    invokeMock.mockResolvedValue([]);
    const { container } = render(<XmindViewer filePath="/tmp/a.xmind" />);
    await waitFor(() => {
      expect(container.textContent).toContain("空思维导图");
    });
  });

  it("读取失败显示可读错误态", async () => {
    invokeMock.mockRejectedValue(
      "不是有效的 XMind 思维导图（缺少 content.json / content.xml）",
    );
    const { container } = render(<XmindViewer filePath="/tmp/bad.xmind" />);
    await waitFor(() => {
      expect(container.textContent).toContain("不是有效的 XMind 思维导图");
    });
  });

  it("无路径显示占位，不发起读取", async () => {
    const { container } = render(<XmindViewer filePath={null} />);
    expect(container.textContent).toContain("文件路径缺失");
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
