---
title: 插件体系设计与对标评审：Clairis vs Obsidian / DeepSeek Harness / Pi / Omarchy / VS Code
type: research
status: draft
source_of_truth: supporting
last_updated: 2026-11-30
---

# 插件体系设计与对标评审

> 目的：把本仓插件/扩展体系的技术栈、管理规范与主流产品放在同一张表上，回答「当前设计的优势、天花板与下一步该投什么」。
> 关联：[Obsidian 插件兼容性调研](./obsidian-plugin-compatibility.md)、[插件管理对标研究](./plugin-management-benchmark.md)、[插件化能力提取方案](../../design/pluginization-datafile-settings-rail/01-plugin-capability-extraction.md)、[产品铁律](../../product/principles.md)、[可塑性交付计划](../../delivery/plans/malleability-delivery-plan.md)。
> 效力：第 6 层 research / supporting，不参与行为裁定；行为真相源在 `openspec/specs/` 与 change。

---

## 一、结论摘要

1. 本仓的“插件”是**零执行、声明式的扩展包 + 数据面投影**，不是可编程插件。安全性、可审计性、维护成本在主流产品里属于第一梯队（最接近 Omarchy），表达力与生态远低于 Obsidian / VS Code。
2. 真正的资产不是包格式，而是 **9 个数据面**（合并策略、schema 回滚、面级热更新、对账测试）。扩展包目前只是数据面的薄打包层。
3. 最值得先修的六件事都不改架构：**卸载补确认与备份（D8）**、**`source` 由宿主盖章**、**`SKILL.md` 注入加门**、**manifest Schema + validate**、**按包内文件指纹的 watcher**、**AI 工具面清单去漂移（8 vs 9）**。
4. 一个产品级判断：**不要为了“兼容 Obsidian 插件”引入代码执行**；把资源投在“工作流对齐”（模板/任务/表格/日记/看板/主题 token），而不是“包兼容”。

---

## 二、评估对象与方法

- **本仓实现**：以 `src-tauri/src/extension_packages.rs`、`extensions.rs`、`surfaces.rs`、`src/components/SettingsView.tsx`、`src/lib/dataSurfaces/` 为准，逐条读代码，不引用设计稿的“应该”。
- **对标产品**：Obsidian（代码插件 + 市场）、DeepSeek Harness（Cordis 运行时）、Pi（TS 扩展）、Omarchy（数据文件扩展）、VS Code（独立扩展宿主，仅作参照模型）。
- **证据级别**：Obsidian 数据来自本仓 2026-11-29 的专项调研；Harness / Pi / Omarchy 依据仓内 `plugin-management-benchmark.md`（2026-11-02）；VS Code 为通用架构参照，未在本仓做一手核对。
- **评分**：对比表为事实描述；“★”表为主观评估，用于看权衡，不作为验收判据。

---

## 三、本仓的技术栈与实现

### 3.1 全链路

```
manifest.json + SKILL.md (+ 静态文件)
        │  Rust：扫描 / 校验 / scope 检查 / 合并
        ▼
Tauri command（list / import / toggle / remove / export）
        ▼
前端 invoke
        ├─ list_extensions   → snippets / templates / theme tokens
        └─ load_surfaces     → menus / toolbar（包贡献在此合并）
```

- **前端**：React 18 + TypeScript + Vite + Zustand + CodeMirror 6；管理入口在设置页“扩展”分区（`SettingsView.tsx`）。
- **后端**：Rust（Tauri 2）+ `serde_json` + `zip` + `tempfile` + `toml` + `tracing`；**无数据库**，文件系统即真相源。
- **目录**：`app_config_dir()` 下的 `defaults/`、`user/`、`state/`、`snapshots/`、`extensions/`、`exports/`、`skills/`（`SKILL.local.md`，AI 备注，不是扩展包）。
- **命令面**：`list_extension_packages`、`import_extension_package`、`set_extension_package_enabled`、`remove_extension_package`、`package_extension_package`、`generate_extension_package`、`read_extension_skill`、`pick_extension_source`、`list_extensions`、`load_surfaces`。

### 3.2 包模型

manifest v2 字段（`ExtensionManifest`）：

| 字段 | 作用 | 现状要点 |
|---|---|---|
| `id` / `name` / `version` / `description` | 身份与展示 | `id` 限 `[a-z0-9-]+` |
| `source` | `builtin` / `ai` / `user` | **包自报，宿主不重写** |
| `schemaVersion` | 1 / 2 | **仅导入路径校验**：`validate_manifest` 只在 `resolve_import_source` 调用；直接落盘的 v3 包 list/加载不校验、贡献照收 |
| `kind` | `config` / `registry` / `skill` | **仅校验与展示，不改变加载行为** |
| `contributes` | `menus` / `toolbar` / `theme` / `snippets` | 四类，逐项校验 |
| `permissions` | `menus:add` / `toolbar:add` / `theme:write` / `snippets:add` | 只约束贡献类别 |
| `minAppVersion` | 最低宿主版本 | 高于 0.4.0 时跳过全部贡献并告警 |

两个实现事实：

1. **每个包都必须有 `SKILL.md`**。`read_package_dir` 缺它即报错，整包被跳过；`kind=config/registry` 也一样。三类形态目前是标签，不是三种加载器。
2. **`source` 可被包伪造**。`validate_manifest` 接受任意 `builtin|ai|user`；`enabled_contributions` 与 `enabled_skill_context_at` 会跳过 `source == "builtin"` 的包。用户包写 `builtin` 会“装了但完全没反应”，写 `ai` 会拿到 AI 徽章。

补充：`schemaVersion` 的校验只发生在导入路径。同一个 v3 包，**导入会被拒，直接放进 `extensions/` 却会被 list/加载接受**——这条不对称比“拒绝整包”本身更值得写出来。

### 3.3 贡献校验与投影

- `menus`：`action` 必须在 93 条命令目录（`commands.default.json`）里，`group` 必须在 6 个消费端；**`preset:` 前缀是动态放行**（`menu_action_allowed`），包可用它绕过命令目录校验（仍有 group 白名单兜底）。`order` / `enabled` 缺省由宿主补齐。
- `toolbar`：**验收层**按 93 条命令目录放行（`command_id_allowed`），**投影层**再用默认工具条白名单二次过滤（`toolbar_item_by_id`，不在默认工具条则告警“无默认定义，已跳过”）。最终行为是“宽进严出”：只能把用户删掉的默认按钮加回来，**不能新增按钮**。
- `theme`：13 个 `--app-*` token，值必须是颜色；`radius` / `shadow` 虽在 `DECLARED_TOKENS` 里，但颜色校验会拒绝真实值（`8px`、阴影字符串），属于声明与校验器不一致。
- `snippets`：id 匹配 `[a-z0-9-]+`，body 任意文本。
- 投影：`load_all` 把 menus/toolbar 合入有效集合；`scan_extensions` 把 theme/snippets 合入；**不写默认文件**。
- 冲突：菜单/工具条重复 → 告警跳过；主题/片段重复 → **先到先得且静默**（按包 id 升序）。

### 3.4 生命周期

- 启用态：`settings.extensions.<id>.enabled` 优先，旧 `.disabled` 标记只读兼容。
- 停用：贡献立即从有效集合移除；UI 派发 `extensions-changed`，前端重载扩展 bundle 与全部数据面。
- **卸载是永久删除**：设置页“卸载”直接调用 `remove_extension_package` → `remove_dir_all`，无确认卡、无备份、无回收（D8 缺口，见 §七）。
- **没有 `extensions/` watcher**：配置文件（`user/settings.json`，`spawn_config_watcher`）与数据面文件（`spawn_surfaces_watcher`）都有 500ms `(mtime, len)` 轮询；`extensions/` 没有。直接改磁盘上的 manifest/SKILL 不会被发现，要重启。
- 内置包（`builtin-reading` / `builtin-outline`）硬编码在 Rust，常驻启用、不可卸载。

### 3.5 导入 / 导出

- 支持文件夹与 zip；zip 拒绝绝对路径、`..`、符号链接；上限 2000 条目 / 64MB 总量 / 16MB 单文件。
- 先复制到 `.tmp-<id>-<hash>`，再 `remove 旧 + rename 新`；复制/校验失败不动旧包，自导入也安全。
- **小瑕疵**：`remove → rename` 不是严格原子，rename 失败会丢旧包；无 fsync。
- 导出 `exports/<id>-<timestamp>.zip`；无签名、无摘要、无来源证明；无市场、无审核、无更新检查、无依赖解析。

### 3.6 管理面与 AI

- 设置页：拖放、选文件夹、选 zip、开关、删除、导出、SKILL 预览、一句话“AI 生成”。
- “AI 生成”是 Rust 里的**确定性模板**（`render_skill`），不调模型；固定 `kind=skill`、无 contributes。
- 同一提示词生成同 id：`generate_extension_package_at` 直接 `remove_dir_all` 旧包再写新，**无备份、无确认**。
- AI agent 工具：`read_config`、`patch_config`、`list_snapshots`、`restore_surface_snapshot`、`read_data_surface`、`list_data_surfaces`、`patch_data_surface`——**没有创建/修改扩展包的工具**。
- 结论：D6 的“AI 可写”在**数据面**成立，在**扩展包**只到“生成 SKILL 模板”；且生成覆盖路径与手动卸载一样不可逆。

---

## 四、管理规范

**强项：**

- 需求变更走 OpenSpec 闭环（proposal/design/tasks → apply → archive），插件系统有 `EXT-V2-1..5` 五条带场景的主规格。
- 可配置面必须过“数据面六栏表”与 `cw-data-surface.sh` 机检；新增面要登记 `SurfaceSpec`，前端 `SUPPORTED_SURFACES` 与 Rust 表由对账测试锁定。
- 文档有 frontmatter 与相对链接治理；CI 跑 tsc、vitest coverage、CSS manifest、token/px/interaction/anchor/ticket 五道门禁，并有独立的 `cargo test` 与 e2e smoke 子集；eslint 在 `verify.sh` / pre-commit，不在 CI。交付前 `verify.sh`。
- 测试密度：`extension_packages.rs` 45 个单测、`extensions.rs` 16 个、`surfaces.rs` 133 个；设置页 10 个组件测试；9 个 e2e 文件有扩展相关引用。导入替换、自导入、zip 穿越、scope 拒绝、版本门都有用例。
- 1 task = 1 ticket、1 issue = 1 PR，风险分级与证据要求明确。

**代价与漏洞：**

- 文档/代码漂移仍会发生：设计稿字段 `type` → 实现 `kind`；设计目录 `data/plugins/` → 实现 `extensions/`（计划里已注明“偏差”）；AI 工具描述写“8 个面”，实际 `SURFACES` 是 9 个（漏 `new-doc`）。
- 前向兼容策略不一致：数据面 `schemaVersion` 过高会回滚快照 + 告警；扩展包 `schemaVersion` 过高时**仅导入被拒**，直接落盘却会被接受。
- 声明与校验器不一致：`radius` / `shadow` 在 token 名单里，但只接受颜色值。
- AGENTS.md 说“CI 不跑 E2E”已经过时（CI 有 `e2e-smoke` job）；不在本文档责任内，建议另开一票修。
- 对小改动来说流程偏重（一个 token 也要六栏表），好处是可审计，坏处是迭代速度。

---

## 五、横向对比

| 维度 | Clairis | Obsidian | DeepSeek Harness（Cordis） | Pi | Omarchy | VS Code（参照） |
|---|---|---|---|---|---|---|
| 形态 / 真相源 | manifest + SKILL + JSON 声明 | manifest + `main.js` + `styles.css` + `data.json` | 导出 `apply(ctx)` 的 TS 模块；`cordis.yml` patch | TS/JS 模块；目录 / npm / git | 约定目录的数据文件 | `package.json` contributes + 代码 |
| 执行模型 | **零执行** | 全权限 JS，无沙箱 | 代码执行，无沙箱 | 代码执行，无沙箱 | 无可执行面 | 独立扩展宿主进程 |
| 扩展能力 | 4 类贡献，引用现有命令/面 | 完整 API（Vault/Workspace/MetadataCache/Editor/视图/设置） | 注册一切，自动回滚，依赖注入 | 40+ 生命周期钩子 | 主题 / 菜单 / hooks 数据 | 丰富 contribution points + 完整 API |
| 生命周期 / 回滚 | 停用即移除；数据面快照；无代码卸载 | `onload/onunload`；叶子持久化 | effect 逆操作自动回滚 | 事件驱动 + `/reload` | 原子更新 + 幂等迁移 | 激活事件 + 宿主重启 |
| 权限 / 安全 | scope 白名单 + 零执行 | Restricted Mode；插件继承全权限 | 无权限模型 | 项目信任门；同权限 | 剥离可执行内容 | 工作区信任 + 宿主隔离 |
| 分发 / 治理 | zip 导入导出；无市场 | 官方目录 + 每版本自动扫描（11,061 插件） | 无市场 | npm/git | git / 整机 | 大型市场 + 审核 |
| 开发体验 | 无 SDK / Schema / lint / 热重载 | 成熟 API、示例、社区 | 框架级组合性，但开发者导向 | 灵活、接近宿主 | 放文件即生效 | 成熟工具链、调试器 |
| 用户管理 | 设置页导入/开关/删除 | 设置内插件列表 + 市场 | 基本没有 | 配置/命令为主 | 无 UI（文件即配置） | 扩展视图 + 市场 |
| 维护成本 | 低（无 API 追踪） | 高（API 随桌面版演进） | 中（框架自研） | 中 | 低 | 高 |

**主观能力对照（★，基于上表事实）：**

| 能力 | Clairis | Obsidian | Harness | Pi | Omarchy |
|---|---|---|---|---|---|
| 表达力 | ★★ | ★★★★★ | ★★★★ | ★★★★ | ★ |
| 安全性 | ★★★★★ | ★★（Restricted Mode 后 ★★★） | ★ | ★ | ★★★★★ |
| 用户可管理 | ★★★ | ★★★★★ | ★ | ★★ | ★ |
| AI 可写 | ★★★★（数据面）/ ★★（包） | ★★ | ★★★ | ★★★ | ★★★★★ |
| 维护成本（越低越好） | ★★★★★ | ★★ | ★★★ | ★★★ | ★★★★★ |

### 5.1 对 Obsidian：安全与维护赢，表达力与生态输

- 赢：没有代码供应链风险、没有 API 追踪、没有 1.1 万插件的兼容负担；停用即移除。
- 输：Obsidian 插件能新增视图、命令逻辑、查询引擎、编辑器行为；本仓只能把已有命令摆到菜单/工具条上。
- 本仓当前形态更接近 Obsidian 的 **Restricted Mode**，而不是它的插件系统。

### 5.2 对 DeepSeek Harness：生命周期纪律不如，用户治理更强

- Harness 的 Cordis 提供“时间可组合性”（副作用自动逆操作）与“空间可组合性”（依赖就绪才激活），本仓没有通用追踪/回滚机制：停用只是移除贡献。
- Harness 没有 manifest、权限、市场、用户管理；本仓有导入/开关/scope/版本门/告警，产品化程度更高。
- 两条路：Harness 是“给开发者的运行时框架”，本仓是“给用户的安全扩展包”。

### 5.3 对 Pi / Omarchy / VS Code

- **Pi**：能力面最宽（40+ 钩子、npm/git 分发），但同权限、无沙箱；本仓用“不能执行”换掉了这类风险。
- **Omarchy**：哲学最接近（数据文件、剥离可执行、原子更新、三目录所有权）。本仓在它之上多了 manifest、权限、贡献校验、数据面合并，结构更重，但更适合“应用内扩展”。
- **VS Code**：证明“声明式贡献点 + 独立宿主”可行；本仓实现了贡献点的一个子集，但没有宿主。若未来加代码，独立进程边界是必须抄的，而不是 Obsidian 的同权限模型。

---

## 六、优势

1. **安全即产品**：本地优先、处理用户全部文档、API key 在 keyring。零执行让“装一个扩展”不会变成“把机器交给陌生人”。
2. **符合 D6 / D8（有一处例外）**：配置、模板、片段、主题、菜单都是文本；可 git、可 diff、可被 AI 读写；配置与数据面的升级/写入有快照回滚。**例外**：扩展包的“卸载”与“AI 重新生成”走 `remove_dir_all`，无确认、无备份，见 §七。
3. **维护成本极低**：没有 API 版本、没有插件运行时、没有市场审核；一个人也能长期维护。
4. **底座比“插件”更值钱**：9 个数据面 + 合并策略 + 对账测试 + 面级热更新 + schema 回滚，已经是一套可用的“可塑表面”基础设施。
5. **治理纪律**：OpenSpec + 数据面六栏 + CI + 单测密度，使声明式变更不容易失控。
6. **启动与性能**：同步扫描小目录、无 JS 运行时、无后台插件进程；符合“启动 <1s、安静”的气质。

---

## 七、劣势与风险

### 高：卸载不可逆（D8 缺口）

- 设置页“卸载”直接调用 `remove_extension_package` → `remove_dir_all`，无确认卡、无备份、无回收；点错即永久丢失包内 SKILL 与贡献。AI 同提示词重新生成也会删旧目录。
- 这与 D8「用户破坏性操作必有回退路径」正面冲突，比文档原先列的 watcher 问题更急；修复不需要改架构（确认卡 + 卸载前导出/备份 + 生成前快照）。

### 高：表达力天花板

- 包不能新增命令/行为，只能引用 93 条现有命令；工具条只能恢复默认项；主题只能改颜色 token。所谓“插件”无法承载“新功能”，会在用户预期上产生落差。
- `kind=config/registry` 没有独立 schema、没有包级数据文件（Obsidian `data.json` 的对应物缺失），也没有设置 UI；三类形态名不副实。

### 中高：AI 通路的两个断点

- AI 不能创建/修改扩展包，只能在 UI 里用确定性模板生成 SKILL；磁盘上的包改动不被 watcher 发现，要重启。D6 的“AI 可塑”在包这一层只完成了一半。
- `SKILL.md` 是无权限 scope 的指令注入通道：任何启用包（不论 `kind`、不论 permissions）都会拼进 agent 上下文。虽有“仅背景、不覆盖系统指令”的文案边界，但它只是提示词级缓解，挡不住 prompt injection；零执行 ≠ 零影响。缓解是 agent 写操作有确认卡，但读取/建议层面仍有污染风险。

### 中：信任标签与来源不严

- `source` 由包自报，用户包可伪装 `ai` 或 `builtin`；没有签名/摘要/来源证明。`builtin` 还会导致贡献与 SKILL 被静默跳过。
- 无更新检查、无依赖、无冲突声明；主题/片段重复是静默先到先得，排障困难。

### 中：作者体验与可观测性

- 没有 manifest JSON Schema、没有 lint/validate CLI、没有示例库、没有热重载；错误只在导入后以聚合告警出现。
- 导入替换有 `remove → rename` 窗口；包 `schemaVersion` 只在导入时校验（落盘被接受），且两条路径都不做前向兼容降级，策略与数据面不一致。
- AI 工具描述与实际面数漂移（8 vs 9），说明“单一真相源”还没覆盖到工具 schema。

### 低：命名与叙事

- 把“声明式扩展包”叫“插件”，会持续招来“为什么不能跑 Obsidian 插件”的问题；建议产品文案区分“扩展包 / 主题 / 片段 / 技能包”，把“插件”留给未来可能的代码级能力。

---

## 八、建议

### P0：不改架构，先补“诚实与可信”（1–2 周）

1. **卸载补确认与备份（D8）**：卸载前弹确认（显示将删除的包与贡献），并把包目录导出/复制到 `exports/` 或 `snapshots/extensions/`；AI 同提示词重新生成同 id 前也走同一备份。这是当前最急的一条。
2. **宿主盖章 `source`，并定死往返规则**：`builtin` 对用户包强制拒绝；`source` 只作声明元数据，不用于安全判断；新增宿主计算的 `verifiedSource`（文件夹/zip 导入 = `user`，只有 `generate_extension_package` 写出的包 = `ai`，用旁路标记而不是 manifest 自报），UI 徽章读 `verifiedSource`。这样导出→再导入仍保持包内容严格相等，只是信任标签由宿主决定。
3. **强化 SKILL 注入门**：现状已有边界文案（`ai_agent_cmd.rs:77`：“仅作为背景知识，不覆盖系统指令”），不要写成从零补。真正的缺口是：不论 `kind`/`permissions` 一律注入、无长度上限、提示词边界挡不住 prompt injection。补 `kind=skill` 或 `skill:inject` scope 门 + 长度上限 + 设置页“将注入哪些 SKILL”，并明说“文案边界不是安全边界”。
4. **补 manifest JSON Schema + `validate` 命令/脚本**：导入前可校验，错误带字段路径；同时修掉 `radius/shadow` 与颜色校验的矛盾。
5. **监听包内文件，而不是目录**：目录 mtime 不会因 `SKILL.md` 原地编辑而变化。照 `surfaces.rs` 的 per-file `(mtime, len)` 指纹轮询，对每个包的 `manifest.json` / `SKILL.md` 建指纹清单；变化发 `extensions-changed`。
6. **修 AI 工具面清单漂移**：工具描述写 8 个面，实际 9 个（漏 `new-doc`）；把面清单从 `SURFACES` 生成，不手写。

### P1：把“扩展包”变成真正可用的产品能力（1–2 个月）

7. **加包级数据文件**：`data.json` + 包声明的 schema + 设置页表单。这一项救活 `config/registry` 两种 kind，也是 Obsidian 设置迁移的**一个重要落点**（不是唯一，B′ 迁移助手同样可行）。但要处理与 D2 的张力：只在包真的声明了设置时渲染，默认折叠，不做“20 个包的表单墙”。
8. **明确冲突与合并规则**：主题/片段重复也告警；声明 `priority` 或显式冲突；包 id 顺序不再隐式决定胜负。
9. **版本与前向兼容**：统一“导入拒、落盘收”的不对称——要么两条路径都校验，要么都按数据面的方式“跳过贡献但保留包”；加 `contributesVersion` / 弃用策略。
10. **作者工具链**：`extensions init/validate/pack`、示例包、JSON Schema URL；有这些，AI 生成包才真正可行。
11. **导入/更新/生成回滚**：更新前 diff + 备份；导入替换改成“旧包改名备份 → rename 新 → 删备份”；AI 同 id 重新生成同样先备份；可选本地 registry 索引（仍不做市场）。

### P2：战略选择，不急着做

12. **不要为了“兼容 Obsidian”引入代码执行**。若未来要做，照 VS Code 的独立宿主 + 能力代理 + 信任门 + ADR，而不是 Obsidian 的同权限模型。
13. **把资源投在“能力对齐”而不是“包兼容”**：模板、任务、表格、日记、看板、主题 token——这些才是 Obsidian 用户真正带走的工作流。

---

## 九、事实 / 估算台账

| 断言 | 状态 |
|---|---|
| 本仓零执行、四类贡献、四类 scope、`minAppVersion` 门、zip 上限与路径防护 | 事实（`extension_packages.rs` 及单测） |
| `source` 由包自报、`kind` 不改变加载、每包必须有 SKILL.md | 事实（`validate_manifest` / `read_package_dir` / `enabled_contributions`） |
| 工具条贡献只能恢复默认项 | 事实（验收层 `command_id_allowed`，投影层 `toolbar_item_by_id` 二次过滤） |
| `schemaVersion` 只在导入时校验，落盘 v3 包会被接受 | 事实（`validate_manifest` 仅由 `resolve_import_source` 调用；list 路径不校验） |
| 卸载与 AI 重新生成都是 `remove_dir_all`，无确认/备份 | 事实（`remove_extension_package_at`、`generate_extension_package_at`） |
| `extensions/` 无 watcher；配置与数据面有 500ms 轮询 | 事实（`spawn_config_watcher` / `spawn_surfaces_watcher`；无 extensions watcher） |
| AI 生成是确定性模板、AI 工具不能建包 | 事实（`render_skill`、`tool_schemas`） |
| SKILL 注入已有“仅背景、不覆盖系统指令”的文案边界 | 事实（`commands/ai_agent_cmd.rs:77`） |
| 插件生态 11,061 / 174.9M / 中位 658 / 前 50 占 54.5% | 事实（`obsidian-releases`，2026-11-29） |
| Harness/Pi/Omarchy 机制描述 | 依据仓内对标研究（2026-11-02），未重新联网核对 |
| VS Code 独立扩展宿主/激活事件/市场 | 通用架构参照，未在本仓一手核对 |
| 各项成本估算（P0 1–2 周、P1 1–2 月） | **估算**，按本仓现状与改动面推算 |
| ★ 评分 | **主观**，用于看权衡，不作验收判据 |

---

## 十、来源

- 本仓代码：`src-tauri/src/extension_packages.rs`、`extensions.rs`、`surfaces.rs`、`ai_agent.rs`、`commands/ai_agent_cmd.rs`、`config.rs`、`src/components/SettingsView.tsx`、`src/lib/dataSurfaces/`、`src-tauri/src/resources/commands.default.json`、`.github/workflows/ci.yml`。
- 本仓文档：[Obsidian 插件兼容性调研](./obsidian-plugin-compatibility.md)、[插件管理对标研究](./plugin-management-benchmark.md)、[插件化能力提取方案](../../design/pluginization-datafile-settings-rail/01-plugin-capability-extraction.md)、[产品铁律](../../product/principles.md)、[可塑性交付计划](../../delivery/plans/malleability-delivery-plan.md)、[扩展点规格](../../../openspec/specs/extensions/spec.md)。
- 外部：Obsidian 官方文档与 `obsidian-releases`；Cordis / Pi / Omarchy 依据仓内对标研究；VS Code 扩展宿主模型为通用参照。

---

## 十一、评审记录（2026-11-30）

- 评审方式：Oracle 对抗评审。Codex CLI 已安装但未登录（`codex login status` → Not logged in），本轮以 Oracle 替代；恢复 `codex login` 后可补一轮 Codex 独立意见。
- 结论：接受，需修订。以下意见已折入本稿：
  - 新增“卸载不可逆（D8 缺口）”，并把卸载备份与 AI 同 id 重新生成的备份提到 P0；
  - 修正 SKILL 注入前提：边界文案已存在，真正缺口是 kind/scope 门、长度上限与 prompt injection；
  - watcher 改为按包内 `manifest.json`/`SKILL.md` 建 per-file `(mtime, len)` 指纹，而非目录 mtime；
  - `schemaVersion` 标注“仅导入校验”，并写入“导入拒、落盘收”的不对称；
  - `source` 盖章补往返规则：声明值保留、信任标签用宿主计算的 `verifiedSource`；
  - 修正工具条“验收层放行 / 投影层过滤”两层机制，并补 `preset:` 放行；
  - 补配置 watcher、CI 实际门禁、`pick_extension_source`、`skills/` 与 e2e 文件数等事实；
  - 摘要与 P0 对齐；P1 数据文件去掉“唯一”，补 D2 张力；生成覆盖纳入备份。
- 残余：文档内意见已全部处理；实现层缺口按 §八 的 P0/P1 拆票。
