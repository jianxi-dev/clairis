---
title: "插件管理与迁移 — 主题激活模型设计（activeThemeId 选择层）"
type: design
status: accepted
last_updated: 2026-12-13
source_of_truth: supporting
---

# 插件管理与迁移 — 主题激活模型设计（activeThemeId 选择层）

> 归属 change：`plugin-baseline`（优先级 0 基线修正，任务 1.3 / D2）。
> 定位：**只设计、不实现**。实现归优先级 4（依赖 P1-8 冲突合并规则），本文件是那条实现票的输入。
> 上游依据：`openspec/changes/plugin-baseline/design.md` D2、`docs/design/plugin-management-and-migration-plan-handover.md` §2.3、§3「灯畔四层模型 / 主题裁定」、§4 优先级 4；主方案 T1/T2/T3/T5/T6 与 P1-8。

## 一、目标

现状是「一个主题位」：所有启用扩展包的颜色贡献被**合并**成一套 token 生效，没有「当前主题」的概念，因此无法做「一包一套、一键切换」。

本设计把模型升级为**「一包一套 + 当前主题选择层」**：

- 每个主题包（含收编后的内置主题）是**一整套** token 声明，不再把多个包的 token 混进同一个生效集合。
- 新增**当前主题选择层** `activeThemeId`，只有一个主题包处于激活态，其 token 集合构成当前基底。
- 切换主题 = 换 `activeThemeId`，而不是「合并/取消合并某几个包」。

本文件只定义模型与规则，不定义实现细节（字段落点仅给建议，见 §三）。

## 二、现状（实测，行号可能漂移，开工前复核）

| 事实 | 位置 | 说明 |
|---|---|---|
| 包主题贡献入口 | `src-tauri/src/extension_packages.rs:407` | `contributes.theme` 逐项过 `normalize_token_key` + `is_valid_color`，合法项进 `accepted.theme` |
| 启用包聚合 | `src-tauri/src/extension_packages.rs:499`（`enabled_contributions`） | 遍历包，跳过 `source == "builtin"` 与 `!enabled`；menu 按 id 去重，theme 不做去重 |
| **先到先得合并** | `src-tauri/src/extensions.rs:387` | `for (key, value) in contributions.theme { theme.tokens.entry(key).or_insert(value); }` —— 多包同 key 时**先扫到的赢**，后到者静默丢弃 |
| `theme.toml` 覆盖 | `src-tauri/src/extensions.rs:315`（`scan_theme`） | 读 `<config>/theme.toml` 的 `[tokens]`，同样过 `normalize_token_key` + `is_valid_color`；在合并循环**之前**执行，故被 `or_insert` 保下 |
| token 白名单 | `src-tauri/src/extensions.rs:70`（`DECLARED_TOKENS`） | 13 个 `--app-*` 名（accent / accent-soft / bg / surface / sunken / text / text-strong / text-2 / text-3 / border / border-strong / radius / shadow） |
| 值校验 | `src-tauri/src/extensions.rs:105`（`is_valid_color`） | 仅 `#rgb` / `#rrggbb` / `rgb()` / `rgba()` / `hsl()` / `hsla()` / 纯字母具名色；显式拒绝 `url(` / `expression(` / `var(` |
| 前端二次校验 | `src/lib/extensions/theme-tokens.ts`（`compileTokenStyle` / `applyThemeTokens`） | 不信任 IPC：重复一遍键名与值白名单；应用方式是 `document.head` 里**单个** `<style id="user-theme-tokens">`，只写 `:root` |
| 应用时机 | `src/App.tsx:408`、`src/App.tsx:416` | 启动与 `extensions-changed` 事件各重载一次，重算 token 表 |
| 内置包 | `src-tauri/src/extension_packages.rs:631`（`builtin_packages`） | 现有 builtin 只有 `builtin-reading` / `builtin-outline` 两个 `kind=skill` 包，**没有内置主题包** |
| 现有「主题」字段 | `src-tauri/src/config.rs:29`（`theme`）、`src-tauri/src/config.rs:721`（校验枚举） | `light` / `dark` / `warm` / `system`，是**明暗模式**选择，与「主题包」是两回事，本设计不动它 |

**结论**：现状没有激活层，多包主题必然「先到先得静默」，这正是主方案 T5 与交接 §2.3 认定的阻断项。

## 三、激活模型

### 3.1 新增字段 `activeThemeId`

- 语义：当前激活的主题包 id；`null` / 空串表示「未选择任何主题包」，回落到内置基底主题。
- **建议落点**：`user/settings.json` 顶层字段 `activeThemeId`（与既有 `theme`、`mediaTheme` 并列），由 `AppConfig` 新增 `Option<String>` 字段承载。
  - 不放进 `extensions/<id>/`：那是包自描述目录，激活态是**用户选择**而非包属性。
  - 不放进 `theme.toml`：`theme.toml` 是覆盖层，激活层放进去会与「基底 + 覆盖」语义打架。
  - 与 `theme`（明暗模式）解耦：`theme` 继续管 `:root` / `.dark` / `.warm` 的明暗与色温，`activeThemeId` 管 `--app-*` token 基底。
- 校验：`validate_config` 增枚举/存在性校验（见 §五）；未知 id 一律**回落内置基底 + 告警**，不报错、不阻塞启动。

### 3.2 合并顺序 / 优先级

自下而上三层，**后者覆盖前者**（同 key 后者胜）：

1. **内置基底主题**（收编为 builtin 主题包，见 §四）—— 永远存在，是兜底。
2. **当前激活的主题包**（`activeThemeId` 指向的包）—— 一整套 token，整层覆盖基底。
3. **`theme.toml`** —— 最高优先覆盖层，**维持现状语义**：白名单 token + AI 可直写 + 扫描即生效。

即：`最终 token = theme.toml ⊕ 激活主题包 ⊕ 内置基底`。

**`theme.toml` 不双写**：它只覆盖 token 值，不承载主题包文件、不复制激活包内容（主方案 T6 裁定）。因此 `theme.toml` 与主题包之间不存在「同一份颜色写两处」的同步负担。

**未激活的主题包不参与生效集合**（这是与现状的根本差异）：现状是所有启用包的 token 都进合并池；新模型下只有 `activeThemeId` 指向的那一个包进基底层。

### 3.3 选择层与「启用」的关系

- `extensions` 的 `enabled` 继续表示「包是否安装并启用」（影响 snippets / templates / menus 等其它贡献）。
- `activeThemeId` 表示「哪个主题包当前提供基底 token」。
- 二者正交：一个主题包可以「启用但不激活」（装了、没在用）；激活的包必须已启用，否则回落内置基底 + 告警。

## 四、共存与切换

### 4.1 四类主题来源并存

| 来源 | 现状 | 设计后 |
|---|---|---|
| 内置 | 无内置主题包，只有 builtin skill 包 | 现有默认 token 收编为 **builtin 主题包**（学 Orca「内置主题即插件」），作为基底与兜底 |
| 用户包 | `extensions/<id>/` 用户目录，`source=user` | 不变，作为可选激活对象 |
| AI 生成 | `source=ai` 包 | 不变，作为可选激活对象 |
| 竞品导入 | 无（T4，优先级 5） | 导入后落 `extensions/<id>/`，作为可选激活对象 |

包 id 唯一性由既有 `is_valid_id`（`[a-z0-9-]+`）与 `is_builtin` 占用检查把关，主题包沿用同一套 id 规则。

### 4.2 切换 = 换 `activeThemeId`

- 设置页「外观」分区给主题列表（内置 / 已安装 / 导入）+ 一键切换（主方案 T5）。
- 切换动作 = 写 `activeThemeId` → 触发配置变更事件 → 前端重算 token 表并重建那一个 `<style id="user-theme-tokens">`。
- 不做市场、不新增常驻 UI、无边栏零弹窗（主方案 T5 信条）。

### 4.3 同 id 冲突遵循 P1-8，不沿用「先到先得静默」

- **包与包之间**：主题包 id 唯一（目录名/manifest id），不存在两个同名包同时激活；`activeThemeId` 是单值选择，天然规避「多包同 key 抢生效」。
- **token 与 token 之间**：同一包内同 key 重复声明、或包与 `theme.toml` 同 key，按 §3.2 的层级覆盖，**后者胜**，不做静默丢弃。
- **冲突可观测**：被覆盖/被丢弃的项要**聚合告警**（沿用 `warnings` 通道），不再静默。P1-8 的完整冲突合并规则在优先级 4 落地，本设计只声明「主题链路必须接 P1-8，禁止回到 `or_insert` 式静默」。
- **回退**：激活包 token 全非法或包缺失时，回落内置基底 + 告警，不留半写状态。

## 五、对比度 / 合法性机检

沿用主方案 T3 与既有 `scripts/check-tokens.mjs` 的 C 项机检，不新增判据：

1. **单色值**：token 值必须是单一颜色字面量（`#rgb` / `#rrggbb` / `rgb()` / `rgba()` / `hsl()` / `hsla()` / 具名色），复用 `is_valid_color`（`src-tauri/src/extensions.rs:105`）与前端 `theme-tokens.ts` 的值白名单。
2. **禁函数式值**：继续拒绝 `url(` / `expression(` / `var(` 等可注入 CSS 的值（现状已拒绝）。
3. **前景 / 背景对比不达标回退默认**：语义色对的 WCAG 对比度下限**引 `docs/design/system/spec.md` §7.8**（正文 4.5 / 大字 3 / 增强 7 三档），**不在此复制数值**。
   - 机检时机：导入 / AI 生成 / 激活切换时，对激活包 + `theme.toml` 的最终 token 集合跑同一套 C 项断言。
   - 不达标处置：该 token **回退默认值**并**聚合一条告警**（不做整包拒绝，避免一两个 token 让整套主题不可用）。
4. **`radius` / `shadow` 校验矛盾**：随第一批 P0-4 修复，本设计只消费不重复修（主方案 T3 备注）。

## 六、数据面（预登记，本 change 只设计不实现）

按 `docs/agents/data-surface.md` §三 六栏契约预登记本设计引入的可配置面；**本 change 不落地任何一行**，实现票（优先级 4）须逐行接线并跑 `./scripts/cw-data-surface.sh`。

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | `openspec/changes/plugin-baseline/design.md` D2（实现时同步主规格） | — | 激活模型与 D2 逐条一致；对比度阈值只引 `docs/design/system/spec.md` §7.8 |
| 存储 | `src-tauri/src/config.rs`（`user/settings.json` 顶层） | `activeThemeId` | 未知 id 回落内置基底并告警，不阻塞启动 |
| 校验 | `src-tauri/src/config.rs` `validate_config` | `check_enum` / 存在性校验 | 未知 id、非字符串值拒绝并回落 |
| 桥接 | `src-tauri/src/commands/config_cmd.rs` `list_extensions` | `activeThemeId` 参与 token 合并 | 切换后返回的 token 表与激活包一致 |
| 消费 | `src/lib/extensions/theme-tokens.ts` `applyThemeTokens` | 单个 `<style id="user-theme-tokens">` | 切换即重建，无残留旧 token |
| 回滚 | `snapshots/`（写前快照） | `restore_config_snapshot` | 切换前快照可一步恢复；激活包缺失回落基底 |

> 补丁白名单提醒：`activeThemeId` 若加为 `skip_serializing_if = "Option::is_none"` 的顶层字段，必须同步登记进 `nested_defaults()`（`src-tauri/src/config.rs:1121`），否则 `patch_config` 会把它误判为未知键（#1611 同类问题）。

## 七、非目标

- 不实现主题包生态 / 导入器（T1–T4 的实现归优先级 4 / 5）。
- 不实现设置页主题管理入口（T5 的实现归优先级 4）。
- 不实现 P1-8 冲突合并规则本身（优先级 4 同窗前置）。
- 不动 `theme`（明暗模式）字段语义。
- 不动 `theme.toml` 的「最高优先覆盖层」语义。
- 本票只交付本设计文档。

## 八、验收对齐（供实现票引用）

- 设计文档含「目标 / 激活模型 / 共存 / 机检 / 数据面 / 非目标」七节 —— 本文件已具备。
- 与交接 §3 主题裁定一致：`theme.toml` 保持最高优先覆盖层（§3.2）、内置收编为 builtin 包（§4.1）、同 id 冲突遵循 P1-8（§4.3）。
- 纯文档交付，`no-ui-impact`，不改代码。
