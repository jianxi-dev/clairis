# 任务 — theme-pack-batch

> 1 任务 = 1 票；票标题前缀 `[change=theme-pack-batch/任务号]`。
> 6 个顶层任务对应优先级 4 的六块：主题包模型 / activeThemeId+派生 / 对比度机检 / P1-8 冲突合并 / 设置页外观入口 / theme.toml 关系对账。
> 触及配置字段、主题 token、设置页，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。

## 1. 主题包模型 + builtin 收编
- [ ] 1 主题包模型 + builtin 收编

  - 1.1 `kind=theme` 入闭集与 builtin 主题包：`extension_packages.rs` 的 `kind` 校验闭集由 `{config, registry, skill}` 扩为 `{config, registry, skill, theme}`（JSON Schema + `derive_execution` 同步）；`builtin_packages()` 追加 `builtin-theme`（`kind=theme`，`contributes.theme` = 现有默认 token 集），作为基底与兜底。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：`kind=theme` 包可导入并列出；`builtin-theme` 出现在包列表且 `verified_source=builtin`；`kind` 闭集校验拒绝未知 kind 并聚合告警；既有 `{config, registry, skill}` 包行为不变。
  - **数据面**: 存储

  - 1.2 主题包 token 校验沿用：`contributes.theme` 逐项过 `normalize_token_key` + `is_valid_token_value`（颜色 / radius / shadow 按名分派），合法项进 `accepted.theme`；`theme:write` scope 门保持。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：非法 token 值被拒并聚合告警，包本身仍列出；缺 `theme:write` scope 的主题贡献被拒并告警；`radius` / `shadow` 合法值不再被颜色校验误拒。
  - **数据面**: 校验

## 2. activeThemeId 选择层 + 省略即派生
- [ ] 2 activeThemeId 选择层 + 省略即派生

  - 2.1 `activeThemeId` 字段与三层合并：`config.rs` 新增 `activeThemeId: Option<String>`（`skip_serializing_if = "Option::is_none"`）+ `nested_defaults()` 登记；合并顺序 = 内置基底 → 激活主题包（整套）→ `theme.toml`；未激活包不进生效集合。
  - 模块：`src-tauri/src/config.rs`、`src-tauri/src/extensions.rs`
  - AC：`patch_config {"activeThemeId": "<id>"}` 写入成功且不报未知键；切换后 `list_extensions` 返回的 token 表 = `theme.toml ⊕ 激活包 ⊕ 内置基底`；未激活包 token 不出现；重启后 `activeThemeId` 保持。
  - **数据面**: 存储

  - 2.2 省略即派生：主题包只声明关键 token（`--app-bg` / `--app-text` / `--app-accent` 等），其余按 `docs/design/system/spec.md` 语义关系派生；派生缺失关键 token 时回落内置基底对应值 + 告警。
  - 模块：`src-tauri/src/extensions.rs`、`src/lib/extensions/theme-tokens.ts`
  - AC：只声明背景 / 前景 / 强调的主题包激活后，其余 token 由派生补齐且视觉一致；缺关键 token 时回落内置基底并出现聚合告警；派生结果仍被 `theme.toml` 覆盖。
  - **数据面**: 消费

  - 2.3 未知 / 未启用 id 回落：`activeThemeId` 指向未知或未启用包时，回落内置基底 + 告警，不阻塞启动。
  - 模块：`src-tauri/src/extensions.rs`、`src-tauri/src/config.rs`
  - AC：写入未知 id 后启动不崩溃，token 表 = 内置基底，出现一条可读告警；`validate_config` 对未知 id 返回校验错误且不落盘。
  - **数据面**: 校验

## 3. 对比度与合法性机检
- [ ] 3 对比度与合法性机检

  - 3.1 机检时机与判据：导入 / AI 生成 / 激活切换时，对「激活包 + `theme.toml`」最终 token 集合跑机检：单色值（复用 `is_valid_color`）、禁函数式值（`url(` / `expression(` / `var(`）、前景背景对比（阈值引 `docs/design/system/spec.md` §7.8，不复制数值）。
  - 模块：`src-tauri/src/extensions.rs`、`src/lib/extensions/theme-tokens.ts`
  - AC：非法值 token 被拒并聚合告警；对比不达标 token 回退默认 + 聚合告警；机检不整包拒绝；`radius` / `shadow` 消费既有 `is_valid_token_value` 分派。
  - **数据面**: 校验

## 4. P1-8 冲突合并规则（前移）
- [ ] 4 P1-8 冲突合并规则（前移）

  - 4.1 `priority` 字段与裁决：manifest 可选 `priority`（整数，缺省 0）；同 key 冲突时 `priority` 高者胜，包 id 顺序不再隐式决定胜负；未声明 `priority` 时若显式 `conflicts` 命中则按其裁决，否则回落内置基底 + 告警。
  - 模块：`src-tauri/src/extension_packages.rs`、`src-tauri/src/extensions.rs`
  - AC：两个主题包声明同 key 不同 `priority` 时高者生效；同 `priority` 且无显式冲突声明时回落内置基底并聚合告警；包列表顺序变化不影响胜负结果。
  - **数据面**: 存储

  - 4.2 聚合告警：被覆盖 / 被丢弃的项走既有 `warnings` 通道聚合，不再静默；片段同 id 重复沿用 id 去重并告警。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：冲突项在 `list_extensions` / 设置页告警中可读列出；无冲突时不产生告警；片段同 id 重复不静默丢弃。
  - **数据面**: 桥接

## 5. 设置页外观入口
- [ ] 5 设置页外观入口

  - 5.1 主题列表与一键切换：设置页「外观」分区新增主题列表（内置 / 已安装 / 导入）+ 一键切换（写 `activeThemeId` → 触发 `config-changed` / `extensions-changed`）；不做市场 / 常驻 UI。
  - 模块：`src/components/SettingsView.tsx`
  - AC：列表列出全部主题包（含 `builtin-theme`）；选中后对应 token 生效、前端 1 秒内重载；切回内置基底后默认 token 恢复；同 id 冲突按 P1-8 告警。
  - **数据面**: 消费

  - 5.2 从文件导入：设置页「从文件导入」入口，前端只传导入种类，路径由 Rust 侧对话框产生（O5 边界）；导入后主题包落 `extensions/<id>/` 并可激活。
  - 模块：`src/components/SettingsView.tsx`、`src-tauri/src/extension_packages.rs`
  - AC：导入后包出现在主题列表；导入种类由前端传入、路径由 Rust 产生；非法包被拒并聚合告警；不做竞品格式解析（T4 不在本 change）。
  - **数据面**: 桥接

## 6. theme.toml 关系对账
- [ ] 6 theme.toml 关系对账

  - 6.1 「基底 + 覆盖」对账：确认 `theme.toml` 保持最高优先覆盖层（白名单 + AI 直写 + 扫描生效），与主题包不迁移不废弃不双写；`theme`（明暗模式）字段语义不动。
  - 模块：`src-tauri/src/extensions.rs`、`src-tauri/src/config.rs`
  - AC：激活主题包后 `theme.toml` 的同名 token 仍覆盖包值；`theme.toml` 不承载主题包文件；`theme` 字段行为与现状逐条一致；规格 delta 写明该关系。
  - **数据面**: 规格
