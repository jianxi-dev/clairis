# 任务 — plugin-management-honesty

> 1 任务 = 1 票；票标题前缀 `[change=plugin-management-honesty/任务号]`。
> 8 个顶层任务对应主方案 §四 第一批 P0-1…P0-6 + E1/E2；每任务 1–3 个可验收子项。
> 触及设置页 / 包声明面，数据面落点见 design.md「## 数据面」；票级第 8 字段按落点声明。

## 1. 管理面诚实与可信

- [ ] 1.1 P0-1 卸载确认 + 备份（D1）：`remove_extension_package_at` 改为「先备份到 `snapshots/extensions/<id>-<时间戳>/`，成功后再 `remove_dir_all`」；`generate_extension_package_at` 同 id 覆盖前复用同一备份；设置页「卸载」先弹确认卡（列出包名与贡献类别）再调用。备份失败则中止且不删旧包，错误可读。
  - 模块：`src-tauri/src/extension_packages.rs`、`src/components/SettingsView.tsx`
  - AC：卸载后 `snapshots/extensions/<id>-<时间戳>/` 存在且含 `manifest.json` 与 `SKILL.md`；从备份复制回 `extensions/<id>/` 后包重新列出且贡献恢复；AI 同提示词重生成后旧包在备份中可恢复；确认卡取消时包保持原状。
  - **数据面**: 存储,回滚

- [ ] 1.2 P0-2 宿主盖章 `verifiedSource`（D2）：新增旁路标记承载 `verifiedSource`（导入 = `user`，AI 生成 = `ai`）；`source` 降级为声明元数据、不再参与 `enabled_contributions` / `enabled_skill_context_at` 的安全判断（改用 `verifiedSource`）；导入与生成路径对用户包 `source: "builtin"` 强制拒收；设置页徽章改读 `verifiedSource`。导出→再导入包内容严格相等（sidecar 不随包导出），徽章重新盖章为 `user`。
  - 模块：`src-tauri/src/extension_packages.rs`、`src/components/SettingsView.tsx`
  - AC：用户包写 `source: "builtin"` 导入被拒并给出可读错误；导入包徽章显示「用户/导入」；AI 生成包徽章显示「AI 生成」；导出再导入后包内 `manifest.json` 逐字节相等、徽章为「用户/导入」。
  - **数据面**: 消费

- [ ] 1.3 P0-3 SKILL 注入门（D3）：`enabled_skill_context_at` 加注入条件——`kind == "skill"` 或包声明 `skill:inject` scope，默认关闭；SKILL.md 长度超上限时截断并聚合告警；设置页新增「将注入哪些 SKILL」清单（逐包列出 id/名称/长度/是否注入及未注入原因）。
  - 模块：`src-tauri/src/extension_packages.rs`、`src/components/SettingsView.tsx`
  - AC：`kind=config` 且未声明 `skill:inject` 的启用包不出现在注入上下文、也不出现在清单的「已注入」侧；声明 `skill:inject` 后注入并出现在清单；超长 SKILL 被截断且设置页出现一条告警；停用包不出现在注入上下文。
  - **数据面**: 消费

- [ ] 1.4 P0-4 manifest JSON Schema + validate（D4）：为 `ExtensionManifest` 提供 JSON Schema；新增 `validate` 命令/脚本（对包目录或 zip 校验，错误带字段路径）；修 `radius`/`shadow` 校验矛盾——`DECLARED_TOKENS` 保留二者，主题值校验按 token 名分形状（颜色 token 走 `is_valid_color`，`radius` 走长度形状、`shadow` 走阴影形状）。
  - 模块：`src-tauri/src/extension_packages.rs`、`src-tauri/src/extensions.rs`
  - AC：非法 manifest（缺字段 / 未知 `kind` / `schemaVersion` 非 1|2）被 `validate` 拒绝且错误含字段路径；`radius: "8px"` 与 `shadow: "0 1px 2px rgba(0,0,0,.2)"` 不再被颜色校验误拒；`radius: "red"` 仍被拒并告警。
  - **数据面**: 校验

- [ ] 1.5 P0-5 `extensions/` per-file watcher（D5）：照 `surfaces.rs` 的 `(mtime, len)` 指纹轮询，对每个包的 `manifest.json` / `SKILL.md` 建指纹清单，任一变化发 `extensions-changed`；前端重载扩展与数据面。
  - 模块：新增 watcher（挂载点参照 `spawn_surfaces_watcher`，实现时核实）、`src/components/SettingsView.tsx`
  - AC：运行时原地编辑磁盘上的 `SKILL.md` 后，不重启应用，设置页预览与注入上下文反映新内容；编辑 `manifest.json` 后列表与贡献随之更新；无变化时不发事件。
  - **数据面**: 桥接

- [ ] 1.6 P0-6 AI 工具面清单去漂移（D6）：`tool_schemas` 的面 id 清单从 `SURFACES` 生成（不手写），补对账测试断言「工具描述面集合 == `SURFACES` 面集合」。
  - 模块：`src-tauri/src/ai_agent.rs`、`src-tauri/src/surfaces.rs`
  - AC：`list_data_surfaces` / `read_data_surface` / `patch_data_surface` / `restore_surface_snapshot` 的面清单含 `new-doc` 且与 `SURFACES` 完全一致；新增一个面时测试失败即暴露漂移。
  - **数据面**: 无

- [ ] 1.7 E1 execution 声明档自动推导（D7）：manifest 增 `execution` 字段，宿主从 `contributes` 自动推导（现有四类 contributes → `declarative`），投影到 `ExtensionPackage`；推导规则写入规格。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：含 menus/toolbar/theme/snippets 任意组合的包，`execution` 投影为 `declarative`；`contributes` 为空时同为 `declarative`；推导值不依赖包自报。
  - **数据面**: 无

- [ ] 1.8 E2 预留空槽与未知字段告警（D8）：manifest 预留 `skills` / `commands` 空槽——字段可出现但必须为空数组，非空拒收 + 聚合告警；旧 `schemaVersion`（1/2）包携带新字段（如 `execution`）按未知字段告警并忽略，不拒绝整包。
  - 模块：`src-tauri/src/extension_packages.rs`
  - AC：`"skills": []` / `"commands": []` 正常列出；`"skills": ["x"]` 被拒并告警；旧 v1/v2 包含 `execution` 字段的包正常列出且出现一条未知字段告警；`schemaVersion: 3` 仍被 `validate_manifest` 拒绝（本 change 不升 v3）。
  - **数据面**: 无
