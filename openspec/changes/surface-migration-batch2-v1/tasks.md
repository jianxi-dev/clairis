# 任务 — surface-migration-batch2-v1

> 切片原则：每票贯穿「面 → 校验 → 接线 → 守护」，做完有可点可核验的交付物；票标题前缀 `[change=surface-migration-batch2-v1/<任务号>]`；1 任务 = 1 票。
> 依赖：2.1–2.4 依赖 1.1（要用面与解析器）；3.1 依赖 2.1–2.4（contract 后才锁基线）；3.2、3.3 无依赖，可与其他并行。
> 票数 8 ≥ 6，G1 期间每完成 ≤4 票做一次集成 checkpoint（QG-6）。

## 1. 键位面（expand）

- [x] 1.1 键位面登记 + 默认集迁面 + 显示同源
  - 新增 `src-tauri/src/resources/keybindings.default.json`：62 条默认键位（id/keys/command/context/kind/family/label/core/decision/implemented/remappable），默认值与 `SHORTCUTS` 逐条一致
  - `src-tauri/src/surfaces.rs`：`SurfaceShape::Keybinding` + 登记 + `validate_keybinding_item`（command ∈ 命令目录、同 `(scope,context)` 重复 chord、三修饰键）；`embedded_json` 分支
  - `src-tauri/src/resources/commands.default.json`：补全 62 条键位引用的 App/网格/媒体/局部命令 id（本票只登记，执行体随 2.x 接线）
  - `src/lib/dataSurfaces/loader.ts`：`KeybindingSpec` + 归一化；`SUPPORTED_SURFACES` 与 Rust 表对账
  - `src/lib/keybindings/resolver.ts`：键位串解析（修饰键/字母/数字/命名键/区间/备选）→ chord 集合；`resolveShortcut` / `matchesChord`
  - `src/lib/shortcuts.ts`：`SHORTCUTS` 改由面派生（expand 期保留代码默认作回落）；总览/设置/tooltip 消费方式不变
  - 接线归属：本票完成面→前端加载器→显示消费的整条接线；派发接线由 2.x 各自负责
  - 守护：`cargo test` 面登记/校验/命令 id 齐全；`vitest` 解析器；e2e 改 label 后总览文案变化；默认 62 条显示不变
  - **数据面**: 规格,存储,校验,桥接,消费

## 2. 派发迁移（migrate）

- [ ] 2.1 App 层派发改读面 + 冲突拒绝 + 原子回滚
  - `App.tsx`：把全局/类型过滤/模式/文件/工作区/AI 家族的 if 分支收敛为「守卫 → 按 id 派发的处理器表」，键位从面取
  - 解析器：构建完整绑定表 → 全量校验 → 原子替换 → 回读比对；失败保留旧表并提示
  - `surfaces-changed("keybindings")` 触发热重载；冲突项过滤并告警
  - 接线归属：App 层派发在本票接通；网格/媒体/局部由 2.2–2.4 分别接通
  - 守护：e2e 改文件重映射 `global-doc-property-toggle` → `⌘⇧U` 生效、`⌘⇧Y` 失效、重启保持；冲突被拒；注入坏键位整体回滚
  - **数据面**: 消费

- [ ] 2.2 网格键盘读面
  - `GridView.tsx`：`j/k/h/l`、`Home/End`、`PageUp/PageDown`、`Enter`、`⌘1–9`/`⌘⇧1–9`/`⌘⌥1–9` 从面取键；几何算法不动
  - 接线归属：网格 keydown switch 在本票接通
  - 守护：e2e 改 `nav-vertical` 后网格新键移动选中；卡片直开三组修饰键仍按面生效
  - **数据面**: 消费

- [ ] 2.3 媒体热键读面
  - `VideoPlayer.tsx`：Artplayer `hotkey:false`；按面解析出的 `event.code` 逐条 `hotkey.add`（12 条媒体键）
  - 接线归属：播放器热键注册在本票接通
  - 守护：e2e 改 `media-mute` 后新键静音、旧键不静音；其余媒体键逐条仍生效
  - **数据面**: 消费

- [ ] 2.4 局部上下文键位读面
  - `SuggestMenu.tsx` / `SearchReplacePanel.tsx` / `DocPropertyBar.tsx`：局部 `⌘1–9` 从面按 local id 取键；`activateLocalContext` 语义不变
  - 接线归属：三处局部菜单在本票接通
  - 守护：e2e 改 `local-doc-menu-pick` 后属性面板文档菜单新键直选；未激活上下文时新键不抢全局
  - **数据面**: 消费

## 3. 门禁与补口

- [ ] 3.1 反棘轮门禁 + 基线 + verify 接线
  - 新增 `scripts/check-surface-constants.mjs`：显式文件名单 + 「数组/对象字面量含 id+label 或 id+icon」规则；命中列位置并退 1
  - 新增 `scripts/surface-constants-baseline.json`：按真实存量登记（`block-convert.ts`、`block-menu.ts`、`aiViewSpec.ts`；`shortcuts.ts` 在 contract 后应清零）
  - `scripts/verify.sh`：新增 3f 段；`scripts/check-surface-constants.test.sh` 注入违规 fixture
  - 接线归属：门禁脚本 + verify 段在本票接通
  - 守护：注入一段硬编码菜单数组 → 退 1；删除基线项 → 通过；新增未登记项 → 失败
  - **数据面**: 无

- [ ] 3.2 导出菜单热更新与未知命令拒绝（复用 menus）
  - 不新建面；确认 `TabBar.tsx` 的 `getMenuItems("export-submenu")` 随 `surfaces-changed("menus")` 重渲染
  - 补 e2e：改用户覆盖调整导出顺序/文案 → 菜单立即变化；写未知 action → 项被过滤并告警
  - 接线归属：导出子菜单消费端（`TabBar.tsx` + `runExportAction`）保持读面
  - 守护：e2e `export-menu-surface.spec.ts`；未知 action 不出现且告警可读
  - **数据面**: 消费

- [ ] 3.3 新建默认面 + C-4 落地
  - 新增 `src-tauri/src/resources/new-doc.default.json` + `SurfaceShape::NewDoc` + 校验（filenamePattern/templateId/initialContent）
  - `src/stores/index.ts`：新建流程读面；默认写最小 frontmatter，模板仅在配置时套用；标题按文件名模式
  - `src/lib/dataSurfaces` 增 `NewDocSpec` 与消费；设置页不新增改键 UI（面由文件/AI 改）
  - 接线归属：新建流程在本票接通
  - 守护：e2e 默认只写最小 frontmatter；改文件名模式后标题变化；配置模板后内容为模板
  - **数据面**: 规格,存储,校验,桥接,消费
