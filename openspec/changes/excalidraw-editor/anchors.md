# 验收锚点 — excalidraw-editor

> 无原型 change（无 `baseline/*.png`）；锚点来源为 spec issue [#3161](https://github.com/jianxi-dev/clairis/issues/3161) 对账、Phase 0 spike 实测（`/private/tmp/opencode/excal-spike-harness/spike-report.json`）、`docs/requirements/excalidraw-editor/input-package.md` 一手 `file:line` 观察与 `design.md` 决策 D1–D9。全部 `exact` / `state-machine`，无 `perceptual`。断言含具体 token。R-1…R-6 对应 `tasks.md` 任务组（票 1.1–1.3 / 2.1–2.5 / 3.1）。

## R-1 默认只读 + 编辑引擎加载 + 构建补丁

默认读路径不加载编辑 chunk；点「编辑」动态加载官方引擎；构建补丁 pattern 齐全。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | state-machine | 默认只读 → 点「编辑」进入编辑态 | 打开 `.excalidraw` 后编辑引擎 chunk 请求数 = 0（读路径不变）；点「编辑」后编辑 chunk 加载且 API ready ≤ 200ms（spike 实测 149–160ms） | 决策 D1;spike-report |
| A-1.2 | exact | 官方库 pin 与许可 | `package.json` 含 `@excalidraw/excalidraw` = `0.18.1`；许可证 = MIT | 决策 D2;审计 §2.6 |
| A-1.3 | exact | 构建补丁 pattern 齐全 | 产物中 CDN 字体回退 `ASSETS_FALLBACK_URL` 出现次数 = 0；eval-free 改写 3 处齐全；pica 1 + image-blob-reduce 2 处 worker 为 `blob:`；`browser-fs-access` 引用数 = 0；pattern 缺失构建失败 | 决策 D2;spike-report |
| A-1.4 | exact | 本地字体与跳过项 | 本地拉丁字族 7 个、字体文件合计 368,908 字节；Xiaolai 引用数 = 0；Liberation 引用数 = 0 | 决策 D2;审计 §2.6 |

## R-2 编辑会话 / 保存 / 冲突 / 保真

手动保存原子写；冲突拒收不覆盖；merge 保真；超限整体失败。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 手动保存原子写 | 编辑态按 ⌘S 后保存调用数 = 1；文件字节变化 1 次（temp + rename 原子写，无半写）；只读预览刷新 1 次 | 决策 D5;决策 D1 |
| A-2.2 | state-machine | `base_sha256` 冲突拒收 | 外部改文件后保存 → 拒收 1 次；磁盘 sha256 与保存前一致（未覆盖）；编辑仍脏（脏标记 true） | 决策 D5 |
| A-2.3 | exact | merge 保真 | 含 `source` 与未知顶层键（1 个）的夹具保存后：原 `source` 值保留（非 `window.location.origin`）；未知顶层键数 = 1；`appState` / `files` / 元素 id 更新 | 决策 D6;spike-report |
| A-2.4 | exact | 32MB 上限整体失败 | 源 > 32MB 时打开 / 进入编辑整体失败并聚合告警 1 条；无部分结果 | 决策 D5;决策 D1 |

## R-3 多格式容器兼容

四格式只读 + 编辑 + 按原编码回写。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | `.excalidraw.md` 双编码读写往返 | `compressed-json` 与 `json` 两种样本各往返 1 次：重开场景元素数与编辑后一致；`## Drawing` 块编码与改前相同；frontmatter 字节不变 | 决策 D4 |
| A-3.2 | state-machine | `.excalidraw.md` 锁定 / 缺块错误 | `excalidraw-plugin: locked` 与缺 `## Drawing` 块各打开 1 次：均可读错误态，均不按普通 Markdown 渲染 | 决策 D4 |
| A-3.3 | state-machine | SVG / PNG 内嵌 scene 往返 | `.excalidraw.svg` 与 `.excalidraw.png` 各打开 → 编辑 → 保存 → 重开：场景元素数一致；新图片含内嵌 scene（可再编辑） | 决策 D4 |

## R-4 导出与 Markdown 内嵌

导出带内嵌 scene 且不改原文件；Markdown 内嵌只读白板 + 编辑入口。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 导出 SVG / PNG 不改原文件 | 导出后原文件 sha256 不变；导出副本含内嵌 scene 且重开可再编辑 | 决策 D8 |
| A-4.2 | state-machine | Markdown 内嵌只读白板 + 编辑入口 | `![alt](x.excalidraw)` 与 `![alt](x.excalidraw.md)` 各渲染 1 个内嵌只读白板（编辑引擎 chunk 请求数 = 0）；块上「编辑白板」入口存在；缺失目标出可读回退；移除后残留节点数 = 0 | 决策 D7 |

## R-5 离线 / 安全边界

零远程、零 CSP 违规、场景内远程资源拒止、脚本不执行。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-5.1 | exact | 零远程与零违规 | 打开 + 编辑全程远程请求数 = 0；CSP 违规数 = 0；`script-src` 不含 `unsafe-eval` | 决策 D3;spike-report |
| A-5.2 | state-machine | 场景内远程资源拒止 / 脚本不执行 | 含远程图片 / embeddable / 外链的场景打开后远程请求数 = 0 且聚合告警 ≥ 1 条；含脚本 / AI / OCR 标记的场景执行次数 = 0；无 `eval` / `new Function` 调用 | 决策 D3 |

## R-6 汇验与审计

全格式一体汇验 + 真机清单 + 审计 / 台账落档。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-6.1 | exact | 汇验证据制品 | 每张 ui 票 `.artifacts/<票号>/state-coverage.json` 状态数 ≥ 4；`.artifacts/excalidraw-editor/real-device-checklist.md` 存在、非空并标「需真机确认」；集成 checkpoint 记录含 `QG-6` | 决策 D9;任务 3.1 |
| A-6.2 | exact | 审计与台账落档 | `docs/delivery/format-viewers-dependency-audit.md` §2.6 结论更新为「采纳 `@excalidraw/excalidraw@0.18.1` + 补丁条件」；`docs/design/system/decisions.md` 含三行 `excalidraw-editor` 台账（编辑入口 / 编辑工具栏 / Markdown 内嵌白板） | 决策 D9;任务 2.5 |
