# 验收锚点 — pptx-real-device-fixes

> 本 change 由用户 2026-12-24 真机测试反馈直接驱动（本地流程，无 GitHub spec issue / 票）。锚点来源为 Atlas 核验的源码事实（2026-12-24）、用户真机反馈与显式设计决策（design.md D1–D4）。断言含具体期望值与来源。
> R-1..R-3 对应 spec delta 的三条 ADDED Requirement（R-1 → 内嵌图片可见；R-2 → 表格文本不重复倾倒；R-3 → 结构节点不产生未知元素占位）。方向键翻页异常为未决项，不设锚点（见 design D4）。

## R-1 pptx 内嵌图片在桌面端可见（对应 spec：pptx 内嵌图片在桌面端可见）

`resolve_pptx_image` 返回的临时缓存绝对路径经 `convertFileSrc` 转 asset URL 后渲染；`assetProtocol.scope` 覆盖 `$TEMP/**`；无法解析时保持缺图不崩。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 图片 src 为 asset URL | 含 image shape 的 pptx 页渲染后，`[data-testid="pptx-image"]` 的 `src` SHALL 以 `asset://` 开头（macOS / Linux）或为 asset protocol 主机名（Windows），SHALL NOT 以 `/var/` 或 `/tmp/` 等裸绝对路径开头 | 实测:probe;决策:D1 |
| A-1.2 | exact | scope 覆盖临时缓存目录 | `src-tauri/tauri.conf.json` 的 `assetProtocol.scope` SHALL 含 `"$TEMP/**"`，使 `temp_dir/biaoyue-pptx-media/` 下的提取产物在 asset protocol 白名单内 | 实测:probe;决策:D1 |
| A-1.3 | state-machine | 解析失败保持缺图不崩 | `resolve_pptx_image` 拒绝（条目缺失 / 超限 / 非 pptx）时前端 SHALL 记为无图并继续渲染其余形状，SHALL NOT 抛未捕获异常或整页白屏 | 决策:D1 |
| A-1.4 | exact | 后端提取逻辑不变 | `resolve_pptx_image` / `extract_pptx_entry` 的提取路径、缓存键与上限行为 SHALL 与本要求前一致（后端零改动） | 决策:D1 |

## R-2 pptx 结构化页表格文本不重复倾倒（对应 spec：pptx 结构化页表格文本不重复倾倒）

表格单元格段落并入覆盖集；已覆盖文字不再渲染 `pptx-block`；真正未覆盖的 blocks 仍渲染；纯文本回退不变。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | state-machine | 表格文字不重复倾倒 | 表格页（如安擎 slide3）中已由 `pptx-table` 显示的单元格文字 SHALL NOT 再渲染为 `pptx-block`；画布下方 `pptx-block` 数 SHALL 为 0（除非存在真正未被任何形状 / 表格覆盖的 block） | issue:#3012;决策:D2 |
| A-2.2 | state-machine | 未覆盖 blocks 仍渲染 | 模型 `blocks` 中与任何形状段落、表格单元格段落折叠空白后都不相等的条目 SHALL 仍渲染为 `pptx-block` | issue:#3012;决策:D2 |
| A-2.3 | exact | 纯文本回退不变 | 无形状页仍走既有纯文本回退渲染 title / blocks，行为与本要求前一致；缩略图仍只渲染画布 | 决策:D2 |
| A-2.4 | exact | chart / diagram 不计入覆盖集 | 图表 / SmartArt 的文字本就不从 slide blocks 而来，SHALL NOT 因本要求改变其渲染或诊断 | 决策:D2 |

## R-3 pptx 结构节点不产生未知元素占位（对应 spec：pptx 结构节点不产生未知元素占位）

`walk_sp_tree` 跳过 `p:nvGrpSpPr` / `p:grpSpPr`；真实未知元素诊断保留；正常演示页诊断数不再固定 +2。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 结构节点不产诊断 | 遍历 `p:spTree` 遇到 `p:nvGrpSpPr` / `p:grpSpPr` 时 SHALL 跳过，SHALL NOT 产出 `unknown-element` 诊断或占位节点 | 实测:probe;决策:D3 |
| A-3.2 | exact | 正常页诊断数不再固定 +2 | 打开任意正常演示页，`unknown-element` 诊断数 SHALL NOT 恒为 2；60 份真实样本中真实未识别元素为空，故该页数 SHALL 为 0 | 实测:probe;决策:D3 |
| A-3.3 | state-machine | 真实未知元素诊断保留 | `spTree` 内真正未识别的元素（非 `nvGrpSpPr` / `grpSpPr`）SHALL 仍产出 `unknown-element` 诊断与占位，SHALL NOT 被静默吞掉 | 决策:D3 |
