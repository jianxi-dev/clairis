## ADDED Requirements

### Requirement: pptx 大条目数演示可打开

pptx 只读查看的共享 zip 条目数上限 SHALL 从 2000 提升到 8000，使含大量 WPS 导出工件（如 `ppt/tags`）或大量备注页的真实演示可打开。真正的 zip-bomb 防护 SHALL 由不变的总量上限（`MAX_ZIP_TOTAL_BYTES`，64MB）、单文件上限（`MAX_ZIP_FILE_BYTES`，64MB）与 pptx 媒体上限（8MB/文件 + 32MB 总量）承担；条目数上限 SHALL 仅作整体体积的粗筛。`extension_packages` 的独立条目上限 SHALL NOT 被本要求改动。

#### Scenario: 2261 条目真实样本可打开

- **WHEN** 打开一份 2261 条目的真实 pptx（含 1208 个 `ppt/tags` 工件，核心 XML 解压后 9.5MB）
- **THEN** 该演示 SHALL 可打开并渲染，SHALL NOT 因条目数超过 2000 被拒

#### Scenario: 超过 8000 条目仍拒收

- **WHEN** 打开一份条目数超过 8000 的 pptx
- **THEN** 打开 SHALL 整体失败并给出可读错误，SHALL NOT 产生部分结果或半开页签

#### Scenario: 总量 / 单文件 / 媒体上限行为不变

- **WHEN** 打开一份条目数在 8000 以内但解压总字节超过 64MB、或单文件超过 64MB、或媒体超过 8MB/文件 / 32MB 总量的 pptx
- **THEN** SHALL 按既有上限拒收或降级（媒体超出部分走既有优雅降级），行为与本要求前一致

### Requirement: pptx 结构化页标题与正文块渲染

含形状的 pptx 结构化页 SHALL 在模型 `title` / `blocks` 未被任何形状文本覆盖时，补渲染标题（`pptx-title`，画布上方）与正文块（`pptx-block`，画布下方）DOM；已被形状文本覆盖的条目 SHALL NOT 重复渲染。覆盖判定 SHALL 为「形状全文或任一段落折叠空白后与候选相等」。纯文本回退页与缩略图行为 SHALL 保持不变；演示覆盖层 SHALL NOT 渲染标题条。

#### Scenario: 未被形状覆盖的 title / blocks 渲染

- **WHEN** 打开一份结构化 pptx 页，其模型 `title` / `blocks` 与任何形状的全文 / 段文本都不相等
- **THEN** 该页 SHALL 在画布上方渲染 `pptx-title`、画布下方渲染 `pptx-block`，DOM 顺序为 title → 画布 → blocks

#### Scenario: 已被形状覆盖的文本不重复渲染

- **WHEN** 结构化页的 `title` 或某 `block` 与某形状全文 / 段文本折叠空白后相等
- **THEN** 该标题 / 文本块 SHALL NOT 再渲染为 `pptx-title` / `pptx-block`（不重复显示）

#### Scenario: 纯文本回退页行为不变

- **WHEN** 打开一份无形状（`shapes` 为空）的 pptx 页
- **THEN** SHALL 走既有纯文本回退渲染 title / blocks，行为与本要求前一致；缩略图仍只渲染画布

### Requirement: pptx 高保真预览（可选 LibreOffice）

pptx 查看器 SHALL 在检测到用户本机已安装 LibreOffice（`soffice`）时，于工具条显示「高保真预览」按钮；点击 SHALL 经 `convert_pptx_hifi` 以外部进程 `soffice --headless --convert-to pdf` 转换，产物 PDF SHALL 经既有 `open-document-path` 事件交既有 PDF 查看器打开。应用 SHALL NOT 下载或打包 LibreOffice；转换结果 SHALL 按源路径与修改时间缓存；转换超时（120 秒）SHALL 杀子进程并给出可读错误；未检测到 / 失败 / 超时 SHALL 显示可读错误不白屏。原生 L2 渲染 SHALL 仍是默认查看路径。

#### Scenario: 未检测到 LibreOffice 按钮不出现

- **WHEN** 本机未安装 `soffice`（`detect_libreoffice` 返回 null）
- **THEN** 工具条 SHALL NOT 渲染「高保真预览」按钮，原生渲染仍为默认路径

#### Scenario: 检测到后转换并打开 PDF

- **WHEN** `detect_libreoffice` 返回路径，用户点击「高保真预览」
- **THEN** 按钮 SHALL 进入加载态（禁用 + 「转换中…」），转换成功后 SHALL 派发 `open-document-path`（detail 为 PDF 路径）交既有 PDF 查看器打开，按钮恢复可用

#### Scenario: 失败 / 超时 / 缺失显示可读错误

- **WHEN** 转换失败、超过 120 秒超时、或源文件不是有效 pptx
- **THEN** SHALL 显示可读错误（不白屏），加载态 SHALL 被清除

#### Scenario: 同文件二次预览命中缓存

- **WHEN** 同一源文件（路径与修改时间不变）再次点击「高保真预览」
- **THEN** SHALL 直接返回缓存的 PDF 路径（不重复调用 soffice），并派发 `open-document-path`

#### Scenario: 原生渲染仍是默认路径

- **WHEN** 用户未点击「高保真预览」
- **THEN** pptx 仍按原生 L2 渲染路径显示，SHALL NOT 自动转换或跳转

### Requirement: pptx 用系统默认应用打开

pptx 只读查看器工具条 SHALL 在存在可渲染页时常驻显示「用系统应用打开」入口（不依赖 LibreOffice 检测、不依赖任何可选包）；点击 SHALL 经既有 `open_file_external` 命令用系统默认应用打开当前 pptx 源文件；失败（无关联应用等）SHALL 显示可读错误且不白屏；该入口 SHALL NOT 改变原生渲染路径或文件字节。

#### Scenario: 点击经 open_file_external 打开源文件

- **WHEN** 用户点击「用系统应用打开」入口
- **THEN** 前端 SHALL 以 `{ path: <源路径> }` 调用既有 `open_file_external` 命令打开当前 pptx 源文件

#### Scenario: 失败可读提示不白屏

- **WHEN** `open_file_external` 调用失败（无关联应用等）
- **THEN** SHALL 显示可读错误（不白屏）
