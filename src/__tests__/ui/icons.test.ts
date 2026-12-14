import { describe, expect, it } from "vitest";
import { ICONS, iconSvg, type IconDef } from "../../ui/icons";

/**
 * IconDef 契约（icon-system-v3-redraw 1.1 / 3.2）。
 *
 * `d`（实心）/ `s`（描边）/ `parts`（多段）至少存在其一。
 * 全空的条目会让 `Icon` 渲染出空白 path，等于把图标弄丢。
 */
describe("IconDef 双字段契约", () => {
  it("每个 IconDef 至少存在 d / s / parts 之一", () => {
    for (const [name, def] of Object.entries(ICONS) as Array<
      [string, IconDef]
    >) {
      const hasSingle = (def.d ?? def.s ?? "").length > 0;
      const hasParts = (def.parts ?? []).some(
        (part) => (part.d ?? part.s ?? "").length > 0,
      );
      expect(hasSingle || hasParts, `${name} 缺 d/s/parts`).toBe(true);
    }
  });

  it("每个 IconDef 都有非空 label", () => {
    for (const [name, def] of Object.entries(ICONS) as Array<
      [string, IconDef]
    >) {
      expect(def.label.trim().length, `${name} label 为空`).toBeGreaterThan(0);
    }
  });

  it("iconSvg 描边图标带 stroke，实心图标不带", () => {
    const stroke = iconSvg("close");
    expect(stroke).toContain('stroke="currentColor"');
    expect(stroke).toContain('fill="none"');
    const fill = iconSvg("more");
    expect(fill).not.toContain('stroke="currentColor"');
    expect(fill).toContain('fill="currentColor"');
  });

  it("iconSvg 默认 22px，parts 保留虚线", () => {
    expect(iconSvg("close")).toContain('width="22"');
    expect(iconSvg("splitRight")).toContain('stroke-dasharray="2 2"');
  });

  it("iconSvg 显式尺寸生效", () => {
    expect(iconSvg("playlist", 36)).toContain('width="36"');
    expect(iconSvg("playlist", 36)).toContain('height="36"');
  });

  it("导出族三项各为独立形状，不复用 file/folder/markdown", () => {
    const trio = [ICONS.exportWord.s, ICONS.exportZip.s, ICONS.exportMdpkg.s];
    for (const s of trio) {
      expect((s ?? "").length, "导出族图标缺形状").toBeGreaterThan(0);
    }
    expect(new Set(trio).size).toBe(3);
    const generic = [ICONS.file.s, ICONS.folder.s, ICONS.markdown.s];
    for (const s of trio) {
      expect(generic).not.toContain(s);
    }
  });

  it("格式刷为直立宽扁刷剪影（顶部环柄 + 水平刷带 + 底部小尾）", () => {
    const s = ICONS.formatPainter.s ?? "";
    // 顶部环柄：x 9.5..14.5、y 3.2..6.5 的闭合圆角矩形。
    expect(s).toContain("M9.5 3.2h5");
    expect(s).toContain("V4.4a1.2 1.2 0 0 1 1.2-1.2z");
    // 刷体：x 2.6..21.4 的宽矩形，横带线把它分成上下两格。
    expect(s).toContain("M4 10.4h16");
    expect(s).toContain("M4 14.2h16");
    // 底部小尾：右下凸出的小矩形。
    expect(s).toContain("M13.6 18.4h2.6");
  });

  it("格式刷与清除格式（eraser）不是同一套图形", () => {
    expect(ICONS.formatPainter.s).not.toBe(ICONS.eraser.s);
  });

  it("随机播放为经典 shuffle 形：交叉曲线 + 两个实心三角箭头", () => {
    const parts = ICONS.loopShuffle.parts ?? [];
    const stroke = parts.find((p) => p.s)?.s ?? "";
    const fill = parts.find((p) => p.d)?.d ?? "";
    expect(stroke, "shuffle 缺描边曲线").toContain("M3.5 6.5h2.7l8.6 11h2.7");
    expect(stroke).toContain("M3.5 17.5h2.7l8.6-11h2.7");
    expect(fill.match(/z/g) ?? [], "shuffle 缺实心三角箭头").toHaveLength(2);
    expect(fill).toContain("M18.6 4.2l3.4 3.3-3.4 3.3z");
    expect(fill).toContain("M18.6 16.5l3.4 3.3-3.4 3.3z");
  });
});

// IconDef 可能把子路径放在 parts 而非 d/s，去重要覆盖两种存法。
function pathsOf(def: IconDef): string[] {
  const parts = def.parts ?? [{ d: def.d, s: def.s, dash: def.dash }];
  return parts.flatMap((part) =>
    [
      part.d,
      part.s,
      part.dash ? `dash:${part.dash}` : "",
    ].filter((v): v is string => !!v),
  );
}

describe("播放角标与截图/视频文件型不复用图形", () => {
  it("播放（play）有一条非空图形，与截图（camera）无相同子路径", () => {
    const play = pathsOf(ICONS.play);
    const camera = pathsOf(ICONS.camera);
    expect(play).toHaveLength(1);
    expect(play[0].trim().length).toBeGreaterThan(0);
    for (const d of play) {
      expect(camera, "播放角标不得复用截图图形").not.toContain(d);
    }
  });

  it("播放 / 截图 / 视频文件型三者两两不同形", () => {
    const play = pathsOf(ICONS.play);
    const camera = pathsOf(ICONS.camera);
    const video = pathsOf(ICONS.video);
    const all = [...play, ...camera, ...video];
    expect(new Set(all).size, "不同概念复用了同一条 path").toBe(all.length);
  });
});

describe("不同概念不复用图标 path（#911）", () => {
  it("「移动到」为纯右折箭头单段，且与 folder/locate 的 path 两两不同", () => {
    const move = pathsOf(ICONS.moveTo);
    expect(move).toHaveLength(1);
    expect(move[0]).toContain("a5 5 0 0 1 5 5");
    for (const other of ["folder", "locate"] as const) {
      for (const d of pathsOf(ICONS[other])) {
        expect(move, `移动到复用了 ${other} 的 path`).not.toContain(d);
      }
    }
  });

  it("全量图标表内无两个概念共用同一套图形", () => {
    // 规则：不同概念不得整体复用同一图标；允许共享子路径（如 zoomIn/zoomOut
    // 共用镜片圆，靠手柄区分），但整套 path 签名必须唯一。
    const owners = new Map<string, string[]>();
    for (const [name, def] of Object.entries(ICONS) as Array<
      [string, IconDef]
    >) {
      const signature = pathsOf(def).join("|");
      owners.set(signature, [...(owners.get(signature) ?? []), name]);
    }
    const dup = [...owners.entries()]
      .filter(([, names]) => names.length > 1)
      .map(([sig, names]) => `${names.join("/")}: ${sig.slice(0, 40)}`);
    expect(dup, `整体复用图标: ${dup.join(" | ")}`).toHaveLength(0);
  });
});
