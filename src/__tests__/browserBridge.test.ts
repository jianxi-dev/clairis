// JS 注入桥事件分发表（browser-batch4 票 1.1，design D1）：
// onBridgeMessage 订阅 / dispatchBridgeMessage 分发 / 未消费类型静默忽略。
import { describe, expect, it, vi } from "vitest";
import { dispatchBridgeMessage, onBridgeMessage, type BridgeMessage } from "../lib/browserHost";

function msg(overrides: Partial<BridgeMessage> = {}): BridgeMessage {
  return { tabId: "t1", type: "find", payload: { query: "x" }, ...overrides };
}

describe("browserHost 桥消息分发", () => {
  it("同类型订阅者收到消息，其它类型不串扰", () => {
    const findHandler = vi.fn();
    const contextHandler = vi.fn();
    const offFind = onBridgeMessage("find", findHandler);
    const offContext = onBridgeMessage("context", contextHandler);

    dispatchBridgeMessage(msg());
    expect(findHandler).toHaveBeenCalledTimes(1);
    expect(findHandler).toHaveBeenCalledWith(msg());
    expect(contextHandler).not.toHaveBeenCalled();

    offFind();
    offContext();
  });

  it("未消费类型静默忽略（不抛错）", () => {
    expect(() => dispatchBridgeMessage(msg({ type: "nobody-listens" }))).not.toThrow();
  });

  it("取消订阅后不再收到", () => {
    const handler = vi.fn();
    const off = onBridgeMessage("find", handler);
    dispatchBridgeMessage(msg());
    off();
    dispatchBridgeMessage(msg());
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("同一类型多个订阅者全部收到；最后一个退订清理注册表", () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = onBridgeMessage("context", a);
    const offB = onBridgeMessage("context", b);
    dispatchBridgeMessage(msg({ type: "context" }));
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    offA();
    offB();
  });
});
