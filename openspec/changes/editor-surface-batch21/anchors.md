# 验收锚点 — editor-surface-batch21

锚点来源：用户 2026-12-07 反馈（spec issue #2225）+ 一手证据 `.artifacts/feedback-2026-12-07/*.md`（8 张截图结构化描述）；design.md D1–D9 与「数据面」。R-1…R-10 对应 tasks.md 1.1–6.1。无原型 → 不生成 baseline/*.png，只生成 conformance.json + lock。

## R-1 A1 恢复回填干净语义（重启蓝点修复）

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 重启恢复后含视频 / PDF 的页签蓝点节点数 | 0 | #2225 反馈3 / design D1 |
| A-1.2 | state-machine | 恢复回填走干净语义（不置脏）→ 键入一次后蓝点出现 | 恢复→干净；键入→脏 | #2225 反馈3 / design D1 |

## R-2 A2 MD 右缘细线修复

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 首屏 MD 右缘除窗格边框外的多余竖线节点数 | 0 | #2225 反馈2 / 一手证据 窗格右侧边线左侧细线.md |
| A-2.2 | state-machine | 真机按线颜色二分定位（主色=表格交互线 / 边框灰=分栏 gutter） | 复现→定位到具体元素 | #2225 反馈2 / design D2 |

## R-3 B1 第 3 层无序列表回车修复

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | exact | 第 3 层无序项回车后新行标记在文字之前的节点数 | 1 | #2225 反馈4 / 一手证据 3层无序列表第3层不能正常显示.md |
| A-3.2 | exact | 第 3 层无序项回车后新行缩进等于第 3 层缩进（px 差） | 0 | #2225 反馈4 / editing E-45 |
| A-3.3 | exact | depth=3 续写回归测试通过数 | 1 | #2225 反馈4 / design D3 |

## R-4 C1 大纲高度自适应

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 拖高面板后调高 / 调矮窗格 → 面板可用高度跟随变化 | 窗格变→高度跟随 | #2225 反馈5 / design D4 |
| A-4.2 | exact | 拖后写死内联 height 样式存在数 | 0 | #2225 反馈5 / OutlineMenu.tsx:799 |

## R-5 C2 大纲指示条缩放换算

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 缩放 ≠1 下拖动时指示条与 ghost 间距偏差上限（px） | 2 | #2225 反馈6 / 一手证据 大纲标示线脱离1.md |
| A-5.2 | exact | 指示条 top 按 panelZoom 换算的代码路径存在 | 1 | #2225 反馈6 / design D5 |

## R-6 C3 大纲浮层 elevation

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 浮层计算 box-shadow 等于 --shadow-panel 解析值 | 1 | #2225 反馈7 / design-system §5 |
| A-6.2 | exact | 钉住态浮层 border-width（px） | 1 | #2225 反馈7 / editing E-10 |
| A-6.3 | exact | 设计台账 decisions.md 新增行数 | 1 | #2225 反馈7 / design D6 |

## R-7 D1 标注标题空白区点击修复

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-7.1 | exact | 点击标题空白区后新增菜单节点数 | 0 | #2225 反馈8 / 一手证据 点击标注标题空白区域弹新增功能菜单.md |
| A-7.2 | state-machine | 真机复现定位触发链（白名单漏标题区 / 插入菜单另有触发链） | 复现→定位触发链 | #2225 反馈8 / design D7 |

## R-8 E1 关爱模式新增「超大」档

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-8.1 | exact | care-scale 默认集合项数 | 4 | #2225 反馈10 / DS-10 |
| A-8.2 | exact | 新档 xlarge 的 scale | 1.4 | #2225 反馈10 / design D8 |
| A-8.3 | state-machine | 选中「超大」→ --pane-scale-factor = 1.4、白名单容器 zoom = 1.4 | 选中→1.4 | #2225 反馈10 / DS-10 |
| A-8.4 | exact | patch_data_surface {"items":null} 后有效集合项数 | 4 | #2225 反馈10 / DS-10 |
| A-8.5 | exact | config.rs paneScale 枚举含 xlarge | 1 | #2225 反馈10 / design 数据面 |

## R-9 F1 全量验证

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-9.1 | exact | scripts/verify.sh 退出码 | 0 | design D8 / 仓库约束 |
| A-9.2 | exact | 相关 e2e 通过数下限 | 1 | #2225 验证段 |
| A-9.3 | exact | 真机走查清单覆盖条目数 | 6 | #2225 验证段 / design D2 |

## R-10 G1 最大化按钮与首页签间拖动浮层抑制

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-10.1 | exact | 最大化按钮与第一个页签名称之间区域按住拖动后浮层节点数 | 0 | #2225 反馈9 / 一手证据 最大化按钮右侧按住拖动浮层.md |
| A-10.2 | state-machine | 真机复现定位触发链（页签拖拽误判 / 窗格浮动入口），页签拖拽与窗口移动不受影响 | 复现→定位触发链 | #2225 反馈9 / design D9 |
