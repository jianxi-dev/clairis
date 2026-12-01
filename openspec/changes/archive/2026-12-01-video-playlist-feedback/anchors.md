# 验收锚点 — video-playlist-feedback

锚点来源：spec issue #1906「输入对账」6 条处置 + 一手代码证据（VideoPlayer.tsx 行号定位）+ `docs/requirements/video-playlist-feedback/requirements.md` + `design.md` D1–D6。R-1…R-5 对应 5 条反馈处置；kind 仅取 exact / state-machine。

## R-1 随机播放切换一致性

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 随机模式下按 N 多次，切换目标来自未播池且不恒为顺序下一项 | '≠顺序下一项' | issue#1906 对账#1 |
| A-1.2 | state-machine | 随机模式一轮内不重复（同一轮已播集合内 SHALL NOT 二次命中） | '一轮不重复' | issue#1906 对账#1 |
| A-1.3 | exact | 随机态图标注册于图标表（非 loopControlSvg 内联分支） | 'LOOP_ICON_NAME.shuffle' | design.md D2 |
| A-1.4 | state-machine | 手动双击列表项仍直达该项（不受随机影响） | '直达双击项' | issue#1906 对账#1 |

## R-2 播放列表交互状态化

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 单击列表项仅置选中高亮，`video.paused` 不变 | 'paused 不变 + 高亮' | issue#1906 对账#5 |
| A-2.2 | state-machine | 双击列表项立即播放并成为当前项 | '立即播放' | issue#1906 对账#5 |
| A-2.3 | state-machine | − 移除选中项；无选中回退当前项；非当前项移除后播放不中断 | '移除选中项' | issue#1906 对账#5 |

## R-3 头部按钮裸符号

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | playlistHeaderBtnStyle 无 border | 'border: none' | issue#1906 对账#2 |
| A-3.2 | exact | 按钮保留 aria-label「添加文件」/「移除选中项」 | 'aria-label 存在' | issue#1906 对账#4 |

## R-4 「+」弹文件选择框添加媒体

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 点击 + 触发 dialog.open（multiple，媒体过滤） | 'dialog.open 调用' | issue#1906 对账#4 |
| A-4.2 | state-machine | 选中路径追加当前列表并随目录持久化；已存在路径跳过 | '追加且去重' | issue#1906 对账#4 |

## R-5 亮度提示与音量同构

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 亮度 HUD 内图标元素数量为 0 | 0 | issue#1906 对账#3 |
| A-5.2 | exact | HUD 字体与内边距对齐音量提示样式 | '样式同构' | issue#1906 对账#3 |
