---
title: Obsidian 插件兼容性调研：包数据、能力对齐与代码级运行时
type: research
status: draft
source_of_truth: supporting
last_updated: 2026-11-30
---

# Obsidian 插件兼容性调研：包数据、能力对齐与代码级运行时

> 目的：回答 #1804「本仓要不要兼容 Obsidian 插件、兼容到什么程度」的范围问题，为 A/B/C 三选一提供一手事实、成本边界与建议。
> 关联：[#1804](https://github.com/jianxi-dev/clairis/issues/1804)（研究入口）、B5/M6 manifest v2（已交付）、[插件管理对标研究](./plugin-management-benchmark.md)、[插件化能力提取方案](../../design/pluginization-datafile-settings-rail/01-plugin-capability-extraction.md) C4、[产品铁律](../../product/principles.md) D6。
> 效力：第 6 层 research / supporting，不参与行为裁定；行为真相源在 `openspec/specs/` 与 change。

---

## 一、结论（TL;DR）

1. **代码级兼容（C）在当前产品铁律下不可立项。** 它不是「加一个插件加载器」，而是把「不执行用户代码」（C4）、「扩展点先做数据文件、不做 API」（D6）与「不为插件市场/公开扩展 API 做」（不为谁做 #3）三条同时改写，属于平台级转向；且 Obsidian 自己明确「无法可靠限制插件权限」，兼容宿主必须自建沙箱，成本与攻击面都是月级。
2. **数据面兼容（B）作为「插件兼容」几乎没有用户价值。** 没有 `main.js`，插件的功能一律不生效；`data.json` 是插件私有 schema，宿主只能展示原始 JSON；`styles.css` 依赖 Obsidian 的 DOM 结构与 100+ 个 CSS 变量，导入后大多不生效或误伤界面。把「已导入、可开关」的插件展示给用户而不生效，违背 D2（每个元素证明自己存在）与 D3（操作即所得）。
3. **真正值得做的是「工作流兼容」而非「包兼容」**：① 一个只诊断、不伪装的 **Obsidian 迁移助手（B′）**；② 按下载量头部插件的**能力对齐（D）**，用本仓已有的数据面扩展点逐个承接（模板、任务、表格、日历/日记、看板、主题 token）。两者都不需要改 C4/D6，也不叫「插件兼容」。
4. **对 #1804 三问的回答**：① 不放开第三方代码执行；② 不接受 B 式「插件兼容」，但接受 B′ 式迁移诊断；③ C 不现在立项，复评需同时满足「量化需求 + 安全架构先行 + 接受长期维护」三条件。

---

## 二、先把「兼容 Obsidian 插件」拆成四层

「插件」在 Obsidian 语境里是**代码插件**（社区插件），不是主题、不是 CSS 片段。把兼容拆成四层，才能分别评估成本与价值：

| 层 | 兼容对象 | 用户得到什么 | 与 C4 关系 |
|---|---|---|---|
| **L0 文档层** | vault 里的 Markdown、frontmatter、wikilink、callout、`.obsidian` 部分配置 | 能打开并正确显示笔记 | 不冲突（本仓已大量对齐） |
| **L1 包数据层** | `manifest.json` / `data.json` / `styles.css` | 插件清单可见、设置可见、样式可带入；**功能不生效** | 不冲突（需 CSS 白名单） |
| **L2 声明式能力层** | 把插件功能改写成宿主可消费的声明（菜单/命令/模板/主题 token） | 等价功能可用，但不是原插件 | 不冲突（即本仓 `contributes`） |
| **L3 代码运行时层** | 执行 `main.js` + 提供 `obsidian` 模块与 `app` 对象 | 原插件直接跑起来 | **直接冲突** |

#1804 的 A/B/C 分别对应「不做」「L1」「L3」；本调研补充 L2 的 **B′（迁移诊断）** 与 **D（能力对齐）** 两个务实中间态。

---

## 三、事实基线（一手来源）

### 3.1 生态规模：大、头部集中、长尾极小

截至 2026-11-29，官方 `obsidian-releases` 仓库数据：

| 指标 | 数值 |
|---|---|
| 社区插件数 | **11,061** |
| 社区主题数 | 1,070 |
| 插件累计下载 | **174,945,974** |
| 单插件下载中位数 | **658** |
| ≥100 万下载 | 30 个 |
| ≥10 万下载 | 209 个 |
| ≥1 万下载 | 1,156 个 |
| 前 50 名下载占比 | **54.5%** |
| 前 1%（110 个）下载占比 | **67.2%** |

下载量头部（累计）：Excalidraw 921 万、Templater 630 万、Dataview 541 万、Tasks 469 万、Copilot 402 万、Obsidian Git 354 万、Advanced Tables 341 万、Calendar 331 万、Style Settings 289 万、Kanban 286 万。

**含义**：兼容「插件生态」在数量上不可能（1.1 万个），在价值上只对头部有意义；而头部恰好是 API 依赖最深的（Dataview 的查询引擎、Templater 的模板执行、Excalidraw 的自定义视图、Tasks 的查询解析、Git 的 `child_process`）。

### 3.2 包结构与加载机制：CommonJS + 外部化依赖

- 一个插件 = `.obsidian/plugins/<id>/` 下的 `manifest.json` + `main.js`，可选 `styles.css`、`data.json`。
- 官方示例的 esbuild 配置把 `obsidian`、`electron`、全部 Node 内置模块、全部 `@codemirror/*` 与 `@lezer/*` 标为 external，产物是 **CJS** 单文件；`main.js` 必须默认导出 `Plugin` 子类，通过 `require('obsidian')`、`require('fs')`、`require('electron')` 取能力。
- **宿主含义**：要跑 `main.js`，必须自己实现 `require` 解析，并同时提供 `obsidian`、Electron/Node 与 **与插件构建时同版本的 CM6 实例**。这不是「读一个 JS 文件」，而是复刻一个运行时。

### 3.3 API 面：472 个方法 + 全局 DOM 改写 + 100+ CSS 变量

`obsidian.d.ts`（`obsidian@1.14.4`，11,569 行）统计：

| 维度 | 数量 |
|---|---|
| 导出类型 | 143（其中 103 个 class） |
| class 方法 | **472** |
| class 属性 | 133 |
| 顶层函数/常量 | 55 |
| 全局增补 | `Object/Array/Math/String/Number/Node/Element/HTMLElement/SVGElement/Document/DocumentFragment/Window/Touch` + `createEl/createDiv/createSpan/createSvg/createFragment/fish/fishAll/ajax/ready/sleep/...` |

关键对象规模：

- `Vault` 26 方法（读/写/删/改名/事件）；`Workspace` **29 方法 + 15 属性 + 16 个事件**；`WorkspaceLeaf` 17 方法；`MetadataCache` 5；`FileManager` 7；`Editor` 29 个抽象方法；`Plugin` 20 方法；`Setting` 22 方法。
- `obsidian` npm 包**只有类型**：`main` 为空、`types: obsidian.d.ts`、MIT（本地 `npm view` 实测 1.14.4）。没有可直接复用的实现。

**含义**：shim 不是几十个函数的适配层，而是对「应用对象模型 + 视图/叶子生命周期 + 设置 UI + 文件事件 + DOM 原型」的整体重实现。

### 3.4 编辑器：这是唯一真正可复用的层

- Obsidian 编辑器就是 CodeMirror 6；官方文档原话：Obsidian 的 editor extension 与 CM6 extension 是同一个东西。
- `registerEditorExtension(extension)` 接受任意 CM6 `Extension` 或数组；`@codemirror/state` 与 `@codemirror/view` 由 Obsidian 提供并被 external 掉（peer 版本 6.7.6 / 6.43.13）。
- 但 Obsidian 还导出自己的桥接 state field：`editorEditorField`、`editorInfoField`、`editorLivePreviewField`、`editorViewField`、`livePreviewState`——大量编辑器插件靠它们拿 `MarkdownView` / `TFile`。

**含义**：若只做「编辑器扩展插件」的兼容，CM6 层可以直通；但插件一旦通过桥接字段访问 Obsidian 的 view/file 模型，兼容面立刻回到 L3 的整体重实现。

### 3.5 安全模型：官方没有沙箱，兼容宿主必须自己造

- 默认 **Restricted Mode**，不执行第三方代码；用户显式开启后，插件**继承 Obsidian 的全部权限**。
- 官方原话：Obsidian 无法可靠地把插件限制到特定权限；插件可以访问文件、联网、安装程序。
- 2026-05-12 起官方对**每个版本**做自动安全扫描（此前只审首次提交），但这是**分发侧**的门禁，不是运行侧隔离；且明确不接受新的闭源插件。
- `isDesktopOnly` 只声明「用了 Node/Electron」，不是权限系统。

**含义**：Obsidian 没有可继承的沙箱。任何 L3 宿主都必须自建隔离与能力代理；否则插件可以读整个 vault、外联、调用宿主 IPC。

### 3.6 外部先例：两条路都不轻松

| 项目 | 做法 | 结果 |
|---|---|---|
| **VaultMind** | 自建 `obsidian` shim，`new Function('module','exports','require', code)` 执行 `main.js`；green/yellow/red 分类 | 明确「无沙箱，插件拥有整页权限」；CM6 编辑器扩展、workspace 叶子/视图仍是缺口（stub）；自述目标是复刻 Obsidian **移动端**插件面 |
| **Ignis** | 不复刻 API，改为 shim Electron，让**真正的 Obsidian 应用**跑在浏览器里 | 绕开 API 重实现，但等于分发/运行 Obsidian 本体，不是「本仓兼容插件」 |

**含义**：公开可见的两条 L3 路线，一条是「持续追 API 的开放工程」，一条是「运行 Obsidian 本身」。没有第三条便宜路。

### 3.7 生态形状：没有公开的「深/浅 API 依赖」比例

官方 registry 只有 `{id,name,author,description,repo}`，不含 `isDesktopOnly`、`minAppVersion`，也没有能力标记；官方博客说能力披露（网络/文件/剪贴板）**尚在计划中**。因此「多少插件只用浅 API」**没有可引用数字**，只能估算（见 §8 台账）。可以确定的是：下载头部以深 API 插件为主，长尾中位数仅 658 次下载。

---

## 四、五条路线逐项评估

### A. 不做 Obsidian 插件兼容（M6 保持纯数据面）

- 成本：0。
- 冲突：无。
- 代价：对「从 Obsidian 迁来、依赖某插件」的用户，缺少迁移叙事；但可通过 B′/D 缓解。
- 判断：**当前默认，建议维持到有量化需求。**

### B. 仅数据面兼容（读 manifest / data.json / styles.css，导入为 `kind=config`，不执行 `main.js`）

逐项看「导入后用户实际得到什么」：

| 导入物 | 技术上可行 | 用户价值 | 风险 |
|---|---|---|---|
| `manifest.json` | 可行（纯 JSON，字段可映射） | 只是「知道你装过什么」 | 需要给 Obsidian 插件一个本仓 `kind`；现有 `config/registry/skill` 都不诚实 |
| `data.json` | 可行（整份 JSON） | 插件私有 schema，宿主无法生成有意义表单，只能显示原始 JSON | 用户以为「设置可迁移」，实际开关无效 |
| `styles.css` | 需新增「任意 CSS 注入」通道（当前只有 `theme.toml` 的 `--app-*` 颜色白名单） | 极低：选择器针对 `.workspace-leaf` / `.markdown-preview-view` 等 Obsidian DOM；变量名是 `--text-normal` 等，与本仓 `--app-*` 完全不同 | 误伤宿主 UI；要维护 ~100+ 变量别名与作用域隔离 |
| `main.js` | 不执行 | **功能为 0** | 若界面不显式说明，就是欺骗 |

- 成本估算：导入适配 1–2 天；原始 JSON 查看 0.5 天；`styles.css` 清洗 + 变量映射 + 作用域隔离 2–4 天；诚实标注 UI 0.5 天。合计 **4–8 天**（#1804 原估 3–5 天偏乐观）。
- 判断：**作为「插件兼容」拒绝**。它把「不生效」包装成「已支持」，与 D2/D3 冲突；收益仅是迁移仪式感。

### B′. Obsidian 迁移助手（只诊断、不伪装）

不做「插件导入」，只做一次性迁移体检：

1. 扫描 vault 的 `.obsidian/plugins/*/manifest.json`，列出已装插件与版本；
2. 对每个插件给出三态结论：**本仓已有等价能力**（模板/任务/表格/日历/主题 token 等）/ **可通过数据面迁移**（仅设置类）/ **需要代码执行，暂不支持**；
3. 可迁移项给出一键动作（如把 Templater 模板目录映射到 `templates/`、把 hotkeys 映射到本仓快捷键——若 schema 可对齐）；
4. 全程不写插件目录、不执行任何内容、不改用户 vault。

- 成本：**1–3 天**（只读 + 映射表 + 一个报告页）。
- 价值：直接降低切换摩擦，且结论诚实；可作为产品叙事「从 Obsidian 来」的入口。
- 判断：**若迁移摩擦是真实问题，优先做这个，而不是 B。**

### C. 代码级兼容（沙箱 + `obsidian` shim + 信任门 + 生命周期回滚）

必须自建的最小集合：

1. **模块运行时**：CJS 加载器 + `require` 解析（`obsidian` / `electron` / Node 内置 / `@codemirror/*` / `@lezer/*`）；
2. **API shim**：472 个方法的应用对象模型（Vault/Workspace/MetadataCache/FileManager/Editor/Settings/Modal/Notice/ItemView…）+ 55 个顶层函数 + 全局 DOM 原型增补；
3. **视图系统**：leaf/view 生命周期、布局树、设置页容器、叶子持久化语义；
4. **编辑器桥**：CM6 版本对齐 + 5 个 Obsidian 桥接 state field；
5. **CSS 契约**：100+ 语义变量 + Obsidian DOM 类名；
6. **安全**：独立运行时（不能与主 WebView 同权限）+ 能力代理（fs/网络/剪贴板/密钥）+ 信任门 + 安装/升级/回滚；
7. **兼容矩阵**：按插件逐版本回归（Obsidian API 版本随桌面版发布节奏演进）。

- 成本：**月级起步**（VaultMind 只做移动面子集仍有 CM6/视图缺口），且是**持续成本**，不是一次性交付。
- 安全：本仓 API key 存 OS keyring、vault 是用户全部文档，插件一旦与主 WebView 同权限，即可通过 Tauri IPC 触达允许的命令。真正的隔离需要独立 WebView/进程 + 消息代理，这会改变应用架构，而不只是插件模块。
- 判断：**不立项**；若未来要做，前置条件是「安全架构 + ADR + 信任模型」先于「插件加载器」。

### D. 能力对齐（把「插件兼容」翻译成「工作流兼容」）

按头部插件的**用途**，用本仓已有/可扩展的数据面逐个承接：

| Obsidian 插件（用途） | 本仓承接方式 | 现状 |
|---|---|---|
| Templater / QuickAdd（模板与快速录入） | `templates/` + `snippets/` + 占位符 | 已有，可增强 |
| Tasks（任务查询与勾选） | 任务语法 + 查询/过滤面 | 部分 |
| Advanced Tables（表格编辑） | CM6 表格命令/快捷键 | 待评估 |
| Calendar / Periodic Notes（日记） | 日记命令 + 模板 + 日期占位 | 可做 |
| Kanban（看板） | 数据面 + 视图（非插件） | 待评估 |
| Style Settings（主题微调） | `theme.toml` 白名单 token | 已有（仅颜色） |
| Dataview（查询） | 搜索/反链/属性查询 | 部分，不建议复刻查询语言 |

- 成本：每个工作流 2–10 天，可独立走 OpenSpec change。
- 判断：**这是「兼容 Obsidian 用户」的正确落点**，与 D6 同向，且每项都能独立验收。

---

## 五、与本仓约束的冲突分析

| 约束 | 原文/位置 | 对 C 的影响 | 对 B 的影响 | 对 B′/D 的影响 |
|---|---|---|---|---|
| **C4 不执行用户代码** | `docs/design/pluginization-datafile-settings-rail/01-plugin-capability-extraction.md` §3 C4；`src-tauri/src/extension_packages.rs` 头注释「绝不执行包内任何内容」 | 直接冲突，须先改写 C4 | 不冲突 | 不冲突 |
| **D6 扩展点先做数据文件，不做 API** | `docs/product/principles.md` D6 | 冲突（代码插件即公开 API） | 不冲突 | 同向 |
| **不为插件市场/公开扩展 API 做** | `docs/product/principles.md`「不为谁做」#3 | 冲突 | 不冲突 | 不冲突（不做市场） |
| **M6 零代码执行** | `openspec/specs/extensions/spec.md` EXT-V2-5；archive `extension-package-v2` | 冲突 | 需给 Obsidian 包一个不存在的 `kind`，语义不诚实 | 不冲突 |
| **安全姿态（keyring / 本地文件）** | ADR 0005、Tauri capabilities | 必须独立运行时 + 能力代理，改变架构 | 只读，风险低 | 只读，风险低 |
| **维护成本** | Obsidian API 随桌面版本演进 | 持续追版本，长尾插件永远修不完 | 低 | 低 |

**结论**：C 不是「B5 的后续」，而是「换产品路线」；B 不违反约束但价值不成立；B′/D 与约束同向。

---

## 六、建议（供 #1804 裁决）

1. **对 M6/B5：维持 A。** Obsidian 兼容不阻塞 M6；manifest v2 的 `contributes/permissions/kind` 与 Obsidian 包字段可并存，但**不必**为兼容而改 schema。若做 B′，最多在迁移报告里记录 `origin: obsidian`，不进入包 schema。
2. **不把 B 作为「插件兼容」交付。** 若确实要降低迁移摩擦，做 **B′ 迁移助手**：只读扫描 `.obsidian/plugins`，输出「已有等价 / 可迁移设置 / 需代码执行」三态报告，明确写「插件功能不生效」。
3. **把 D 排进路线图，而不是插件兼容项目。** 以「Obsidian 工作流对齐」为名，按头部用途逐项立项（模板、任务、表格、日记、看板、主题 token），每项独立 change、独立验收。
4. **C 的复评条件（三条同时满足才重开）**：
   - 有量化需求：例如明确的用户请求量/流失原因证据，而不是「最好能兼容」；
   - 安全架构先行：独立运行时 + 能力代理 + 信任门 + 回滚，先出 ADR 与威胁模型；
   - 接受长期维护：承认这是持续追 Obsidian API 的开放工程，按插件逐版本回归。
5. **命名纪律**：在 C 立项前，产品文案不出现「兼容 Obsidian 插件」；只出现「从 Obsidian 迁移」「支持 Obsidian 常用工作流」。避免用户把「清单可见」误解为「插件可用」。

---

## 七、对 #1804 三问的直接回答

| #1804 待裁决 | 回答 | 依据 |
|---|---|---|
| 1. 是否允许执行第三方插件代码（改写 C4）？ | **不允许。** 若未来允许，属平台级转向：先 ADR + 安全架构 + 信任模型，不能作为插件功能顺手做 | §3.5、§4 C、§5 |
| 2. 若不允许，是否接受 B 的「只读数据面兼容」？ | **不接受 B 作为「插件兼容」。** 接受 B′（迁移诊断，明确不生效） | §4 B/B′ |
| 3. 是否为 C 现在立项？ | **不立项。** 等量化需求 + 安全架构 + 维护承诺三条件 | §4 C、§6 |

---

## 八、事实 / 估算台账

| 断言 | 状态 |
|---|---|
| 11,061 插件 / 1,070 主题 / 174.9M 下载 / 中位 658 / 前 50 占 54.5% | 事实（`obsidian-releases` JSON，2026-11-29 抓取并计算） |
| 143 类型 / 103 class / 472 方法 / 133 属性 / 55 顶层函数 | 事实（`obsidian.d.ts` @ `737629a` 统计） |
| `obsidian` npm 仅类型、MIT、`main` 为空 | 事实（`npm view obsidian@1.14.4` 本地实测） |
| 插件为 CJS、`obsidian`/Electron/Node/CM6 外部化 | 事实（官方 sample plugin esbuild 配置 + API README） |
| Obsidian 编辑器为 CM6，`registerEditorExtension` 接受 CM6 Extension | 事实（官方 Editor extensions 文档） |
| 默认 Restricted Mode；插件继承全权限；官方无沙箱 | 事实（官方 Plugin security） |
| 2026-05-12 起每版本自动扫描 | 事实（官方博客） |
| VaultMind 无沙箱、CM6/视图仍有缺口；Ignis 运行 Obsidian 本体 | 事实（两项目公开文档） |
| 「多少插件只用浅 API」无公开数字 | 事实（registry 无能力字段；官方披露尚在计划） |
| B 成本 4–8 天、B′ 1–3 天、C 月级 | **估算**（按本仓现状与 API 面推算，非实测） |
| 「导入 styles.css 大多不生效」 | **推断**（基于变量名与 DOM 类名差异；未做逐插件实测） |
| 插件与主 WebView 同权限即可触达 Tauri IPC | **推断**（Tauri capability 按窗口授予；若做 C 需在威胁模型阶段验证） |

---

## 九、来源

- Obsidian 官方文档：Manifest、Versions、Plugin security、Editor extensions、Workspace、Plugin guidelines、Submission requirements、Developer policies、Community directory FAQ。
- `obsidianmd/obsidian-api` @ `737629a51f6b4d30f8336fa3d38f3df006e322d4`（`obsidian.d.ts`、`package.json`、README）。
- `obsidianmd/obsidian-sample-plugin`（`esbuild.config.mjs`）。
- `obsidianmd/obsidian-releases`（`community-plugins.json`、`community-plugin-stats.json`、`community-css-themes.json`）。
- Obsidian 博客《The future of Obsidian plugins》（2026-05-12）。
- 外部先例：VaultMind `docs/obsidian-plugin-compatibility-plan.md`；Ignis README。
- 本仓：[产品铁律](../../product/principles.md)、[插件化能力提取方案](../../design/pluginization-datafile-settings-rail/01-plugin-capability-extraction.md)、[扩展点规格](../../../openspec/specs/extensions/spec.md)、`src-tauri/src/extension_packages.rs`、[可塑性交付计划](../../delivery/plans/malleability-delivery-plan.md)、[插件管理对标研究](./plugin-management-benchmark.md)。
