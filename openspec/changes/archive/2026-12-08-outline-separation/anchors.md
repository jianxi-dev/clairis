# 验收锚点 — outline-separation

## R-1 大纲浮层边框加深与内容色阶降级

浮层未钉住与钉住态均绘制 1px `--app-border-strong` 边框，与正文纸面区分；条目默认文字取 `--app-text-3`，不高于次级文字档；悬停 / 当前项仍提亮到 `--app-text`。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 未钉住态浮层边框宽度 | 计算 `border-width` = 1px | 用户原话「大纲或加强边框线深度」 |
| A-1.2 | exact | 钉住态浮层边框宽度与颜色 | 计算 `border-width` = 1px 且 `border-color` 等于 `--app-border-strong` 解析值 | 用户原话「加强边框线深度」 |
| A-1.3 | exact | 边框色与浮层底色不同 | `border-color` 不含与浮层 `background-color` 相同的 1px 描边值 | 一手观察：现状未钉住 `border:0`，与正文同为 `--app-surface` |
| A-1.4 | exact | 条目默认文字色阶 | 计算 `color` 等于 `--app-text-3` 解析值，且不等于 `--app-text` 解析值 | 用户原话「降低窗口内容的颜色深度」 |
| A-1.5 | state-machine | 悬停 / 当前项高亮 | 悬停项与 `data-current="true"` 项计算 `color` 等于 `--app-text` 解析值 | 用户原话「能与正文颜色有区分就好」+ E-10 滚动高亮 |
| A-1.6 | exact | 其余浮层性质不变 | 浮层 `box-shadow` 仍严格等于 `--shadow-panel` 解析值；宽度 240px、`z-index` 30 不变 | 用户原话「不要调整其他的」 |
