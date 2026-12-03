/* 正文搜索命中持久高亮（#1841 / D6）。
 *
 * 自研搜索浮窗（#981）只向编辑器派发 `selection + scrollIntoView`，从不派发
 * 搜索装饰；CM6 内置 `searchKeymap` / 搜索装饰早于 #981 被移除，于是正文里
 * 多次出现的词不会持久高亮。这里补一个独立 StateField：浮窗把命中区间
 * （文档偏移，与 CM6 `doc` 同源）作为 effect 派发，字段据此生成
 * `Decoration.mark({ class: "cm-search-hit" })`。
 *
 * 与 `editors/decorations/` 的块装饰并存：两者都是 `DecorationSet` 字段，
 * 各自 `EditorView.decorations.from(field)` 提供，互不覆盖。
 */
import {
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Transaction,
} from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import {
  markSearchProbe,
  markSearchProbeDom,
} from "../utils/searchHighlightProbe";

/** 命中区间（文档偏移）；`null` 表示清除全部正文高亮。 */
export const setSearchHighlight = StateEffect.define<
  { from: number; to: number }[] | null
>();

/**
 * 正文搜索高亮字段。
 *
 * 文档变更时先按 `tr.changes` 映射既有装饰，再应用本次事务里的
 * `setSearchHighlight` effect（后到的 effect 覆盖先到的）。区间做 `from < to`
 * 与文档边界防护，避免越界或倒置区间让 `Decoration.set` 抛错。
 *
 * 导出给装饰层（`decorations/index.ts`）读取同一份命中区间——表格 widget
 * 消费它渲染单元格内命中标记，不另立命中状态源。
 */
export const searchHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(deco, tr: Transaction) {
    let next = deco.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setSearchHighlight)) continue;
      // 真机 DEV 探针（#2031）：field 是否收到 effect、收到多少区间。
      markSearchProbe("FIELD_EFFECT", {
        rangesCount: effect.value?.length ?? 0,
        null: effect.value === null,
      });
      if (effect.value === null) {
        next = Decoration.none;
        continue;
      }
      const docLength = tr.state.doc.length;
      const ranges = effect.value
        .filter(
          (range) =>
            range.from < range.to && range.from >= 0 && range.to <= docLength,
        )
        .map((range) =>
          Decoration.mark({ class: "cm-search-hit" }).range(
            range.from,
            range.to,
          ),
        );
      next = Decoration.set(ranges, true);
    }
    // 真机 DEV 探针（#2031）：每次相关事务后记录 DOM 渲染结果。
    markSearchProbeDom(next.size);
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** 装配进编辑器的扩展：编辑态与源码态都生效（不放进 decorCompartment）。 */
export function searchHighlightExtension(): Extension {
  return searchHighlightField;
}

/**
 * 从字段读回当前命中区间（文档偏移），供表格 widget 渲染单元格内标记。
 *
 * 字段存的是 `Decoration.mark` 集合，这里把范围原样取回——表格消费的与
 * 正文标记是同一份区间，不另立状态源。字段不存在（源码态没装该扩展）时
 * 返回空数组。
 */
export function searchHitRanges(state: EditorState): { from: number; to: number }[] {
  const deco = state.field(searchHighlightField, false);
  if (!deco) return [];
  const ranges: { from: number; to: number }[] = [];
  const cursor = deco.iter();
  while (cursor.value) {
    ranges.push({ from: cursor.from, to: cursor.to });
    cursor.next();
  }
  return ranges;
}
