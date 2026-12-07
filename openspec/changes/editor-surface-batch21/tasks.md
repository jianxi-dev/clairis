# 任务 — editor-surface-batch21

> 切片原则：每张票贯穿「入口 → 行为 → e2e」，做完用户能在界面上看到变化。
> 票标题前缀 `[change=editor-surface-batch21/<任务号>]`；1 任务 = 1 票。
> 同文件冲突提示：4.1 / 4.2 / 4.3 同改 `OutlineMenu.tsx` + `editor.css`，G0-POST 拆票时串行（4.2 Blocked by 4.1；4.3 Blocked by 4.2）。
> 集成 checkpoint（QG-6，票数 ≥6）：每完成 ≤4 票合并到集成分支跑一次四件套并浏览器打开一次，记录「用户现在能看到什么」；首个 checkpoint 在 1.1–4.1 完成后。

## 1. 恢复与表面

- [ ] 1.1 A1 恢复回填干净语义（重启蓝点修复）
  - 重启后恢复的页签（含视频 / PDF）SHALL NOT 带蓝点；仅用户实际键入后 SHALL 置蓝点
  - 恢复链 `restorePaneLayout` 回填改用 `refreshTabContent`（干净语义，不置脏），不再走 `updateTabContent` 的无条件置脏；与 #2078 同链路协同，不各修一处
  - e2e：重启恢复后含视频 / PDF 的页签蓝点节点数 = 0；键入一次后蓝点出现
  - **数据面**: 无
  - **视觉锚点**: 一手观察:截图#3（重启蓝点）

- [ ] 1.2 A2 MD 右缘细线修复
  - MD 右缘 SHALL 只保留窗格边框，SHALL NOT 多出一条一屏高细线（滚动后消失）
  - 先真机（`npm run tauri dev`）复现定位：按线颜色二分（主色=表格交互线 / 边框灰=分栏 gutter），确认具体元素（表格 drop-line 残留 / resize·pin 悬停线 / 分栏 gutter）后修根因
  - e2e：首屏右缘除窗格边框外无多余 1–2px 竖线节点；滚动后不残留
  - **数据面**: 无
  - **视觉锚点**: 一手观察:截图#2（右缘细线）

## 2. 列表编辑

- [ ] 2.1 B1 第 3 层无序列表回车修复
  - 第 3 层（含）以上无序列表非空续写回车时，新行 SHALL 以正确缩进与标记插入，文字 SHALL 跟在 `-` 之后；SHALL NOT 出现文字跑到 `-` 之前或第 3 层层级显示异常
  - 先真机复现定位（区分插入位置 / 缩进捕获错、原生续写未压过、悬挂缩进视觉错位）后修根因；补 depth=3 续写回归测试
  - e2e：第 3 层无序项输入文字回车后，新行标记在文字之前、缩进为第 3 层；vitest 覆盖 depth=3 续写插入点
  - **数据面**: 无
  - **视觉锚点**: 一手观察:截图#4（三层列表）

## 3. 大纲（三项同文件，串行）

- [ ] 3.1 C1 大纲高度自适应
  - 调整窗格高度后，大纲高度 SHALL 自动适配，SHALL NOT 保持拖拽后的写死高度而不适配
  - 去掉 `OutlineMenu.tsx` 拖后内联 `height` 写死，恢复随窗格自适应（保留 `maxHeight` 取配置上限与窗格可用高较小者）
  - e2e：拖高面板后调高 / 调矮窗格，面板可用高度跟随变化
  - **数据面**: 无
  - **视觉锚点**: 一手观察:截图#5（大纲窗口）

- [ ] 3.2 C2 大纲指示条缩放换算（Blocked by 3.1）
  - 开启关爱缩放（≠1）时拖动大纲，插入位置指示条 SHALL 贴住指针所指条目、与 ghost 间距恒定，SHALL NOT 随指针漂移
  - 指示条 `top` 补 `visualToLocal(..., panelZoom)` 换算（同文件 resize 路径已有先例）
  - e2e：缩放 ≠1 下拖动，指示条与 ghost 间距偏差 ≤2px
  - **数据面**: 无
  - **视觉锚点**: 一手观察:截图#6（指示条脱离）

- [ ] 3.3 C3 大纲浮层 elevation（Blocked by 3.2）
  - 大纲窗口 SHALL 与正文有清晰上下层感，SHALL NOT 糊在一起
  - 面板阴影改设计系统 §5 `--shadow-panel`；钉住态保留 1px `--app-border` 边界，未钉住态无边框；记 `docs/design/system/decisions.md` 台账一行
  - e2e：浮层计算 `box-shadow` = `--shadow-panel` 解析值；钉住态 `border-width` = 1px
  - **数据面**: 无
  - **视觉锚点**: design-system:§5

## 4. 标注

- [ ] 4.1 D1 标注标题空白区点击修复
  - 点击标注标题空白区域 SHALL NOT 弹出新增菜单
  - 先真机复现定位触发链（区分白名单漏标题区 → 颜色浮条；插入菜单另有触发链），以真机为准；候选修复为 `isCalloutControl` 白名单豁免 `.cm-callout-title` / `.cm-callout-header`
  - e2e：点击标题空白区后新增菜单节点数 = 0
  - **数据面**: 无
  - **视觉锚点**: 一手观察:截图#7（标注标题菜单）

## 5. 关爱模式

- [ ] 5.1 E1 关爱模式新增「超大」档
  - 关爱模式 SHALL 提供比「大」更大的一档「超大」（默认 scale 1.5）；选中后界面 chrome SHALL 放大到 1.5；档位值 SHALL 可在设置中改
  - `care-scale.default.json` 新增 `{id:"xlarge",label:"超大",scale:1.5}`；`config.rs` `paneScale` 枚举加 `xlarge`；`useConfig.ts` 校验与 `types/index.ts` 联合同步；`SettingsView.tsx` 档位 id 与类型同步；`surfaces.rs` 默认档测试改四档
  - e2e：设置列出 4 档；选中「超大」后 `--pane-scale-factor` = 1.5、白名单容器 `zoom` = 1.5；`patch_data_surface {"items":null}` 回落 4 档
  - **数据面**: 规格,存储,校验,桥接,消费,回滚
  - **视觉锚点**: design-system:§4.1

## 6. 验证

- [ ] 6.1 F1 全量验证
  - `bash scripts/verify.sh` SHALL 全绿；相关 e2e（细线 / 蓝点 / 三层列表 / 大纲三项 / 标注菜单 / 关爱档）SHALL 通过
  - 真机（`npm run tauri dev`）走查清单：右缘细线、重启蓝点、三层续写、大纲高度 / 指示条 / 分层、标注标题点击、关爱「超大」档逐项手点
  - 平台差异项（WKWebView 特有行为）e2e 只作防退化守卫，交付说明写明「需真机确认」
  - **数据面**: 无
