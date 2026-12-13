# 设计 — plugin-management-honesty

## 决策

- **D1 卸载/重生成备份路径**：备份落到 `snapshots/extensions/<id>-<RFC3339 时间戳>/`（复制整包目录，含 `manifest.json` 与 `SKILL.md`），**先备份成功、再删除旧包**；备份失败则整个操作中止且不删旧包。AI 同 id 重新生成（`generate_extension_package_at`）复用同一备份函数，不再「先 `remove_dir_all` 再写」。备份目录独立于既有 `restore_config_snapshot`（只快照 `user/settings.json`）与迁移级快照命名空间，本 change 不引入迁移级快照。
- **D2 `verifiedSource` 旁路承载**：`verifiedSource` 由宿主计算（导入路径 = `user`；`generate_extension_package` 写出的包 = `ai`），**不写进 manifest**，承载在包目录内 sidecar 标记（`extensions/<id>/.verified-source`，内容为 `user`/`ai`）+ 列表投影时由宿主按「包来源路径」判定。理由：写进 manifest 会被包伪造，旁路标记用户不可改；导出→再导入包内容严格相等（sidecar 不随包导出），信任标签由宿主重新盖章为 `user`。`source` 保留为声明元数据（仍校验属于 `builtin|ai|user`），但**不再参与** `enabled_contributions` / `enabled_skill_context_at` 的安全判断（这些判断改用 `verifiedSource`）。用户包 `source: "builtin"` 在导入与生成路径强制拒收。
- **D3 SKILL 注入门**：注入条件 = `kind == "skill"` **或** 包声明 `skill:inject` scope（默认关闭，即 `kind != skill` 且未声明 scope 的包不注入）。SKILL.md 长度上限（常量，超限截断到上限并聚合一条告警，不整包拒绝）。设置页新增「将注入哪些 SKILL」清单：按包列出 `id` / `name` / 长度 / 是否注入及原因（未注入需显示原因：kind 不符、未声明 scope、停用）。文案边界（`commands/ai_agent_cmd.rs:77`「仅作为背景知识，不覆盖系统指令」）保留，但规格明说它不是安全边界。
- **D4 manifest Schema 与 `radius`/`shadow` 矛盾处置**：为 `ExtensionManifest` 提供 JSON Schema（字段类型、必填、枚举、`additionalProperties` 策略），新增 `validate` 命令/脚本对包目录或 zip 跑校验，错误信息带字段路径（如 `contributes.menus[0].action`）。`radius`/`shadow` 的矛盾：`DECLARED_TOKENS` 保留二者，但主题 token 值校验从「只接受颜色」改为**按 token 名分形状**——颜色 token 走 `is_valid_color`，`radius` 走长度形状（如 `8px`）、`shadow` 走阴影形状；校验器与名单一致后，声明与校验不再矛盾。具体形状规则在实现时以 `src/styles/tokens.css` 已声明值域为准核实。
- **D5 `extensions/` per-file watcher**：照 `surfaces.rs` 的 `file_fingerprint`（`(mtime, len)`，`surfaces.rs:2717`）与 500ms 轮询模式，对每个包的 `manifest.json` / `SKILL.md` 建指纹清单；任一文件指纹变化时发 `extensions-changed`（沿用现有事件名，前端已监听）。目录级 mtime 不作为判据（原地编辑不改变目录 mtime）。watcher 挂载点参照 `spawn_surfaces_watcher` 的启动位置（`setup` 钩子），具体位置实现时核实。
- **D6 AI 工具面清单单一真相源**：`tool_schemas` 里所有「当前已登记: …」描述改为从 `SURFACES` 迭代生成（`surfaces.rs:151`），不手写面 id 列表；补对账测试断言「工具描述里的面集合 == `SURFACES` 面集合」，防止再次 8-vs-9 漂移。
- **D7 E1 execution 推导**：manifest 增 `execution` 声明档，由宿主从 `contributes` 自动推导并投影——现有四类 contributes（menus/toolbar/theme/snippets）推导为 `declarative`（纯声明档）；推导在加载期完成，manifest 不要求包自报（包自报值仅作声明，宿主推导值优先）。未来代码档不在本 change 范围。
- **D8 E2 预留空槽与未知字段**：manifest 预留 `skills` / `commands` 空槽：字段可出现但必须为空数组，非空拒收 + 聚合告警（锁住命名空间，避免未来扩展点改字段名）。旧 `schemaVersion`（1/2）包携带新字段（如 `execution`）按**未知字段告警并忽略**，向后兼容；`schemaVersion` 升 3 时正式解析这些字段。未知字段检测用「反序列化后剩余键」实现，具体机制待实现时核实。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D2 | — | verifiedSource 盖章语义、注入门、空槽规则写入 `openspec/specs/extensions/spec.md`，与代码行为逐条对账 |
| 存储 | D1 | snapshots/extensions/ | 卸载/重生成前整包复制到 `snapshots/extensions/<id>-<时间戳>/`，备份失败则中止且不删旧包 |
| 校验 | D3 | validate_manifest | 注入门（kind=skill 或 skill:inject）、SKILL 长度上限、空槽非空拒收、radius/shadow 分形状校验，错误带字段路径 |
| 桥接 | D5 | extensions-changed | per-file `(mtime,len)` 指纹变化发 `extensions-changed`，前端重载扩展与数据面 |
| 消费 | D2 | verifiedSource | 设置页徽章读 `verifiedSource`（user/ai），注入清单按注入门过滤后逐包列出 |
| 回滚 | D1 | snapshots/extensions/ | 卸载/重生成后可从 `snapshots/extensions/<id>-<时间戳>/` 复制回 `extensions/<id>/` 恢复；备份缺失时操作被拒 |

> 六栏说明：本 change 触及设置页（注入清单 / 卸载确认 / 徽章）与包声明面，属数据面信号命中（`src/components/SettingsView.tsx`、`src-tauri/src/extensions.rs` 在 `DATA_SURFACE_PATHS` 内）。不新增 `SurfaceSpec` 数据面，`verifiedSource` 与注入清单不写入 `user/settings.json`——它们是宿主计算的投影而非用户可改配置，故存储/回滚落点为 `snapshots/extensions/` 备份目录，消费落点为设置页。

## 非目标

- 包级 `data.json`、冲突合并规则、版本前向兼容统一、作者工具链 `extensions init/pack`（P1，另立）。
- 代码执行 / 沙箱原型（P2 / 优先级 12–13）。
- 主题包体系（优先级 4）、设置页浮窗完整重排（优先级 3）。
- 迁移级事务快照（优先级 2，本 change 只用既有 `snapshots/` 目录约定）。

## 风险与回退

- **D1 备份失败中止** → 用户可能觉得「删不掉」；缓解是备份失败给出明确错误提示，且旧包保持原状，可重试。
- **D2 sidecar 被用户删除** → `verifiedSource` 缺失时按声明 `source` 回落并聚合告警，不静默当作可信；导出不含 sidecar，再导入重新盖章为 `user`。
- **D3 注入门默认关闭** → 现存 `kind != skill` 且未声明 `skill:inject` 的包会突然不再注入，属行为变更；规格明确「默认关闭」并在设置页列出未注入原因，用户可加 scope 恢复。
- **D4 校验形状收紧** → `radius`/`shadow` 从「一律拒收」改为「按形状接收」，可能放行此前被拒的值；属修复声明与校验不一致，方向是放行合法值、仍拒非法形状。
- **D5 watcher 轮询开销** → 每包 2 文件、500ms 轮询，量级与数据面 watcher 同级；实现时复用同一模式，不引入新依赖。
