import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXCALIDRAW_LANG,
  preferredExcalidrawLang,
  SUPPORTED_EXCALIDRAW_LANGS,
} from "../lib/excalidrawLocale";

describe("preferredExcalidrawLang", () => {
  it("无配置 / 空对象 → 缺省 zh-CN", () => {
    expect(preferredExcalidrawLang()).toBe(DEFAULT_EXCALIDRAW_LANG);
    expect(preferredExcalidrawLang(null)).toBe(DEFAULT_EXCALIDRAW_LANG);
    expect(preferredExcalidrawLang({})).toBe(DEFAULT_EXCALIDRAW_LANG);
  });

  it("空串 / 纯空白 → 缺省 zh-CN", () => {
    expect(preferredExcalidrawLang({ language: "" })).toBe(
      DEFAULT_EXCALIDRAW_LANG,
    );
    expect(preferredExcalidrawLang({ locale: "   " })).toBe(
      DEFAULT_EXCALIDRAW_LANG,
    );
  });

  it("从 language 读取受支持的语言码", () => {
    expect(preferredExcalidrawLang({ language: "en" })).toBe("en");
    expect(preferredExcalidrawLang({ language: "zh-TW" })).toBe("zh-TW");
    expect(preferredExcalidrawLang({ language: "ja-JP" })).toBe("ja-JP");
  });

  it("language 缺省时回落 locale", () => {
    expect(preferredExcalidrawLang({ locale: "fr-FR" })).toBe("fr-FR");
    expect(
      preferredExcalidrawLang({ language: "", locale: "de-DE" }),
    ).toBe("de-DE");
  });

  it("language 优先于 locale", () => {
    expect(
      preferredExcalidrawLang({ language: "en", locale: "fr-FR" }),
    ).toBe("en");
  });

  it("大小写 / 多余空白归一化后匹配白名单", () => {
    expect(preferredExcalidrawLang({ language: "  en  " })).toBe("en");
    expect(preferredExcalidrawLang({ language: "ZH-cn" })).toBe("zh-CN");
    expect(preferredExcalidrawLang({ language: "pt-br" })).toBe("pt-BR");
  });

  it("非法值（不在官方白名单）→ 缺省 zh-CN", () => {
    expect(preferredExcalidrawLang({ language: "xx-XX" })).toBe(
      DEFAULT_EXCALIDRAW_LANG,
    );
    expect(preferredExcalidrawLang({ language: "zh-HK" })).toBe(
      DEFAULT_EXCALIDRAW_LANG,
    );
    expect(preferredExcalidrawLang({ language: "not-a-lang" })).toBe(
      DEFAULT_EXCALIDRAW_LANG,
    );
  });

  it("非字符串值 → 缺省 zh-CN", () => {
    expect(
      preferredExcalidrawLang({ language: null, locale: undefined }),
    ).toBe(DEFAULT_EXCALIDRAW_LANG);
  });

  it("白名单含 zh-CN 与 en（离线 chunk 存在）", () => {
    expect(SUPPORTED_EXCALIDRAW_LANGS).toContain("zh-CN");
    expect(SUPPORTED_EXCALIDRAW_LANGS).toContain("en");
  });
});
