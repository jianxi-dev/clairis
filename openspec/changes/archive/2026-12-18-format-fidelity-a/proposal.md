# proposal — format-fidelity-a

> 需求定义面：spec issue [#2787](https://github.com/jianxi-dev/clairis/issues/2787)（含 `## 输入对账` 8 条评论）；四要素：`docs/requirements/format-fidelity-a/requirements.md`；输入包（L-1 五契约）：`docs/requirements/format-fidelity-a/input-package.md`。

## Why

change `viewer-document-foundations` 已把三个格式的只读查看接进了阅读空间（受控通路 + 样式隔离 + 宏检测），但「能看」离「看得懂」还差一层保真：docx 只渲染受控节点——无编号恢复（`•/1./1.1`）、无字号/段距/表格样式/页眉页脚、无图片、无合并单元格；xlsx 全部压成等宽格子——无列宽/行高/合并/冻结/数字格式；drawio 仍走自研 SVG，官方 shape/stencil 与父子相对坐标大量失真。用户拿正式 Word/Excel/流程图进来读不懂结构、看错几何。定稿方案（`docs/design/explorations/format-viewers-and-document-agent-strategy.md` §3 / §3.1 / §9，最终 v7 含 GenOffice §16 修订，Codex 三轮终审通过）把这三个格式列为第一波高频痛点，且基座（受控通路、`.viewer-scope` 隔离、依赖审计规 #2771）已在本 worktree `feat/fidelity-a-planning`（= main `4d72a647`）铺好，现在正是推保真的时机。本 change 对应总方案 §8.1 第一波第 2 项。

## What Changes

- **DOCX L2 版面忠实（`reading`）**：视觉层改用 `docx-preview`（Apache-2.0）在独立容器渲染——DOMPurify 净化、禁 altChunk / 远程图片 / 远程字体 / 远程样式 / 链接外发；本地嵌入图（`word/media` 内）经受控通路以本地协议展示；结构层由 Rust 新增解析 `word/document.xml` 产出段落 / 标题 / 表格 / 列表与稳定 `blockKey`（标题路径 + 块序 + 原文 hash）。**citation DOM 对齐 spike 为硬门槛（先跑，独立小票）**：spike 未过则 DOCX 降级为仅读取 / 选中提取，不承诺精确引用 chip，验收按降级路径判定（对账 #3 处置）。
- **XLSX 样式矩阵 + 虚拟网格（`reading`）**：Rust `read_xlsx_model` 扩展到 §3.1 全项——`styles.xml`（字体名称/字号/粗斜/颜色、填充、边框、水平/垂直对齐、wrap、旋转 0/90、数字格式：常规/整数/小数/千分位/百分比/货币/内置及常见日期时间）+ 列宽 / 行高 / 合并单元格 / 隐藏行列 / 冻结窗格 / sheet 顺序名称 / 公式缓存值；前端虚拟网格按列宽渲染、虚拟滚动优先（视口渲染 + 分块流式，§16.2 契约：约 256 行/块、单区间单元格上限约 100k、区间等待约 750ms、滚动释放旧区间、后台解析可取消），fail-closed（超限/不安全整体失败 + 聚合告警，不静默降级成纯文本）。
- **DRAWIO 官方 viewer（`reading`）**：本地打包官方 `viewer.min.js`（Apache-2.0，约 3.86MB，离线判定门：渲染不依赖任何远程资源）在 sandbox iframe 内渲染，**替换**自研 SVG（对账 #7 处置：官方 viewer 为唯一 drawio 渲染路径）；Rust 校验 / 解码多页（含压缩 diagram）；支持页面切换 / 适应画布 / 缩放；HTML 标签净化、外链阻断、自定义 stencil 不支持时显式告警。
- **夹具与一致性制品**：三格式共用真实业务样本形态的合成夹具 + L2 子集一致性制品（内容 / 几何 / 颜色 / 字体 / 显式占位无静默丢失），G0 程序化生成并锁定哈希（对账 #8：先合成夹具，真实样本后补）。
- **依赖审计前置**：`docx-preview` / drawio `viewer.min.js` / 打包资源先过 #2771 审计规（license / 版本 / sha256 / 运行时资源 + 离线渲染判定门），**先审计后合并**。

## Capabilities

### New Capabilities

- （无）

### Modified Capabilities

- `reading`: 三个格式的只读查看 requirement 从「受控节点最小渲染」升级为「L2 版面忠实」——docx（docx-preview 视觉 + 结构锚点 + spike 降级路径）、xlsx（§3.1 样式矩阵 + 虚拟网格 + fail-closed）、drawio（官方 viewer 沙箱 + 多页）；`只读 view 内容安全边界` 同步修订（docx-preview 净化口径、sandbox 既有约定保持）。

## Impact

- 规格：`openspec/specs/reading/spec.md`（delta：MODIFIED docx/xlsx/drawio 查看 requirement + ADDED 保真 requirement）。`navigation` 不动；`diagram-rendering`（mermaid 图块）不动。
- 代码（前端）：`src/components/Content/DocxViewer.tsx`（docx-preview 容器 + 净化 + 本地图片协议）、`src/components/Content/XlsxViewer.tsx`（虚拟网格 + 列宽 + 冻结 + 数字格式渲染）、`src/components/Content/DrawioViewer.tsx`（sandbox iframe + 官方 viewer + 多页切换）、`src/components/Content/ContentArea.tsx`（路由传参适配）、`src/styles/viewers.css`（三格式样式；新 CSS 文件禁 `px`，发丝线用 `0.0625rem`）。
- 代码（Rust）：`src-tauri/src/docx_viewer.rs`（结构解析 + blockKey）、`src-tauri/src/xlsx_viewer.rs`（§3.1 模型扩展）、`src-tauri/src/drawio_viewer.rs`（多页解码 + 压缩 diagram）、新增 Tauri 命令须 `npm run acl:fix` 登记 `app-commands.toml`。
- 依赖：`package.json` 新增 `docx-preview`（先过审计规）；`public/viewers/drawio/viewer.min.js` 本地打包资源（先过审计规）。
- 数据面：本 change 不触及数据面路径清单内文件、不改配置 schema 与外观/入口类配置面（viewer 渲染逻辑与样式实现，不新增能力启停项）。`./scripts/cw-data-surface.sh new format-fidelity-a` 机检判 **SKIP 数据面（未命中信号）**（原始输出已录于 design.md）。
- e2e：沿用 change #1 的 `e2e/fixtures/viewers/` 夹具目录与 `e2e/tauri/` mock 桥组织方式，三格式各覆盖「打开 → 渲染 → 损坏 → 不可保存」。
- **明确不做**：PPTX / EXCALIDRAW（`format-fidelity-b`）；编辑 / 存回；公式引擎重算（只读缓存值）；宏执行；透视表 / 条件格式全量 / 数据验证 / 切片器 / 图表 / 图片外链 / 跨簿引用 / 打印分页；LibreOffice headless 包；数据源管理 / 索引 / 搜索。
