# 设计 — image-viewer-controls-trim

- 移除 `ImageViewer` 控制条中的 `ViewerButton testid="image-view-reset"`。
- 检查 `RestoreOutlined` 是否仅此处使用：仅此处则从 `src/editors/icons.ts` 删除；仍被别处引用则保留。
- e2e：控件数量/顺序断言更新；新增「无复位按钮」与「点百分比仍复位」断言。
- 视觉锚点：无新增；控件减少。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2.2 | 图标集 | 仅删除未用图标，不新增 |
| 存储 | localStorage | `biaoyue:image-thumb-size` | 键与范围不变，本变更不写 |
| 校验 | PreviewView.tsx | `clampViewerScale` | 复位仍经同一夹取函数 |
| 桥接 | PreviewView.tsx | `preview-scale` CustomEvent | ⌘/Ctrl+0 复位通道不变 |
| 消费 | PreviewView.tsx | 控制条 | 移除复位按钮，百分比点击复位 |
| 回滚 | git revert | 纯前端 | 缺省回落：无持久状态，重开即默认 |
