# 验收锚点 — editor-surface-batch24

锚点来源：spec issue #1835（用户 2026-11-30 实测反馈 22 条优化/新需求）+ 一手截图 4 张 + `docs/requirements/editor-surface-batch24/requirements.md`「验收锚点」表（22 条 scope 行）+ `design.md` D1–D17。R-1…R-22 对应 22 个 scope id（A1,A2,B2,C1,C2,D1,D2,D3,D4,E1,E3,E4,F1,F2,F3,F4,F5,F6,F7,F9,F11,F13）；kind 仅取 exact / state-machine。

## R-1 A1 独立图片无级缩放与复用放大层

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 独立图片查看态滚轮/捏合连续无级缩放，步进 <10%，区间 0.2–20× | 0.2–20 | issue#1835 |
| A-1.2 | state-machine | 缩放后图片宽度可超容器宽，容器横向滚动 | 'overflow-x: auto' | issue#1835 |
| A-1.3 | exact | 双击复位保留（缩放倍率回到 1） | 1 | issue#1835 |

## R-2 A2 独立图片复用 md 放大层并移除提示

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 独立图片页签打开即进入与 md 双击相同的放大层容器 | data-testid="image-maximize" | spec:reading:预览态图片双击查看 |
| A-2.2 | exact | 图下「滚轮/双指捏合缩放 · 双击复位」提示文案节点不存在 | 0 | issue#1835 |

## R-3 B2 大纲项按级别用标题字体

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 大纲项计算 `font-family` 等于该级别 `--heading-h{n}-font` 的值（未配置回落 `--type-font-sans`），非 `inherit` | var(--heading-h2-font) | spec:editing:E-10 |
| A-3.2 | state-machine | 正文滚动时当前视口顶部标题项 `data-current` 为 `true` | 'data-current=true' | spec:editing:E-10 |

## R-4 C1 正文字体配置

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 设置写入 `body_font` 后重启，正文计算 `font-family` 等于该原始族名 | 'font-family=原始族名' | spec:configuration:标题字体逐级配置 |
| A-4.2 | exact | 未配置 `body_font` 时正文计算 `font-family` 等于 `--type-font-sans` | 'var(--type-font-sans)' | spec:configuration:标题字体逐级配置 |
| A-4.3 | exact | 标题字体不受 `body_font` 影响（标题计算 `font-family` 不等于 `body_font`） | 'font-family ≠ body_font' | spec:configuration:标题字体逐级配置 |

## R-5 C2 字体候选名以自身字形呈现

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 候选 `<span>` 计算 `font-family` 等于该字体原始族名（非 `inherit`） | 'font-family=原始族名' | screenshot:字体样式截图.png |

## R-6 D1 搜索浮窗右栏停靠

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | state-machine | 浮窗拖到窗格右缘 24px 阈值内吸附为右栏面板态 | 'position=right-dock' | spec:search-replace-float:S-1 |
| A-6.2 | state-machine | 拖离右缘后恢复浮窗态 | 'position=floating' | spec:search-replace-float:S-1 |

## R-7 D2 搜索前台 ↑↓ 切换结果

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | state-machine | 浮窗打开且前台、焦点在编辑器时 `keydown ↑/↓` 使 `activeIndex` 变化 | 'activeIndex 递增' | spec:search-replace-float:S-5 |
| A-7.2 | state-machine | 浮窗关闭后编辑器 ↑↓ 行为不变（不切换 `activeIndex`） | 'activeIndex 不变' | spec:search-replace-float:S-5 |

## R-8 D3 悬停预览开关默认关 + 左半触发

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | `search_hover_preview` 默认值为 `false` | 'false' | spec:search-replace-float:S-3 |
| A-8.2 | state-machine | 开启后指针在结果行左半（x < 行宽 50%）唤出预览卡 | 预览卡节点数=1 | spec:search-replace-float:S-3 |
| A-8.3 | state-machine | 开启后指针在结果行右半（x ≥ 行宽 50%）不唤出预览卡 | 预览卡节点数=0 | spec:search-replace-float:S-4 |

## R-9 D4 空查询隐藏 + 标题栏收起

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-9.1 | exact | 空查询时结果区节点不存在 | 0 | spec:search-replace-float:S-3 |
| A-9.2 | state-machine | 有查询时双击标题栏收起为「输入 + 命中分布条」 | 结果区节点数=0 | spec:search-replace-float:S-3 |
| A-9.3 | state-machine | 点分布条刻度或重新输入后结果区恢复 | 结果区节点数≥1 | spec:search-replace-float:S-3 |

## R-10 E1 页签「复制文件」到剪贴板

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-10.1 | exact | 页签右键菜单项数 12 → 13，含「复制文件」 | 13 | spec:navigation:页签条与格头 |
| A-10.2 | state-machine | 点击「复制文件」后系统剪贴板含该文件引用 | 剪贴板含 1 个文件引用 | spec:file-management:C-16 |
| A-10.3 | exact | 点击后磁盘不新增文件 | 新增文件数 = 0 | spec:file-management:C-16 |

## R-11 E3 「移动到…」右折箭头

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-11.1 | exact | 菜单项图标计算 `d` 路径为纯右折箭头（非文件夹 + 箭头两段） | path 段数=1 | screenshot:移动到图标.png |

## R-12 E4 复制图标弱化 + hover 高亮

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-12.1 | exact | 复制图标默认计算色等于新增弱化色档（比 `--app-text-3` 更淡） | var(--app-text-4) | spec:navigation:页签条与格头 |
| A-12.2 | exact | hover 时复制图标计算色等于 `--app-text` | 'color=var(--app-text)' | spec:navigation:页签条与格头 |
| A-12.3 | exact | 标题与路径计算 `text-align` 为 `left` | 'text-align=left' | spec:navigation:页签条与格头 |

## R-13 F1 画面按钮图标

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-13.1 | exact | 「画面」按钮 `innerHTML` 图标为「显示器 + 播放三角」 | path 含 2 段（显示器+三角） | screenshot:视频画面图标.png |

## R-14 F2 播放列表增删

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-14.1 | state-machine | 播放列表头部出现「+ 添加当前视频」按钮 | 节点数=1 | issue#1835 |
| A-14.2 | state-machine | 「+」把当前视频入列 | 列表项数 +1 | issue#1835 |
| A-14.3 | state-machine | 「−」移除选中项 | 列表项数 −1 | issue#1835 |
| A-14.4 | exact | 列表状态持久化到派生 state（非 config） | 'state/state.json 含列表' | issue#1835 |

## R-15 F3 独立页签恢复全屏

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-15.1 | state-machine | 独立视频页签控制条存在全屏按钮 | 节点数=1 | spec:file-management:C-6 |
| A-15.2 | state-machine | 点击全屏按钮后进入全屏态 | 'fullscreen=true' | spec:file-management:C-6 |
| A-15.3 | exact | 独立页签不出现「满页面宽度」档（宽度档仍 embedded-only） | 0 | spec:file-management:C-6 |

## R-16 F4 左半亮度指示

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-16.1 | state-machine | 左半调亮度时左上角出现亮度指示浮层 | 浮层节点数=1 | issue#1835 |
| A-16.2 | state-machine | 亮度指示浮层约 1.5–2s 后淡出 | 1.5–2s | issue#1835 |
| A-16.3 | exact | 亮度指示图标节点与音量指示图标不同 | '两图标 path 不相等' | issue#1835 |

## R-17 F5 对比度滑条

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-17.1 | exact | 画面调整面板亮度下滑块下存在对比度滑块 | 节点数=1 | issue#1835 |
| A-17.2 | exact | 对比度范围 60%–160%、默认 100% | 60–160 / 100 | issue#1835 |
| A-17.3 | state-machine | 拖动对比度后画面 `filter` 含 `contrast(...)` | 'filter 含 contrast(' | issue#1835 |

## R-18 F6 点击模型

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-18.1 | state-machine | 单击画面切换控制条显隐且不切换播放/暂停 | 'paused=false' | issue#1835 |
| A-18.2 | state-machine | 右键切换播放/暂停 | 'paused 取反' | issue#1835 |
| A-18.3 | state-machine | 双击进入全屏且不触发暂停 | 'fullscreen=true 且 paused 不变' | issue#1835 |
| A-18.4 | exact | 右键菜单节点不存在 | 0 | issue#1835 |

## R-19 F7 随机播放

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-19.1 | exact | 循环控件出现随机态 | 节点数=1 | issue#1835 |
| A-19.2 | state-machine | 开启随机后下一首为随机选择，一轮内不重复 | 一轮内重复数=0 | issue#1835 |

## R-20 F9 悬浮窗/MD 内嵌统一 embedded

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-20.1 | state-machine | 悬浮窗挂 `VideoPlayer` 且 `embedded=true` | 'embedded=true' | issue#1835 |
| A-20.2 | state-machine | MD 内嵌挂 `VideoPlayer` 且 `embedded=true` | 'embedded=true' | issue#1835 |
| A-20.3 | state-machine | 悬浮窗显示当前视频并在当前播放位置续播 | currentTime > 0.1 | issue#1835 |

## R-21 F11 PiP 可拖进度

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-21.1 | state-machine | 画中画为自绘置顶迷你窗 | 迷你窗节点数=1 | issue#1835 |
| A-21.2 | state-machine | 窗内进度条可拖动并 seek | 'currentTime 变化' | issue#1835 |
| A-21.3 | exact | 原生 PiP 调用不再触发 | requestPictureInPicture 调用数 = 0 | issue#1835 |

## R-22 F13 统一播放器能力

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-22.1 | exact | 两处均使用 `VideoPlayer`(ArtPlayer) 一套实现，无第二套播放器引擎 | VideoPlayer 挂载数 = 2 | issue#1835 |
