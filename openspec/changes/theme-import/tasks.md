# 任务 — theme-import

> 1 任务 = 1 票；票标题前缀 `[change=theme-import/任务号]`。
> 4 个顶层任务对应优先级 5 的四块：三种格式解析器 / 预览 diff + 确认落盘 / 导入后激活 + 机检继承 / IPC 边界 + 设置页入口。
> 触及主题包落点、token 映射与激活，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。

## 1. 三种竞品格式解析器 → 标月主题包
- [ ] 1 三种竞品格式解析器 → 标月主题包

  - 1.1 语义映射表 + Obsidian 解析器：新增 `src-tauri/src/competitor_theme.rs`，集中三张语义映射表（Obsidian / Typora / VSCode），把竞品颜色角色映射到 13 个 `--app-*` token 的子集；Obsidian 解析器读 CSS 变量片段（`--background-primary` / `--text-normal` / `--interactive-accent` 等）。
  - 模块：`src-tauri/src/competitor_theme.rs`
  - AC：Obsidian CSS 变量片段解析后产出 `kind=theme` 的 `contributes.theme`（映射到的 token + 值）；无法映射的项被丢弃并聚合告警（含来源格式与原始键名）；映射结果为空则拒绝并给出可读错误；`var(--x)` / `url(...)` / 渐变等不能归一为单一颜色字面量的值一律丢弃 + 告警。
  - **数据面**: 校验

  - 1.2 Typora 解析器：从 Typora CSS 主题的 `#write` / `:root` / `.theme` 选择器变量与颜色声明取色，按同一语义表归一（`--bg-color` / `--text-color` / `--code-background` 等）。
  - 模块：`src-tauri/src/competitor_theme.rs`
  - AC：Typora 主题解析后产出 `kind=theme` 的 `contributes.theme`；无法映射项丢弃 + 告警；值形状非法项丢弃 + 告警；映射结果为空拒绝。
  - **数据面**: 校验

  - 1.3 VSCode 解析器：读 JSON `colors`（`editor.background` / `editor.foreground` / `sideBar.background` / `focusBorder` 等）与 `tokenColors`（`settings.foreground` / `settings.background`），`tokenColors` 只取能落到语义 token 的项（如注释 → `--app-text-3`）。
  - 模块：`src-tauri/src/competitor_theme.rs`
  - AC：VSCode 主题 JSON 解析后产出 `kind=theme` 的 `contributes.theme`；`tokenColors` 中无法映射的 scope 项丢弃 + 告警；映射结果为空拒绝；产出物字段与 Obsidian / Typora 一致（`id` / `name` / `version` / `description` / `source: "user"` / `contributes.theme`）。
  - **数据面**: 校验

## 2. 预览 diff + 确认落盘
- [ ] 2 预览 diff + 确认落盘

  - 2.1 只读预览：新增 `preview_competitor_theme_import_at`，产出映射 diff（`mapped`：竞品项 → 标月 token + 值；`discarded`：无法映射 / 形状非法被丢弃项 + 原因；`conflict`：目标 `extensions/<id>/` 已存在，将按 MIG-4 替换 + 旧版备份）。**只读不落盘**。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：预览返回 `mapped` / `discarded` / `conflict` 三分类；预览后环境逐字节不变（不产生备份、不落盘）；`discarded` 每项含可读原因。
  - **数据面**: 桥接

  - 2.2 确认后落盘：新增 `import_competitor_theme_at`，复用 `import_extension_package_at` 的暂存 + 原子 rename + 写前备份纪律，把解析产物落 `extensions/<id>/`；同 id 按 MIG-4 替换 + 旧版进 `snapshots/extensions/<id>-<时间戳>/`；备份失败中止且旧包保持原状。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：确认后包落 `extensions/<id>/` 且 `kind=theme`；同名包旧版进备份后替换；备份失败时旧包保持原状且导入中止；失败不留半写状态。
  - **数据面**: 存储

  - 2.3 零执行与资源边界：zip 源走既有 `extract_zip`（拒绝对路径 / `..` / 符号链接，强制条目数 / 单文件 / 总字节上限，超限整体失败 + 聚合告警）；文件夹源走 `copy_dir`（拒绝符号链接）；解析只读文本，不执行竞品 CSS / 脚本 / 外链资源。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：含 `..` 穿越 / 绝对路径 / 符号链接条目的 zip 被整体拒绝并聚合告警；超限 zip 整体失败且不产生部分文件；导入产物只含标月 token 字面量，不含竞品 CSS / 脚本 / 外链。
  - **数据面**: 校验

## 3. 导入后激活 + 机检继承
- [ ] 3 导入后激活 + 机检继承

  - 3.1 导入产物即标准主题包：落盘后包出现在设置页主题列表（`kind=theme`），可被既有 `set_active_theme` 一键激活；本 change 不自动激活（激活是独立用户动作）。
  - 模块：`src-tauri/src/extension_packages.rs`、`src/components/SettingsView.tsx`
  - AC：导入后主题列表出现该包；点按激活后 `activeThemeId` 切到该包、对应 token 生效、前端 1 秒内重载；导入本身不改 `activeThemeId`。
  - **数据面**: 消费

  - 3.2 T3 机检继承：激活后 token 走既有三层合并（内置基底 → 激活包 → `theme.toml`）与 T3 对比度 / 合法性机检；不达标 token 回退默认 + 聚合告警。本 change 不重复实现机检。
  - 模块：`src-tauri/src/extensions.rs`
  - AC：导入主题激活后若某语义色对对比不达标，该 token 回退默认并出现聚合告警，整套主题仍可用；激活包缺失 / 未知 id 时回落内置基底 + 告警，不阻塞启动。
  - **数据面**: 消费

## 4. IPC 边界 + 设置页入口
- [ ] 4 IPC 边界 + 设置页入口

  - 4.1 IPC 命令与 O5 边界：新增 `pick_competitor_theme_source`（前端只传种类 `obsidian` / `typora` / `vscode`，路径由 Rust 侧对话框产生）、`preview_competitor_theme_import`、`import_competitor_theme`；渲染进程不能传路径；命令注册进 `lib.rs`。
  - 模块：`src-tauri/src/extension_packages.rs`、`src-tauri/src/lib.rs`
  - AC：前端 invoke 只传导入种类；路径由 Rust 侧产生；未知种类被拒并给出可读错误；预览与导入分两命令，与 `preview_migration_import` / `import_migration_package` 同构。
  - **数据面**: 桥接

  - 4.2 设置页导入入口 + 确认卡：外观分区主题包区新增「导入竞品主题」动作（Obsidian / Typora / VSCode 三选一），与既有「从文件夹 / 从 .zip 导入主题」并列；导入前展示映射 diff 确认卡（映射到的 token + 未映射丢弃项 + 同名冲突），取消不落盘。
  - 模块：`src/components/SettingsView.tsx`
  - AC：三选一入口可选；确认卡列出 `mapped` / `discarded` / `conflict`；取消后环境逐字节不变；确认后包出现在主题列表；丢弃项与冲突在确认卡可读列出。
  - **数据面**: 消费
