## ADDED Requirements

### Requirement: pptx 内嵌图片在桌面端可见

pptx 内嵌图片的本地缓存路径（`resolve_pptx_image` 返回的临时目录绝对路径）SHALL 经 `convertFileSrc` 转为 asset URL 后再交给 `<img src>` 渲染，使 WebView 可加载；缓存位于临时目录时 `assetProtocol.scope` SHALL 覆盖 `$TEMP/**`。无法解析图片时 SHALL 保持缺图而不崩溃（继续渲染其余形状，不整页白屏）。后端提取逻辑（`resolve_pptx_image` / `extract_pptx_entry`）SHALL 保持不变。

#### Scenario: 图片 src 为 asset URL

- **WHEN** 打开一份含 image shape 的 pptx（如大冢制药封面 / 右上 logo）
- **THEN** `[data-testid="pptx-image"]` 的 `src` SHALL 以 `asset://` 开头（Windows 上为 asset protocol 主机名），SHALL NOT 以裸绝对路径（`/var/...` / `/tmp/...`）开头

#### Scenario: scope 覆盖临时缓存目录

- **WHEN** 检查 `src-tauri/tauri.conf.json` 的 `assetProtocol.scope`
- **THEN** SHALL 含 `"$TEMP/**"`，使 `temp_dir/biaoyue-pptx-media/` 下的提取产物在 asset protocol 白名单内

#### Scenario: 解析失败保持缺图不崩

- **WHEN** `resolve_pptx_image` 拒绝某条目（条目缺失 / 超限 / 源非 pptx）
- **THEN** 前端 SHALL 记为无图并继续渲染其余形状，SHALL NOT 抛未捕获异常或整页白屏

### Requirement: pptx 结构化页表格文本不重复倾倒

结构化 pptx 页中，已由表格形状显示的单元格文字 SHALL NOT 再渲染为 `pptx-block`；覆盖集 SHALL 包含 `shape.table.rows[].cells[].paragraphs` 的段落文本（复用既有段落文本 helper 的折叠空白判定）。真正未被任何形状 / 表格覆盖的 `blocks` 仍 SHALL 渲染为 `pptx-block`；纯文本回退页与缩略图行为 SHALL 保持不变。图表 / SmartArt 的文字本就不在 slide `blocks` 内，SHALL NOT 因本要求改变其渲染或诊断。

#### Scenario: 表格文字不重复倾倒

- **WHEN** 打开一份表格页（如安擎 slide3），其单元格文字已由 `pptx-table` 显示
- **THEN** 该页画布下方 `pptx-block` 数 SHALL 为 0（除非存在真正未被覆盖的 block），SHALL NOT 把单元格文字重复倾倒为文本块

#### Scenario: 未覆盖 blocks 仍渲染

- **WHEN** 结构化页模型 `blocks` 中存在与任何形状段落、表格单元格段落折叠空白后都不相等的条目
- **THEN** 该条目 SHALL 仍渲染为 `pptx-block`

#### Scenario: 纯文本回退不变

- **WHEN** 打开一份无形状（`shapes` 为空）的 pptx 页
- **THEN** SHALL 走既有纯文本回退渲染 title / blocks，行为与本要求前一致；缩略图仍只渲染画布

### Requirement: pptx 结构节点不产生未知元素占位

`walk_sp_tree` 遍历 `p:spTree` 子节点时，`p:nvGrpSpPr` / `p:grpSpPr` 为结构元素，SHALL NOT 产出 `unknown-element` 诊断或占位节点。真实未识别元素仍 SHALL 产出 `unknown-element` 诊断与占位。任意正常演示页的 `unknown-element` 诊断数 SHALL NOT 恒为 2（60 份真实样本中真实未识别元素为空，该数应为 0）。

#### Scenario: 结构节点不产诊断

- **WHEN** 解析含 `p:nvGrpSpPr` / `p:grpSpPr` 子节点的 `p:spTree`
- **THEN** SHALL 跳过这两个结构节点，SHALL NOT 产出 `unknown-element` 诊断或占位

#### Scenario: 正常页诊断数不再固定 +2

- **WHEN** 打开任意正常演示页
- **THEN** `unknown-element` 诊断数 SHALL NOT 恒为 2；在 60 份真实样本（真实未识别元素为空）上该数 SHALL 为 0

#### Scenario: 真实未知元素诊断保留

- **WHEN** `p:spTree` 内出现真正未识别的元素（非 `nvGrpSpPr` / `grpSpPr`）
- **THEN** SHALL 仍产出 `unknown-element` 诊断与占位，SHALL NOT 被静默吞掉
