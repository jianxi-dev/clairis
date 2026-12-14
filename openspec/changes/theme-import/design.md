# 设计 — theme-import

> 归属：优先级 5（交接 §4）。上游依据：`docs/design/plugin-management-and-migration-plan.md` §二 O4 / §三 T4、交接 §4 优先级 5、`docs/design/approved/plugin-management/theme-activation-model.md`（优先级 0 设计）。
> 复用前置：优先级 2 迁移批 M2（`extract_zip` 零执行 / 路径安全 / 配额、`preview_migration_import_at` 只读 diff、MIG-4 确认才落盘）与优先级 4 theme-pack-batch（`kind=theme` 包、`activeThemeId`、T3 机检、设置页主题列表）。
> 本文件只设计、不实现；实现归本 change 的各任务票。

## 决策

- **D1 竞品格式 → 标月 token 的映射表（核心）**：三种竞品格式各自维护一张**语义映射表**，把竞品颜色角色映射到 13 个 `--app-*` token 的子集。映射表是**宿主常量**（不是用户可配置面），逐格式一张、集中一处（`src-tauri/src/competitor_theme.rs`），新增格式 = 新增一张表 + 一个解析器，不改既有表。
  - **Obsidian**（CSS 变量片段）：读 `--background-primary` / `--background-secondary` / `--background-modifier-border` / `--text-normal` / `--text-muted` / `--text-faint` / `--interactive-accent` / `--link-color` 等变量名 → 映射到 `--app-bg` / `--app-surface` / `--app-border` / `--app-text` / `--app-text-2` / `--app-text-3` / `--app-accent` 等。变量名与 token 的对应关系**按语义固定**，不按出现顺序。
  - **Typora**（CSS 主题）：从 `#write` / `:root` / `.theme` 等选择器的变量与颜色声明中取色，按同一张语义表归一（Typora 变量名如 `--bg-color` / `--text-color` / `--code-background` 等 → 同上 token 集）。
  - **VSCode**（JSON）：`colors`（workbench 颜色，如 `editor.background` / `editor.foreground` / `sideBar.background` / `focusBorder`）+ `tokenColors`（语法高亮，`settings.foreground` / `settings.background`）→ 映射到 token 集。`tokenColors` 的 scope 颜色**只取能落到语义 token 的项**（如注释 → `--app-text-3`），其余丢弃。
  - **丢弃即告警**：任何无法映射到已声明 token 的竞品项 SHALL 被丢弃并**聚合一条告警**（含来源格式与原始键名），不猜、不用包 id 顺序决定、不静默。映射结果为空（一个 token 都没映射上）SHALL 拒绝导入并给出可读错误，不落盘。
  - **值形状**：映射后的 token 值 SHALL 过既有 `is_valid_token_value`（颜色 / radius / shadow 按名分派）与 `normalize_token_key`；形状非法的项同样丢弃 + 告警。竞品里的 `var(--x)` / `url(...)` / 渐变 / 透明度写法若不能归一为单一颜色字面量，一律丢弃 + 告警（零执行铁律：不解析、不执行竞品 CSS）。

- **D2 解析产物 = 标准主题包**：三种解析器产出同一种中间产物——`kind=theme` 的 `contributes.theme`（`BTreeMap<String, String>`，键为 `--app-*` token 名）+ 包元数据（`id` / `name` / `version` / `description` / `source: "user"`）。
  - `id` 由「格式 + 主题名」规范化生成（`[a-z0-9-]+`），重名时按 MIG-4 同名包替换纪律处理（旧版进 `snapshots/extensions/<id>-<时间戳>/`）。
  - 产出物**就是**优先级 4 的主题包：落 `extensions/<id>/` 后与既有主题包无差别，天然进主题列表、可被 `activeThemeId` 激活、天然过 T3 机检。**不新增包种类、不改 manifest schema**。
  - `radius` / `shadow` 不在竞品映射表内（竞品格式不提供对标月圆角 / 阴影的语义角色），一律走内置基底默认，不丢弃告警（非「竞品有而丢弃」，是「标月独有」）。

- **D3 预览 diff → 确认 → 落盘（复用 M2 / MIG-4）**：导入前 SHALL 先跑**只读**预览（`preview_competitor_theme_import_at`），产出映射 diff：
  - `mapped`：竞品项 → 标月 token + 值（用户可核对「这个颜色会落到哪个 token」）；
  - `discarded`：无法映射 / 形状非法被丢弃的项（含原因）；
  - `conflict`：目标 `extensions/<id>/` 已存在（将按 MIG-4 替换 + 旧版备份）。
  - 设置页展示该 diff 并等用户确认；**取消时环境逐字节不变**（不产生备份、不落盘）。确认后才走落盘。
  - 落盘路径复用 `import_extension_package_at` 的暂存 + 原子 rename + 写前备份纪律（零执行、路径安全、失败不留半写）。

- **D4 零执行与资源边界（铁律）**：竞品主题导入 SHALL NOT 执行竞品包内任何代码 / 脚本 / 外链资源。解析只读**文本**（CSS / JSON），产物只写标月 token 字面量。
  - zip 源（若支持）走既有 `extract_zip`：拒绝对路径 / `..` 穿越 / 符号链接条目，强制条目数 / 单文件 / 总字节上限（`MAX_ZIP_ENTRIES` / `MAX_ZIP_FILE_BYTES` / `MAX_ZIP_TOTAL_BYTES`），超限整体失败 + 聚合告警，不产生部分文件。
  - 文件夹源走 `copy_dir`（拒绝符号链接）。
  - 不支持的格式 / 缺关键文件 / 解析失败 SHALL 拒绝并给出可读错误，不落盘。

- **D5 IPC 边界（O5）**：前端 invoke 只传「导入竞品主题」**种类**（`obsidian` / `typora` / `vscode`），路径由 Rust 侧文件对话框产生（新增 `pick_competitor_theme_source`，沿用 `pick_extension_source` 的对话框 + 过滤器模式）。渲染进程不能传路径，不能指定任意文件。预览与导入分成两个命令（`preview_competitor_theme_import` / `import_competitor_theme`），与 `preview_migration_import` / `import_migration_package` 同构。

- **D6 导入后激活 + T3 继承**：导入成功后主题包出现在设置页主题列表（`kind=theme`），用户可一键激活（既有 `set_active_theme`）。激活后 token 走既有三层合并（内置基底 → 激活包 → `theme.toml`）与 T3 对比度机检——**本 change 不重复实现机检**，只保证导入产物是合法主题包。导入时**不自动激活**（与 MIG-4「确认才落盘」一致，激活是另一个用户动作）。

- **D7 设置页入口**：设置页「外观」分区主题包区新增「导入竞品主题」动作（Obsidian / Typora / VSCode 三选一），与既有「从文件夹导入主题」「从 .zip 导入主题」并列。确认卡复用设置页既有确认 / 提示模式，不新增常驻 UI、不做市场。

- **D8 明确不做**：通用 CSS 渲染（把竞品 CSS 当样式表跑）、外链资源（图片 / 字体 / 远程 URL）、脚本与可执行内容、主题市场 / 云端同步。竞品主题只映射**颜色 token**，不迁移版式、字体、图标。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1,D3,D4,D5 | — | 竞品格式映射 / diff 确认 / 零执行边界写入 `openspec/specs/extensions/spec.md`；对比度阈值只引 `docs/design/system/spec.md` §7.8 |
| 存储 | `extensions/<id>/`（`kind=theme` 包） | `contributes.theme` | 产出即标准主题包，落盘走 `import_extension_package_at` 暂存 + 原子 rename + 写前备份；同 id 按 MIG-4 替换 + 旧版进 `snapshots/extensions/` |
| 校验 | `src-tauri/src/competitor_theme.rs` | `normalize_token_key` + `is_valid_token_value` | 映射键必须命中 13 个已声明 token；值必须过既有形状校验（颜色 / radius / shadow 按名分派）；非法项丢弃 + 聚合告警 |
| 桥接 | `src-tauri/src/extension_packages.rs` | `preview_competitor_theme_import_at` / `import_competitor_theme_at` | 预览只读不落盘；导入确认后才写；取消环境逐字节不变；失败不留半写 |
| 消费 | `src/components/SettingsView.tsx` | 外观分区「导入竞品主题」+ 确认卡 | 导入后主题出现在主题列表且可一键激活；丢弃项与冲突在确认卡可读列出 |
| 回滚 | `snapshots/extensions/<id>-<时间戳>/` | `import_extension_package_at` 写前备份 | 同名包替换前旧版进备份；导入失败旧包保持原状；激活走既有 `activeThemeId` 回落内置基底 + 告警 |

> 六栏说明：本 change 触及主题包落点（`extensions/<id>/`）、token 映射与激活，命中数据面信号（`src-tauri/src/extensions.rs`、`src/components/SettingsView.tsx` 在 `DATA_SURFACE_PATHS` 内；`主题色` / `白名单` / `可配置` 关键词命中）。新增 `competitor_theme.rs` 承载映射表与解析器；消费落设置页外观分区与既有主题列表 / `set_active_theme`；回滚复用 MIG-4 写前备份。

## 非目标

- 通用 CSS 渲染（把竞品 CSS 当样式表跑）——不做。
- 外链资源（图片 / 字体 / 远程 URL）——不做。
- 脚本与可执行内容——不做（零执行铁律）。
- 主题市场 / 云端同步——不做。
- 竞品版式 / 字体 / 图标迁移——不做（只映射颜色 token）。
- 自动激活导入的主题——不做（激活是独立用户动作）。
- 改 manifest schema / 配置字段——不做（产出即既有 `kind=theme` 包）。

## 风险与回退

- **D1 映射表不全** → 竞品项被丢弃 + 聚合告警（用户可见「哪些没映射」），不猜、不静默；映射结果为空则拒绝导入并给出可读错误。
- **D1 值形状非法** → 该 token 丢弃 + 告警，其余合法 token 正常落盘。
- **D3 用户取消** → 环境逐字节不变，不产生备份、不落盘。
- **D3 同名包冲突** → 旧版进 `snapshots/extensions/<id>-<时间戳>/`，备份失败则中止且旧包保持原状。
- **D4 zip 超限 / 非法路径 / 符号链接** → 整体失败 + 聚合告警，不产生部分文件。
- **D6 激活后对比不达标** → 由既有 T3 机检把该 token 回退默认 + 告警，整套主题仍可用（本 change 不重复实现）。
- **D6 激活包缺失 / 未知 id** → 由既有 `active_theme_tokens_at` 回落内置基底 + 告警，不阻塞启动。
