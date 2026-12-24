# 验收锚点 — format-fidelity-c

> 本 change 由用户直接请求（本地流程，无 GitHub spec issue / 票）。锚点来源为 Atlas 核验的真实样本实测（2026-12-24）、issue #3012 原文与显式设计决策（design.md D1–D4）。断言含具体期望值与来源。
> R-1..R-4 对应 spec delta 的四条 ADDED Requirement（R-1 → 大条目数可打开；R-2 → 结构化页标题与正文块；R-3 → 高保真预览；R-4 → 用系统默认应用打开）。

## R-1 zip 条目上限 2000 → 8000（对应 spec：pptx 大条目数演示可打开）

共享 `MAX_ZIP_ENTRIES` 提到 8000；真实 2261 条目样本可打开；>8000 仍拒收；总量 / 单文件 / 媒体上限不变；`extension_packages` 不动。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-1.1 | exact | 2261 条目真实样本可打开 | 打开 `致远 COP-A8 ...应用篇.pptx`（2261 条目，含 1208 个 `ppt/tags`）SHALL 可渲染，SHALL NOT 因条目数 >2000 被拒 | 实测:ledger;决策:D1 |
| A-1.2 | state-machine | 超过 8000 条目仍拒收 | 条目数 >8000 的 pptx 打开整体失败并给出可读错误，不产生部分结果 | 决策:D1 |
| A-1.3 | exact | 条目构成与核心体积核验 | 样本条目构成 1208 tags / 462 slides / 365 media / 138 notesSlides / 56 slideLayouts / 8 masters / 5 theme / 4 notesMasters；核心 XML（slides+rels+layouts+masters+theme+charts+diagrams）解压 9.5MB，远低于 64MB 总量上限 | 实测:ledger;决策:D1 |
| A-1.4 | exact | 总量 / 单文件 / 媒体上限不变 | 条目数 ≤8000 但解压总字节 >64MB、或单文件 >64MB、或媒体 >8MB/文件 / 32MB 总量时，仍按既有上限拒收或降级，行为与本要求前一致 | 决策:D1 |
| A-1.5 | exact | extension_packages 独立常量不动 | `src-tauri/src/extension_packages.rs` 的 `MAX_ZIP_ENTRIES = 2000` 保持不变（不同域） | 决策:D1 |

## R-2 结构化页标题与正文块渲染（对应 spec：pptx 结构化页标题与正文块渲染）

结构化页在 title / blocks 未被形状文本覆盖时补渲染 `pptx-title` / `pptx-block`；已覆盖不重复；纯文本回退与缩略图不变；演示覆盖层不加标题条。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-2.1 | exact | 未覆盖 title / blocks 渲染与顺序 | 结构化页 `title` / `blocks` 与任何形状全文 / 段文本都不相等时，画布上方渲染 `pptx-title`、画布下方渲染 `pptx-block`，DOM 顺序为 title → 画布 → blocks | issue:#3012;决策:D2 |
| A-2.2 | state-machine | 已覆盖文本不重复渲染 | `title` 或某 `block` 与某形状全文 / 段文本折叠空白后相等时，不再渲染为 `pptx-title` / `pptx-block` | issue:#3012;决策:D2 |
| A-2.3 | exact | 纯文本回退与缩略图不变 | 无形状页仍走既有纯文本回退渲染 title / blocks；缩略图仍只渲染画布，不渲染 title / blocks | 决策:D2 |
| A-2.4 | exact | 演示覆盖层不加标题条 | 演示态画布即全部内容，`PresentationOverlay` 不渲染 `pptx-title` / `pptx-block` | 决策:D2 |

## R-3 高保真预览（对应 spec：pptx 高保真预览（可选 LibreOffice））

检测本机 soffice → 工具条出现按钮 → 外部进程转 PDF → 既有 PDF 查看器打开；不下载不打包；缓存复用；失败 / 超时 / 缺失可读错误；原生渲染仍是默认路径。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-3.1 | state-machine | 未检测到按钮不出现 | `detect_libreoffice` 返回 null 时，工具条不渲染「高保真预览」按钮，原生渲染仍为默认路径 | 决策:D3 |
| A-3.2 | exact | 检测到后转换并打开 PDF | `detect_libreoffice` 返回路径时按钮出现；点击后按钮禁用并显示「转换中…」，转换成功派发 `open-document-path`（detail = PDF 路径）交既有 PDF 查看器打开，按钮恢复可用 | 决策:D3 |
| A-3.3 | state-machine | 失败 / 超时 / 缺失可读错误 | 转换失败、超过 120 秒超时、或源非有效 pptx 时显示可读错误（不白屏），加载态被清除 | 决策:D3 |
| A-3.4 | exact | 同文件二次预览命中缓存 | 同一源文件（路径与修改时间不变）再次点击直接返回缓存 PDF 路径（不重复调用 soffice），并派发 `open-document-path` | 决策:D3 |
| A-3.5 | exact | 不下载不打包 LibreOffice | 应用只检测用户本机已安装的 `soffice`，不下载、不打包、不校验下载 sha256；无「按需下载」路径 | 决策:D3;策略:§8.4 |
| A-3.6 | exact | 原生渲染仍是默认路径 | 用户未点击「高保真预览」时，pptx 仍按原生 L2 渲染路径显示，不自动转换或跳转 | 决策:D3 |

## R-4 用系统默认应用打开（对应 spec：pptx 用系统默认应用打开）

pptx 查看器工具条常驻「用系统应用打开」入口（不依赖 LibreOffice 检测 / 可选包）；点击经既有 `open_file_external` 用系统默认应用打开源文件；失败可读提示不白屏；不改原生渲染路径与文件字节。

| id | kind | claim | assert | source |
|---|---|---|---|---|
| A-4.1 | state-machine | 按钮常驻可见（不依赖 LibreOffice 检测） | 打开任意含页 pptx，`data-testid="pptx-open-external"` 按钮可见；`detect_libreoffice` 返回 null 时按钮仍在 | 决策:D5 |
| A-4.2 | state-machine | 点击经 open_file_external 打开源文件 | 点击后以 `{ path: <源路径> }` 调用既有命令；失败显示可读错误不白屏 | 决策:D5 |
