# 验收锚点 — media-player-theme-switch

锚点来源：用户 2026-12-02 请求（spec issue #1973）+ 输入对账确认（全按默认）+ design.md D1–D4 与「数据面」。R-1…R-4 对应 tasks.md 1.1–1.2。

## R-1 默认媒体表面固定暗色

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 浅色应用主题、媒体主题缺省时，播放器容器的媒体主题作用域属性 | "dark" | #1973 用户原话 / design D2 |
| A-1.2 | exact | 固暗档下播放器计算背景色等于暗色 --app-bg | #131316 | #1973 / design D2 |
| A-1.3 | exact | 固暗档下控制条文字计算色等于暗色 --app-text | #d8dade | #1973 / design D2 |

## R-2 跟随应用主题档

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 关闭开关后媒体主题作用域由 dark 迁移到 follow（属性移除） | "dark → follow" | #1973 / design D4 |
| A-2.2 | exact | 跟随档浅色应用主题下播放器计算背景色等于浅色 --app-bg | #f7f7f6 | #1973 / design D2 |
| A-2.3 | exact | 深色应用主题下固定暗色与跟随两档播放器背景色差值 | 0 | design D2 |

## R-3 配置项与校验

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 配置缺省或未知值归一化后的 mediaTheme | "dark" | design D1 |
| A-3.2 | exact | 非法值 "light" 写入被拒绝后用户配置中含该写入的次数 | 0 | design D1 / configuration CF-4 |
| A-3.3 | exact | 写入 "follow" 后重新读取的有效值 | "follow" | design D1 |
| A-3.4 | state-machine | 写前快照恢复后 mediaTheme 回到旧值 | "follow → dark" | design D1 |

## R-4 body 浮层同源取色

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | exact | 固暗档下倍速菜单计算背景色等于暗色 --app-surface | #1a1b1e | #1973 / design D3 |
| A-4.2 | exact | 固暗档下倍速菜单计算文字色等于暗色 --app-text | #d8dade | #1973 / design D3 |
