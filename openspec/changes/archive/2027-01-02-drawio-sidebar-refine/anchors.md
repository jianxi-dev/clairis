# 验收锚点 — drawio-sidebar-refine

> 无原型 change；来源为用户二轮一手反馈与 design D1–D5。

## R-1 多分类展开与磁贴常驻（design D4）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 磁贴常驻且可同时展开多个分类 | 默认 2 列磁贴可见；点击「基本」后磁贴仍可见、基本分类内容在磁贴下方可见；再点击「流程图」后两分类内容均可见（`[data-biaoyue-expanded="1"]` 数量 ≥2）；再次点击「基本」收起且磁贴仍可见 | 决策:D4;一手观察:反馈#5 |
| A-1.2 | state-machine | 磁贴页直接折叠/展开所有 | 未进入任何独占分类时（磁贴可见）点击展开所有：所有可见分类展开且磁贴仍在；点击折叠所有：展开分类数 = 0 且磁贴仍在 | 决策:D4;一手观察:反馈#5 |
| A-1.3 | state-machine | 瀑布标题与磁贴状态对称 | 点击某分类磁贴展开后磁贴 `aria-expanded=true`；点击该分类原始标题折叠后磁贴 `aria-expanded=false`；点击标题展开后恢复 true | 决策:D4;一手观察:反馈#5 |

## R-2 搜索清除、三图标与便笺本（design D1/D2/D3）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 三图标小尺寸、默认灰与折叠形态 | 三个 `.biaoyue-sidebar-action` 宽高 22px、SVG 宽高 14px；默认 `color` 为次文本灰色且非主强调色；折叠所有图标 path 含向内箭头 `M4 14h6v6`；展开所有 path 含向外箭头 `M15 3h6v6` | 决策:D1;一手观察:反馈#1 |
| A-2.2 | state-machine | 搜索/清除图标位于输入右侧且清除生效 | 搜索图标/清除 img 位于输入框右边缘内侧、三操作图标之前且 `pointer-events:auto`；输入「矩形」Enter 显示结果后点击清除图标：输入值为空、`biaoyue-searching` 移除、磁贴恢复、之前展开分类恢复 | 决策:D3;一手观察:反馈#3 |
| A-2.3 | exact | 便笺本默认第一 | 无已保存 libraryOrder 时首个磁贴 aria-label 严格等于 `"便笺本"`，瀑布 DOM 中 `L.scratchpad` 标题索引 = 0（位于所有分类之前） | 决策:D2;一手观察:反馈#2 |

## R-3 磁贴拖拽排序与持久化（design D2）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 磁贴拖拽重排并同步瀑布 | 将第 1 个磁贴拖到第 3 个之后：磁贴顺序按新顺序排列，DOM 中对应 palette 标题顺序一致；随后读取 `mxSettings.getLibraryOrder()` 前几项与磁贴顺序一致 | 决策:D2;一手观察:反馈#4 |
| A-3.2 | state-machine | 点击与拖拽区分、原瀑布拖拽不回归 | 磁贴微小移动 (<5px) 仍按点击展开；拖拽不触发展开；拖动瀑布标题后磁贴顺序同步 | 决策:D2;一手观察:反馈#4 |
