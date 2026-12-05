# 设计 — image-viewer-thumbs-refine

## Decisions

### D1 尺寸条固定底部

- 抽屉 `display:flex; flexDirection:column`；网格容器 `flex:1; minHeight:0; overflowY:auto`；尺寸条 `flex:none; height:28px`，排在网格之后。
- 抽屉底部锚定，尺寸变大时向上生长；尺寸条位置与高度不变。

### D2 尺寸条视觉

- 新增类 `.image-thumb-size`：`accent-color: var(--app-text-3)`（默认灰）；`:hover` → `var(--app-accent)`。
- 不加裸色值（全部 token）。

### D3 缩略图顶部对齐

- 缩略图 `objectFit: cover; objectPosition: "top"`。

### D4 循环切换

- `goPrev/goNext` 取模；移除首尾禁用（按钮始终可用）；单图仍隐藏切换控件。
- 既有「首尾禁用」e2e 改为「循环」。

### D5 抽屉内上下键按行

- 网格列数 = `max(1, floor((gridInnerWidth + gap) / (thumbSize + gap)))`（用 grid 容器实测宽度）。
- 抽屉打开时：`↑/↓` 索引 ±列数并夹取（不越界）；`←/→` ±1 且循环。
- 抽屉关闭时：`↑/↓` 维持平移语义。

## 视觉锚点

- `design-system:§2.2`、`§5`、`§7.1`；尺寸条用语义 token，不新增数值。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§7.1 | 控件高沿用 | 尺寸条高 28 与 `--sf-ctrl-height` 同族 |
| 存储 | localStorage | `biaoyue:image-thumb-size` | 键与范围不变 |
| 校验 | PreviewView.tsx | `readThumbSize` | 96–240 夹取不变 |
| 桥接 | 无 | 无新 IPC | 复用 |
| 消费 | PreviewView.tsx | `ImageViewer` 抽屉 | 底部条 + 顶部裁切 + 行导航 |
| 回滚 | 无持久视图状态 | 仅 thumb-size | 缺省 132 |

## 风险

- 行导航依赖列数：窗口/尺寸变化时实时计算，避免陈旧。
- 循环切换后「首尾禁用」旧断言需同步改，避免误报。
