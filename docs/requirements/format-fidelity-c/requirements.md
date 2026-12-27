# requirements.md — format-fidelity-c

> 本 change 由用户直接请求（本地流程，无 GitHub spec issue / 票）。三项均来自 `pptx-element-coverage` 晨报列为「范围外」的条目，用户 2026-12-24 指令「P3 高保真包、zip>2000、#3012，立 change 开干」。对应总方案 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.4（可选高保真转换包）与 §3 PPTX L2 子集。

## What（做什么）

1. **zip 条目上限 2000 → 8000**：共享常量 `MAX_ZIP_ENTRIES`（`src-tauri/src/docx_viewer.rs`，`pub(crate)`，docx / xmind / pptx 查看器共用）从 2000 提到 8000。真实样本 `致远 COP-A8 协同管理软件V10.0 SP1版 发布文档 应用篇.pptx`（2261 条目，其中 1208 个是 WPS 导出附带的 `ppt/tags` 工件）曾被 2000 拒收；其核心 XML（slides + rels + layouts + masters + theme + charts + diagrams）解压后仅 9.5 MB，远低于不变的 64 MB `MAX_ZIP_TOTAL_BYTES`。真正的 zip-bomb 防护是**不变**的总量 / 单文件 / 媒体三条上限，条目数只是体积粗筛。`extension_packages.rs` 有自己独立的 2000 常量（不同域），不动。
2. **#3012 结构化 pptx 页标题 / 正文块渲染**：前端 `PptxViewer.tsx` 把含形状的页路由到 `StructuredSlide`，而该组件只渲染形状，`pptx-title` / `pptx-block` DOM 在结构化页上不存在，模型 `title` / `blocks` 中未被任何形状文本覆盖的内容被整段丢弃。修复为：结构化页在**未被形状文本覆盖**时补渲染 title（`pptx-title`，画布上方）与 blocks（`pptx-block`，画布下方）；覆盖判定 = 形状全文或任一段落折叠空白后与候选相等，已被覆盖的文本不重复显示。纯文本回退页与缩略图行为不变；演示覆盖层不改。
3. **P3 高保真预览（可选 LibreOffice）**：按策略 §8.4 的可选扩展包，做**检测式**接入——只检测用户本机是否已安装 `soffice`，不下载、不打包（因此不存在「下载 sha256 校验」路径，与 §8.4 字面偏差见 design D3）。检测命中时 pptx 查看器工具条出现「高保真预览」按钮；点击经新命令 `convert_pptx_hifi` 以外部进程 `soffice --headless --convert-to pdf` 转换（MPL-2.0，无链接、不分发，无许可污染；先例 `open_file_external` 已 spawn `open`/`explorer`/`xdg-open`），产物 PDF 经既有 `open-document-path` 事件交给既有 PDF 查看器打开。转换结果按「源路径 sha256 + 源 mtime」缓存于 `temp/biaoyue-pptx-hifi/`，120 秒超时后杀子进程。原生 L2 渲染仍是默认查看路径。
4. **用系统默认应用打开入口（用户裁决 A+C 补充）**：pptx 查看器工具条在存在可渲染页时常驻「用系统应用打开」入口，不依赖 LibreOffice 检测、不依赖任何可选包；点击经既有 `open_file_external` 命令以 `{ path: <源路径> }` 用系统默认应用打开当前 pptx 源文件；失败（无关联应用等）显示可读错误且不白屏；不改原生渲染路径与文件字节。零新依赖、零后端改动。

## Why（为什么）

`pptx-element-coverage` 晨报把三项列为范围外，用户随即要求单独立 change 开干：

- **zip>2000**：真实业务演示（致远 COP-A8，2261 条目）被 2000 上限拒收，用户无法打开。条目数上限本是「整体体积的粗筛」，真正的炸弹防护由不变的总量 / 单文件 / 媒体上限承担；2000 对含大量 WPS `ppt/tags` 工件或大量备注页的真实演示过于保守。
- **#3012**：结构化 pptx 页（含形状）不渲染标题占位 / 正文块 DOM，模型里未被形状覆盖的标题与正文被静默丢弃，用户「看不到页标题」。issue 期望「结构化 pptx 页仍应渲染标题占位文本（页眉或画布内）」。
- **P3 高保真包**：策略 §8.4 把它列为可选扩展包，用于复杂 PPTX / 图表或导出前校验，不作为默认查看路径。本 change 以「检测用户已安装」的方式落地，避免随基线分发 410MB LibreOffice。

## Scope（范围）

- **后端**：`src-tauri/src/docx_viewer.rs`（`MAX_ZIP_ENTRIES` 2000 → 8000）、`src-tauri/src/pptx_hifi.rs`（新增：`detect_libreoffice` / `convert_pptx_hifi`）、`src-tauri/src/lib.rs`（注册两命令）、`src-tauri/permissions/app-commands.toml` 与 `src-tauri/gen/schemas/acl-manifests.json`（ACL 登记）。
- **前端**：`src/components/Content/PptxViewer.tsx`（`StructuredSlide` 补未覆盖 title / blocks；工具条「高保真预览」按钮 + `openHifi`；`detect_libreoffice` 探测）、`src/styles/viewers.css`（结构化页 title / blocks 排版复用既有 `.pptx-title` / `.pptx-block`）。
- **测试**：`src/__tests__/components/PptxViewer.test.tsx`（#3012 去重与顺序、高保真按钮 / 加载态 / 失败 / 缓存）、`src-tauri/src/docx_viewer.rs` 单测（2500 条目可开、>8000 拒收）、`src-tauri/src/pptx_hifi.rs` 单测（fake `soffice` 脚本 / 超时 / 缓存复用）、`e2e/mocks/tauri-mock.js`（mock两命令）。
- **制品**：`openspec/changes/format-fidelity-c/**`、`docs/requirements/format-fidelity-c/requirements.md`。
- **规格**：`reading` delta（ADDED 三条 requirement）；合并后 sync 主规格。
- **数据面**：无新增配置字段 / 存储 / 图标 / 菜单数据面（检测自动、按钮为局部 UI）；见 design `## 数据面`。

## Non-goals（明确不做）

- 不打包 / 不下载 LibreOffice（只检测用户已安装；无「下载 sha256 校验」路径）。
- 不引入 Poppler（LibreOffice 直接转 PDF，交既有 PDF 查看器渲染）。
- 不做「导出前校验」AI 流程（策略 §8.4 的后半句不在本 change）。
- 不做占位文本继承（空 `txBody` 从 layout 继承标题文本——#3012 范围外，记录为已知缺口）。
- 不改演示覆盖层标题条（演示态画布即全部内容，加标题条改变演示版式）。
- 不动 `extension_packages.rs` 的 2000 条目上限（不同域）。
- 不改 `openspec/specs/` 主规格（只写本 change delta，合并后 sync）。

## 需求输入包（五要点）

- **来源**：用户直接请求（2026-12-24 指令「P3 高保真包、zip>2000、#3012，立 change 开干」）；策略 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` §8.4；GitHub issue #3012（`[bug][change=format-fidelity-b] 结构化 pptx 页不渲染标题占位/正文块 DOM`）；`openspec/changes/pptx-element-coverage/sample-ledger.md`（2026-12-23 实扫 60 份 / 59 可读 / 1 份 zip 条目 >2000 被拒）。
- **空白显式**：`open-question: 高保真转换依赖用户本机 LibreOffice，开发机未安装（soffice 不在 PATH、无 /Applications/LibreOffice.app）`——Rust 侧以可注入候选路径 + 临时目录 fake `soffice` 脚本验证，真机收益待用户实测；`open-question: 占位文本继承（空 txBody 从 layout 继承）明确不做`——#3012 范围外，记录为已知缺口。
- **一手证据**：`src-tauri/src/docx_viewer.rs:38` `MAX_ZIP_ENTRIES: usize = 8000`（本 change 已落地）；真实样本 `~/Downloads/致远 COP-A8 ...应用篇.pptx` 实测 2261 条目（1208 × `ppt/tags` / 462 slides / 365 media / 138 notesSlides / 56 slideLayouts / 8 masters / 5 theme / 4 notesMasters），核心 XML 解压 9.5 MB，media 108.5 MB；issue #3012 标题与期望原文；策略 §8.4 原文。
- **冲突**：策略 §8.4 字面为「用户显式安装，sha256 校验、按需下载，不随基线分发」，本 change 取「检测用户已安装、不下载不打包」——与「按需下载」字面偏离，理由：用户显式安装替代按需下载，攻击面更小、无分发包体许可问题（见 design D3）。
- **验收锚点**：`openspec/changes/format-fidelity-c/anchors.md`（R-1..R-3）；`conformance.json` / `conformance.lock` 由 `./scripts/cw-conformance.sh generate|lock|verify` 生成。

## 输入对账（3 条）

| # | 功能模块 | 用户原话 | agent 理解（行为化复述） | 歧义点/候选（★=默认） | 冲突/疑点 | 处置 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | zip 条目上限 | zip>2000 | 共享 `MAX_ZIP_ENTRIES` 2000 → 8000，真实 2261 条目样本可打开，真炸弹防护（总量 / 单文件 / 媒体上限）不变 | ★8000（另一解：只放宽 pptx 专用常量） | `extension_packages` 有独立 2000 常量，是否同改？ | 做票 |
| 2 | 结构化页标题 / 正文块 | #3012 | 结构化页在标题 / 正文块未被形状文本覆盖时补渲染 `pptx-title` / `pptx-block`，已覆盖的不重复 | ★画布上方标题 + 画布下方块（另一解：仅页眉） | 演示覆盖层是否同步加标题条？ | 做票 |
| 3 | 高保真预览 | P3 高保真包 | 检测本机 `soffice` → 工具条出现「高保真预览」→ 外部进程转 PDF → 既有 PDF 查看器打开；不下载不打包 | ★检测用户已安装（另一解：按需下载 + sha256 校验） | 与策略 §8.4「按需下载」字面偏离 | 做票 |

确认：用户 2026-12-24 指令「P3 高保真包、zip>2000、#3012，立 change 开干」；同日对高保真处置裁决 A+C（保留检测式 + 补系统应用打开入口）。
