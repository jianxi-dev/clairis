# design — format-fidelity-a

> 输入：定稿方案 §3 / §3.1 / §9 / §16.2（`docs/design/explorations/format-viewers-and-document-agent-strategy.md`，最终 v7）；spec issue #2787 与其 `## 输入对账` 8 条；`docs/requirements/format-fidelity-a/{requirements,input-package}.md`；change #1 既有基座（`document_service.rs`、`.viewer-scope`、`e2e/fixtures/viewers/`、依赖审计规 #2771）。

## 决策

### D1 DOCX 双层职责（视觉 = docx-preview，结构 = Rust）

沿用定稿方案 §3 的职责划分，**两层互不替代**：

- **视觉层**：`DocxViewer.tsx` 引入 `docx-preview`（Apache-2.0），在独立容器（`.viewer-scope` 内新作用域类，如 `.docx-fidelity`）渲染。渲染前对解包后的 XML 走既有受控通路（临时 `DocumentHandle` / `read_document_bytes`），`docx-preview` 配置：禁 `altChunk`、禁远程图片 / 字体 / 样式、禁超链接导航（`inWrapper` / `ignoreFonts` 等按依赖审计后的实际 API 定），DOM 经 DOMPurify 二次净化（依赖已在 `package.json`）。**本地嵌入图**：`word/media/*` 内的图片由 Rust 受控读出后以本地协议（`asset://` / `convertFileSrc`）或 data URI 注入，**不发起任何远程请求**（对账 #4 裁决口径）。
- **结构层**：`src-tauri/src/docx_viewer.rs` 新增解析 `word/document.xml` 的顶层元素区间（`w:p` / `w:tbl`），产出结构单元列表：kind（paragraph / heading / table / list）、标题路径、块序、原文 hash，合成稳定 `blockKey`（`标题路径 + 块序 + 原文 hash`，对齐 GenOffice §16.2 块锚点身份与总方案 §5.3 `SourceRef.locator`）。blockKey 是后续 `agent-citations-suggestions` 引用定位的契约，本 change 只落「产出 + 暴露」，不做 Agent 侧接线。

### D2 DOCX citation DOM 对齐 spike（硬门槛，先跑）

按 §9-1 与对账 #3：spike 是**独立小票、先行执行**——docx-preview 生成 DOM 后按「标题路径 + 段落序号」匹配 Rust blockKey，往 DOM 节点打 `data-biaoyue-anchor="<blockKey>"`；spike 验证表格 / 列表 / 合并单元格三类形态。

- **通过判据**：三类形态的锚点命中率为可接受水平（夹具上三类形态逐块可定位），原始输出落 `.artifacts/`。
- **未过降级**：DOCX 降级为「仅读取 / 选中提取」——视觉层保留 docx-preview，锚点票取消，引用 chip 不承诺，验收按降级路径判定。**spike 结果不阻塞 XLSX / DRAWIO 票**（对账 #3 处置）。

### D3 XLSX Rust 模型扩展（§3.1 全项 + fail-closed）

`xlsx_viewer.rs` 的 `XlsxCell/XlsxSheet` 模型扩展：

- **styles.xml**：字体（名称 / 字号 / 粗体 / 斜体 / 颜色 RGB + 索引 + 主题 tint）、填充（图案 + 前景/背景色）、边框（上下左右 + 样式 + 色）、水平 / 垂直对齐、wrap、旋转（0 / 90）、数字格式（内置编号区间 + 自定义格式串的常见日期时间子集，日期序列号换算如 `46336→2026-11-10`）。
- **布局**：列宽 / 行高（含自定义与默认值）、合并单元格（merge ranges）、隐藏行列、冻结窗格（topLeft / firstRow / firstCol）、sheet 顺序与名称、公式缓存值（`<f>` 存在时取 `<v>` 缓存值，不重算）。
- **fail-closed**（§16.2）：单次区间单元格上限约 **100k**、区间等待约 **750ms**、单块约 **256 行**——超限 / 不安全时整体失败 + 聚合告警，**不静默降级成纯文本**（对齐 §3.1「不得静默降级」）。后台解析**可取消**。

### D4 XLSX 前端虚拟网格（虚拟滚动优先）

`XlsxViewer.tsx` 重写为虚拟网格（对账 #6 裁决：虚拟滚动优先，分块流式为性能手段）：

- **有界视口**：只渲染可视区间 + 缓冲行；滚动时向 Rust 请求区间、释放旧区间（§16.2 契约）；Rust 侧分块流式供数。
- **列宽保真**：按 Rust 模型的列宽（EMU→px）渲染列；宽表横向滚动（复用 `.viewer-scope table` 既有横向滚动基座，虚拟网格容器适配）。
- **冻结窗格**：冻结行 / 列在视口内常驻；合并单元格按 merge range 渲染；隐藏行列不渲染。
- **数字格式**：按格式 ID / 格式串格式化显示值（千分位 / 百分比 / 货币 / 日期时间）；原始值保留在 data 属性供机检。

### D5 DRAWIO 官方 viewer（本地打包 + sandbox，替换自研 SVG）

对账 #7 裁决：官方 viewer **替换**自研 SVG（唯一渲染路径，自研实现保留在 git 历史可回退）：

- **打包**：`viewer.min.js`（Apache-2.0，约 3.86MB）本地打包进 `public/viewers/drawio/`（或经 Vite `import`），构建产物含资源，**离线判定门**：渲染全流程不发起任何远程请求（先过 #2771 审计规，license / 版本 / sha256 / 运行时资源）。
- **沙箱**：sandbox iframe（`sandbox` 属性禁 script-same-origin 之外的跳转能力按依赖审计后的最小集定；viewer 脚本在 iframe 内执行，宿主与 iframe 经 `postMessage` 传图数据），HTML 标签净化、外链阻断；iframe CSP per-response。
- **多页**：Rust `drawio_viewer.rs` 解码 `<diagrams>` 多页（含压缩 diagram 的 base64+deflate），返回页清单（页名 / 页 id / 页内容）；前端页面切换 UI（页签下拉）、适应画布（fit）、缩放（+/−/reset）。
- **占位**：自定义 stencil viewer 不支持时显式告警条（不静默丢弃，对齐「显式占位」验收）。

### D6 夹具与一致性制品（三格式共用）

- **夹具**：`e2e/fixtures/viewers/` 内新增三格式合成夹具——docx：多级编号列表 / 表格 / 合并单元格 / 本地嵌入图 / 页眉页脚 / 样式差异（字号段距）；xlsx：§3.1 每项样式至少一单元格 + 列宽差异 + 合并 + 冻结 + 数字格式逐类 + 公式缓存值；drawio：多页 + 官方 shape（含 cylinder/document）+ 拐点正交边 + 父子相对坐标 + 损坏文件。真实业务样本后补（对账 #8）。
- **一致性制品**：无原型 change，锚点走 `exact` / `state-machine`（几何 / 颜色 / 字体 / 内容可断言计算样式与文本）；三格式共用验证基线（`anchors.md` → `conformance.json` → `conformance.lock`），G0 程序化生成锁定。

### D7 依赖审计与 ACL 前置

- `docx-preview`、drawio `viewer.min.js`：先过 `docs/delivery/format-viewers-dependency-audit.md` 四栏审计（license / 版本 / sha256 / 运行时资源 + 离线渲染判定门），审计记录落该文档，**先审计后合并**（#2771）。
- 新增 Rust Tauri 命令（xlsx 区间读取 / docx 结构单元 / drawio 页清单等）必须 `npm run acl:fix` 登记 `app-commands.toml`。

### D8 测试与 e2e 组织

- **QG-4**：断言计算样式 / 几何 / 文本（编号字形、列宽像素、单元格格式化显示值、iframe viewer 存在性与页切换后画布变化），禁断言「元素存在」。
- **e2e**：沿用 `e2e/tauri/` mock 桥（`__biaoyue_openFile__`）+ `e2e/fixtures/viewers/` 夹具；三格式各覆盖「打开 → 渲染 → 损坏 → 不可保存」四态。
- **vitest**：Rust 单测（模型解析 / blockKey / 数字格式换算 / 多页解码）+ 前端组件单测（虚拟网格视口计算、格式化函数）。

## 数据面

本 change 不触及数据面路径清单内文件、不改配置 schema 与外观/入口类配置面（viewer 渲染逻辑与样式实现，不新增能力启停项）。`./scripts/cw-data-surface.sh new format-fidelity-a`（G0 阶段二）机检原始输出：

```
SKIP 数据面（未命中信号）: format-fidelity-a
```

故无六栏表；若 G1 实施后 `cw-data-surface.sh diff` 命中信号，按 `docs/agents/data-surface.md` 补六栏表后再收口。

## Migration Plan

- 无配置 schema 变更、无持久化迁移。`DrawioViewer` 替换为官方 viewer 后，旧自研 SVG 保留于 git 历史可回退；`XlsxViewer` 网格重写保持对外数据流（viewer 组件接口）不变，`ContentArea.tsx` 路由不改签名。
- `docx` 结构解析为新增能力，不改既有 `docx_viewer.rs` 既有命令语义（只增不改）；前端 `.docx-readonly` 旧渲染类由新作用域类替代，`viewers.css` 内旧 docx 段随替换清理。

## 风险与权衡

| 风险 | 处置 |
|---|---|
| docx-preview 与 Rust blockKey 对不齐（表格 / 列表嵌套） | spike 先行（D2）；未过走降级路径，不阻塞其他票 |
| viewer.min.js 3.86MB 拉大包体 | 审计门 + 懒加载（iframe 按需加载，非首屏）；已知上限，接受 |
| xlsx 大文件虚拟网格复杂度 | 契约上限先行（100k / 750ms / 256 行），fail-closed 兜底；夹具覆盖极端值 |
| WKWebView 字体度量 / 沙箱行为差异 | e2e 只作防退化守卫，交付说明标「需真机确认」 |
