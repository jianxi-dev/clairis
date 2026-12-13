# 设计 — plugin-baseline

## 决策

- **D1 数据面形状闭集 = 9**：形状闭集以 `src-tauri/src/surfaces.rs` 的 `SurfaceShape` 枚举为唯一真相源（toolbar / menu / icon / capsule / reader-preset / care-scale / pane-mode / keybinding / new-doc），文档、spec、校验器、合并逻辑、AI schema、前端消费与测试必须同步；交接 §2.1 实测代码是 9 种而 `docs/agents/data-surface.md` 与 DS-4 只写 3–5 种，属事实错误。
- **D2 主题激活模型**：新增「当前主题」选择层 `activeThemeId`，让内置 / 用户 / AI / 导入主题包共存并可一键切换；`theme.toml` 保持最高优先覆盖层（基底 + 覆盖，不双写）；本 change 只出设计不定稿实现，实现归优先级 4（依赖 P1-8 冲突合并规则）。
- **D3 事务级快照**：迁移级全环境事务快照覆盖 `user/` + `extensions/` + 各面 `user/<id>.json` + `snapshots/`，独立命名空间、失败不产生部分写入；与现有单文件 `restore_config_snapshot`（只快照 `user/settings.json`）和按面 `restore_surface_snapshot`（只回滚单面覆盖）明确区分——交接 §2.4 已证「复用既有快照语义」不成立。
- **D4 CSP/asset 收紧**：保留当前 image/video 所需源（asset 协议本地媒体）的最小白名单替换 `csp:null` 与 asset protocol 范围 `**`；分阶段、可回退、`tauri dev` 验证不破媒体。
- **D5 沙箱+动作配方 ADR**：独立信任域（独立 webview / 子进程 / WASM），最小权限七项，永不开放 keyring / 原始 IPC / 任意 FS / shell；JSON 声明式动作配方边界（固定变量 + 枚举算子 + 受控条件，禁循环/递归/IO/网络）；不做通用 DSL（会成第二套运行时）。
- **D6 设置页条目盘点规则**：11 分类逐条标「真实对应 config / 已废弃 / 从未生效」，删除判据 = 无 config 键绑定或从未被消费；立「新设置项落点规则」——此后每批新能力的设置条目必须按 03 稿 §3.2 目标分类归位、按数据面契约登记。
- **D7 主方案折回**：把交接 §2–§4 的修订折回主方案 `plugin-management-and-migration-plan.md`，并在其 §八 标注「批次路线已被优先级 0–13 取代」。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D1 | openspec/specs/data-surfaces/spec.md DS-4；docs/agents/data-surface.md 二节 | 九形状闭集与 SurfaceShape 枚举逐字一致 |
| 存储 | user/<id>.json（html-toolbar 走 user/settings.json 的 htmlToolbarItems）；默认源 src-tauri/src/resources/<id>.default.json 内嵌、物化到 defaults/ | src-tauri/src/surfaces.rs SurfaceSpec.default_file | 9 面 id 集合前后端对账一致 |
| 校验 | src-tauri/src/surfaces.rs validate_<shape>_item | SurfaceShape 枚举分支 | 非法项过滤并聚合一条告警 |
| 桥接 | src-tauri/src/surfaces.rs load_surface | tauri command + surfaces-changed(id) 事件 | 前端已知面清单由 Rust 表锁定 |
| 消费 | src/lib/dataSurfaces/store.ts getSurfaceItems 等 | 前端 loader | 面清单对账测试通过 |
| 回滚 | src-tauri/src/config.rs restore_surface_snapshot | snapshots/<id>/ 写前快照 | 写前快照可回滚；缺省回落默认 |

## 非目标

不在本 change 实现主题包、迁移、沙箱、动作配方、批量换装；灯宠、内容包、格式查看、命名方案均属后续优先级（1–13），本 change 只修正基线。

## 风险与回退

- **D4 CSP 收紧可能影响 asset 加载** → 落地前 `npm run tauri dev` 真机验证 image/video 不破；失败回退 `csp:null`（快照/缺省回落）。
- **D1 勘误波及面** → 只改文档与 spec 声明，不动代码枚举；对账场景锁定「规格 = 枚举」，避免二次漂移。
- **D6 删陈旧条目** → 只删「无 config 键绑定或从未被消费」的条目，逐条留盘点记录；误删可经 git 恢复。
