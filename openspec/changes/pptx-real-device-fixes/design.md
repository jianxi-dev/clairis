# 设计 — pptx-real-device-fixes

> 本 change 由用户 2026-12-24 真机测试反馈直接驱动（本地流程，无 GitHub spec issue / 票）。输入对账见 `docs/requirements/pptx-real-device-fixes/requirements.md` 的「输入对账（3 条）」。本 change 叠加在未合并的 `feat/format-fidelity-c`（分支 `fix/pptx-real-device-fixes` @ 81e4203a）之上，同一 worktree。

## Context（现状与实测）

1. **图片破图**：`resolve_pptx_image`（`src-tauri/src/pptx_viewer.rs:1415`）经 `extract_pptx_entry`（`:1233`）把 `ppt/media/*` 提取到 `std::env::temp_dir().join("biaoyue-pptx-media")`（`:1262`），返回**绝对路径**。前端 `usePptxImageMap`（`src/components/Content/PptxViewer.tsx:1750`）拿到路径直接存 map，`ShapeNode` 把它当 `<img src>`（`:1281`）。WebView 把 `/var/folders/...` 当相对 URL → 404 → 破图。同时 `src-tauri/tauri.conf.json:59-70` 的 `assetProtocol.scope` 含 `$HOME/**`、`$APPDATA/**`、`$APPLOCALDATA/**`、`$APPCONFIG/**`、`$APPCACHE/**`、`/Volumes/**`、`/Users/Shared/**`、`/private/tmp/**`，**无 `$TEMP/**`**。CSP `img-src` 已含 `asset:` 与 `http://asset.localhost`（`tauri.conf.json:50`），故只要转成 asset URL 即可加载。该问题自 #3054（模型 JSON 瘦身、图片改按需加载，commit `cade5e61`）引入 imageEntry 直连路径起就存在。后端提取本身正常：探针实测大冢 slide1 有 image shapes，`image_entry=ppt/media/image15.png` / `image16.png`。
2. **表格页「变成文字」**：#3012 的 `uncoveredSlideText`（`PptxViewer.tsx:1673`）用 `shapeTexts`（`:1655`）构建覆盖集，而 `shapeTexts` 只读 `shape.paragraphs`。表格形状（`shape.table.rows[].cells[].paragraphs`，后端 `pptx_render.rs:1846` 已解析单元格段落）不在覆盖集内，表格页（如安擎 slide3）把单元格文字当未覆盖 blocks 在画布下方重复倾倒。
3. **占位条噪音**：`walk_sp_tree`（`pptx_render.rs:2520`）遍历 `spTree` 子节点，`match child.local()` 的 `other` 分支（`:2626-2645`）对任何未识别子节点产出 `unknown-element` 诊断。`p:spTree` 的固定子节点含 `p:nvGrpSpPr` 与 `p:grpSpPr` 两个结构元素，二者每页必然出现 → 每页固定 2 条 `unknown-element`。探针实测 60 份样本中真实未识别元素为空，该 2 条是唯一来源。
4. **方向键未决**：用户报告「演示 / 非演示按右方向键，PPT 变成另一个 Markdown 文档，无法翻页」，截图显示另一 Markdown 页签（Seeyon Workload Estimator）激活。Atlas 已核查：`PptxViewer.tsx:2461` 非演示 handler 的 `ArrowRight` → `goToSlide(activeIndex + 1)`（前置守卫 `e.defaultPrevented` / 修饰键 / 可编辑元素 / 非活动页签）；`Presentation.tsx:85` 演示 capture handler 的 `ArrowRight` → `goNext()`（仅演示态）；`src/lib/keybindings/resolver.ts:243` 只做显示名映射；`TabBar` 无相关逻辑；mock e2e 单页签键盘翻页通过。**尚未复现**。

## Goals / Non-Goals

**Goals**

- D1：内嵌图片在桌面端可见（asset URL + `$TEMP/**` scope），后端零改动。
- D2：表格页单元格文字不重复倾倒为 `pptx-block`，真正未覆盖的 blocks 仍渲染。
- D3：结构节点不产 `unknown-element` 诊断 / 占位，真实未知元素诊断保留。
- D4：方向键异常记为未决项，补多页签 + 方向键 e2e 复现护栏。

**Non-Goals**

- 不改后端图片提取逻辑（`resolve_pptx_image` / `extract_pptx_entry`）。
- 不改 #3012 的覆盖判定语义（折叠空白后相等），只扩覆盖集。
- 不移除真实未知元素的诊断 / 占位。
- 不声称已修复方向键翻页异常根因（未复现）。
- 不改 `openspec/specs/` 主规格。

## 决策

### D1 图片 asset URL

现状：`resolve_pptx_image` 返回临时缓存绝对路径，前端直入 `<img src>`；`assetProtocol.scope` 未含 `$TEMP/**`；CSP `img-src` 已放行 `asset:`。

决策：

- **scope 增 `"$TEMP/**"`**：`src-tauri/tauri.conf.json` 的 `assetProtocol.scope` 加 `"$TEMP/**"`，覆盖 `std::env::temp_dir()`（macOS 下为 `/var/folders/...` 或 `$TMPDIR`）中的 `biaoyue-pptx-media/` 提取产物。
- **前端转 asset URL**：`usePptxImageMap` 在 `invoke` 拿到 `resolved` 后调 `convertFileSrc(resolved)` 存 map；`<img src>` 用转换后的 URL（`asset://localhost/...`，Windows 为 `http://asset.localhost/...`）。`convertFileSrc` 是本仓既有约定（`PreviewView.tsx:2126` / `LampPet.tsx:154` / `FloatingPreview.tsx:135` 均如此用）；`buildAssetUrl`（`src/renderers/html.ts:17`）用于 HTML 内相对引用保留目录结构，图片单文件不需要，故取 `convertFileSrc`。
- **后端零改动**：`resolve_pptx_image` / `extract_pptx_entry` 的提取路径、缓存键（源路径 + 条目 sha256）、上限（`MAX_PPTX_MEDIA_FILE_BYTES`）均不变。
- **失败路径不变**：`invoke` 拒绝时仍记 null，前端按无图渲染（`ShapeNode` 的 `if (!src) return null`），不崩。
- **验收**：`[data-testid="pptx-image"]` 的 `src` 以 `asset://` 开头；解析失败时其余形状照常渲染。

### D2 表格文本覆盖集

现状：`shapeTexts` 只读 `shape.paragraphs`；表格单元格段落（后端已解析进 `shape.table.rows[].cells[].paragraphs`）不在覆盖集内。

决策：

- **并入表格单元格段落**：`shapeTexts` 在既有「整形状全文 + 每段折叠文本」基础上，遍历 `shape.table?.rows ?? []` 的每个 `cell.paragraphs`，复用同一段落文本 helper（run 拼接 + 折叠空白）产出文本条目并入覆盖集。
- **覆盖判定不变**：仍用 `collapseText`（`\s+` → 单空格 + trim）后相等，与 #3012 一致；不引入「包含」判定，避免误判。
- **chart / diagram 不计入**：图表 / SmartArt 的文字本就不从 slide `blocks` 来（`blocks` 来自标题 / 正文占位），本决策只扩表格，不动 chart / diagram 的渲染与诊断。
- **纯文本回退与缩略图不变**：`TextSlideFallback`（无形状页）与缩略图（只渲染画布）行为不变。
- **验收**：表格页单元格文字不再渲染为 `pptx-block`；真正未覆盖的 block 仍渲染。

### D3 结构节点跳过

现状：`walk_sp_tree` 的 `other` 分支对 `p:nvGrpSpPr` / `p:grpSpPr` 产出 `unknown-element` 诊断（每页固定 2 条）。

决策：

- **跳过两个结构节点**：在 `match child.local()` 的 `other` 分支前，对 `local()` 为 `nvGrpSpPr` 或 `grpSpPr` 的子节点直接 `continue`（不产诊断 / 不占位）。这两个节点是 `p:sp` / `p:pic` / `p:grpSp` 等的**属性容器**（非可视元素），本就不该走 unknown 分支。
- **真实未知保留**：其余未识别子节点仍走 `unknown-element` 诊断 + 占位，诊断内容（`tag` = 原始标记名、`detail` 含标记）不变。
- **探针证据**：60 份真实样本中真实未识别元素为空，该 2 条是唯一来源；修复后正常演示页 `unknown-element` 数应为 0。
- **验收**：`cargo test` 覆盖「含 `nvGrpSpPr` / `grpSpPr` 的 spTree 不产 `unknown-element`」「真实未知元素仍产诊断」。

### D4 方向键未决

现状：用户报告按右方向键后 PPT 页签变成另一 Markdown 文档；Atlas 已核查 PptxViewer 非演示 handler、PresentationOverlay capture handler、App 全局 keybindings、TabBar，均无 `ArrowRight` → 切换页签 / 文档的映射；mock e2e 单页签键盘翻页通过。

决策：

- **记为未决项**：本 change 不声称修复该条根因；spec 不设对应 requirement / 锚点。
- **补复现护栏**：前端 e2e 增「多页签（md + pptx）+ 方向键」用例（`e2e/tauri`，mock 桥），覆盖：打开 md + pptx 两个页签 → 焦点在 pptx → 按 ArrowRight / ArrowLeft → 断言仍停在 pptx 且页码变化、活动页签不变；焦点在 md → 断言不切页签。
- **待用户信息**：若护栏仍不能复现，需用户提供最短复现步骤（哪个文件、按前焦点在哪、结果停在哪个页签）后再另开修复。
- **已查路径清单**（记档备查）：`PptxViewer.tsx:2461`（非演示 handler，守卫 + `goToSlide`）、`Presentation.tsx:85`（演示 capture，`goNext`）、`src/lib/keybindings/resolver.ts:243`（显示名映射）、`TabBar`（无）。

## 数据面

> 本 change **不引入新的可配置面**：`assetProtocol.scope` 是 Tauri 安全白名单（决定哪些本地路径可经 asset protocol 读取），非用户可配置字段、非数据面文件；不新增配置字段、不新增存储、不改主题 / 图标 / 菜单 / 轮盘。脚本 `cw-data-surface.sh new` 因 design / proposal / tasks 正文出现「白名单」「菜单」等关键词而命中信号，故按契约补六栏表；表中「存储 / 回滚」为「无写入」，真实改动落在规格 / 校验 / 桥接 / 消费四行。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D2,D3 | — | 图片 asset URL + `$TEMP/**` scope / 表格单元格段落入覆盖集 / `nvGrpSpPr`·`grpSpPr` 跳过写入 `openspec/specs/reading/spec.md` |
| 存储 | 无（只读，不落盘） | 无（不写用户数据、不改配置） | 不新增配置字段、不新增数据面文件；`assetProtocol.scope` 为安全白名单，非用户可配置面 |
| 校验 | `src-tauri/tauri.conf.json` | `assetProtocol.scope` | scope 含 `"$TEMP/**"`；CSP `img-src` 已含 `asset:`，无需改 |
| 桥接 | `src/components/Content/PptxViewer.tsx` | `usePptxImageMap` / `shapeTexts` | 图片路径经 `convertFileSrc` 转 asset URL；`shapeTexts` 并入表格单元格段落 |
| 消费 | `src-tauri/src/pptx_render.rs` | `walk_sp_tree` | 跳过 `nvGrpSpPr` / `grpSpPr`，真实未知元素仍产 `unknown-element`；正常页诊断数不再恒为 2 |
| 回滚 | 无（只读） | 缺省即「无此功能」 | 不写文件、不写配置；移除接线即缺省（图片回裸路径破图、表格回重复倾倒、诊断回固定 +2） |

> 若实现中确需把 `assetProtocol.scope` 做成用户可配置（当前设计明确不做），则按 `docs/agents/data-surface.md` 补真实落点并跑 `cw-data-surface.sh new|tickets|diff`；届时本节结论作废。

## Risks / Trade-offs

- **`$TEMP/**` scope 的安全面**：`$TEMP/**` 覆盖整个临时目录，理论上是较大的读取白名单。缓解：该目录下的文件仅经 asset protocol **读取**（无执行、无写入），且提取产物是应用自己写入的 `biaoyue-pptx-media/` 图片 / 媒体；临时目录中的其他文件不会被应用主动加载（前端只对 `resolve_pptx_image` 返回的路径调 `convertFileSrc`）。可选收窄为 `"$TEMP/biaoyue-pptx-*/**"`，但 Tauri scope glob 对 `$TEMP` 子目录的支持需实测，故先取 `$TEMP/**` 并记录该权衡。
- **图片缓存路径含空格 / 中文**：`convertFileSrc` 会做百分号编码，`buildAssetUrl` 的注释已说明 `convertFileSrc` 把整路径编成一个 segment；单图片加载无相对引用需求，不受影响。
- **表格去重的覆盖集扩大**：并入表格单元格段落可能让某些「表格下方另有同文文本块」的页面不再显示该 block（因被表格覆盖）。这是期望行为（避免重复），但若用户确实需要在表格外再显示同文，属 #3012 覆盖判定的既定语义，不在本 change 调整。
- **结构节点跳过的误伤**：`nvGrpSpPr` / `grpSpPr` 是属性容器，跳过不丢可视内容；但若某真实未知元素恰好叫这两个本地名（极不可能，OOXML 中这两个名字固定为属性容器），会被跳过——可接受。
- **WKWebView 未测**：图片 asset URL 在 Chromium headless 验证，WKWebView 行为需 `npm run tauri dev` 真机确认；e2e 仅防退化守卫。

## 验证策略

- **单测（TS）**：`PptxViewer.test.tsx` 增图片 `src` 为 `asset://` 前缀（mock `convertFileSrc`）、`resolve_pptx_image` 失败不崩；`shapeTexts` 并入表格单元格段落后表格页不渲染 `pptx-block`、未覆盖 block 仍渲染、纯文本回退不变。
- **单测（Rust）**：`pptx_render.rs` 增 `walk_sp_tree` 对含 `nvGrpSpPr` / `grpSpPr` 的 spTree 不产 `unknown-element`、真实未知元素仍产诊断。
- **静态检查**：`npx tsc --noEmit`、`npx eslint src/`、`cargo test --manifest-path src-tauri/Cargo.toml`。
- **e2e**：`e2e/tauri` 增图片 `src` 断言（asset 前缀）与「多页签 + 方向键」复现护栏。
- **机检**：`./scripts/cw-conformance.sh generate|lock|verify pptx-real-device-fixes`；`./scripts/cw-data-surface.sh new pptx-real-device-fixes`；`npm run docs:check`。
- **真机**：`npm run tauri dev` 手点关键路径（大冢 / 安擎图片、表格页、诊断列表），标注「需真机确认」。

## 决策台账（append-only）

| 日期 | 决策 | 依据 |
|---|---|---|
| 2026-12-24 | D1 `assetProtocol.scope` 增 `"$TEMP/**"`，前端经 `convertFileSrc` 转 asset URL，后端零改动 | 用户真机破图；`resolve_pptx_image` 返回裸绝对路径 + scope 无 `$TEMP/**`；CSP 已放行 `asset:` |
| 2026-12-24 | D1 取 `convertFileSrc` 而非 `buildAssetUrl` | 图片单文件无相对引用需求；`buildAssetUrl` 用于 HTML 内相对路径保目录结构 |
| 2026-12-24 | D2 `shapeTexts` 复用段落 helper 并入表格单元格段落，覆盖判定不变 | 表格页重复倾倒；#3012 覆盖判定语义保持 |
| 2026-12-24 | D2 chart / diagram 不计入覆盖集 | 其文字本就不从 slide `blocks` 来 |
| 2026-12-24 | D3 `walk_sp_tree` 跳过 `nvGrpSpPr` / `grpSpPr`，真实未知保留诊断 | 每页固定 2 条诊断；60 样本真实未识别元素为空 |
| 2026-12-24 | D4 方向键异常记为未决项，补多页签 e2e 护栏，不声称修复根因 | Atlas 已查四条路径均无 `ArrowRight` → 切页签映射，未复现 |
| 2026-12-24 | D1 `$TEMP/**` 先取宽口径并记录安全权衡 | Tauri scope glob 对 `$TEMP` 子目录支持需实测；该目录仅经 asset protocol 读取 |
| 2026-12-24 | 真机反馈修复：图片 asset URL + `$TEMP/**` scope；表格单元格文本并入覆盖集；跳过 nvGrpSpPr/grpSpPr 结构节点；方向键异常未复现（多页签 e2e 护栏） | 探针实测每页 2 条 unknown-element 来自结构节点；1768 图片直连路径缺 asset 转换；全量 4199 vitest / 1328 cargo / e2e 24 passed（4 既有基线失败）|
