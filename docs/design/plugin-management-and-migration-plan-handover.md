# 插件管理与迁移方案 — 实现交接文件

> 交接日期：2026-12-13
> 交接目的：本文是接手 agent 的**唯一入口**。读完本文 + 三份真相源文档即可开工，不需要历史会话。
> 状态：方案已定稿并经两轮对抗评审（Oracle + Codex consult），**尚未**折回主方案文档与走 OpenSpec。本文记录主方案文档尚未包含的评审修订，以本文为准。

## 0. 一句话总览

「多样主题 / 批量换装 / 环境迁移 / 灯畔主题 / 格式查看 / 命名方案」六件事的总路线图已评审定稿，按**优先级 0–13**（§4）执行；主方案文档 `plugin-management-and-migration-plan.md` 的 §八批次路线已被该表取代，其余章节仍有效但需按 §3 修订理解。

## 1. 真相源文档（按权威顺序）

| 文档 | 作用 |
|---|---|
| `docs/design/plugin-management-and-migration-plan.md` | 主方案：目标定位、Orca 对标 O1–O6、主题 T1–T6、管理面 P0/E/P1、迁移 M1–M5、能力抽取清单、管理规范十条、数据面预登记。**§八批次路线已被本文 §4 优先级表取代** |
| `docs/design/pluginization-datafile-settings-rail/`（01–04 + DELIVERY.md） | 四项已评审设计：01 插件能力提取（A/B/C 三档清单）、02 数据文件化、03 设置页优化（浮窗 + 9 分类）、04 文档发现与插件展示 |
| `docs/design/plugin-customization-lamp-feedback-round2.md` | 用户反馈稿（灯畔、命名、下划线、格式查看等诉求原始出处） |
| `docs/research/technical/plugin-system-design-review.md`（2026-11-30） | P0/P1/P2 评审清单，主方案 §四 承接其 P0/P1 |
| `docs/agents/data-surface.md` | 数据面落点契约（六栏表 + 机检），**注意其第 130 行五形状说明是过时的，见 §2.1** |

历史评审流式全文在 `/tmp/codex-consult-reply.md`（临时文件，可能已清理；核心结论已全部收录在本文，不依赖它）。

## 2. 本轮评审的六条阻断项（先核实、再实现）

这些是评审用仓库实际核查发现的事实错误/缺口，**每条开工前先自行验证仍成立**（行号可能漂移）：

1. **数据面是 9 个形状，不是 5 个**：toolbar/menu/icon/capsule/reader-preset/care-scale/pane-mode/keybinding/new-doc（`src-tauri/src/surfaces.rs:44`）。`docs/agents/data-surface.md:130` 的五形状说明已过时，优先级 0 须勘误。任何新增形状（如节日日程）要同步：枚举、验证器、合并逻辑、AI schema、前端消费、测试。
2. **批量换装底座不完整**：现状只有按面的 AI 读写（`patch_data_surface` 等）和面级快照；没有多面导出包、跨面 diff、原子应用、整套回滚。Surface profile / 批量换装（优先级 3）必须先补这些底座，否则会做出多文件半写状态。
3. **主题无「当前主题」选择层**：现状所有启用包的颜色贡献被合并生效（`src-tauri/src/extensions.rs:387`、`extension_packages.rs:407`），包主题只接受颜色。T5「一包一套、一键切换」在现有模型上没有落点——优先级 0 必须先立主题激活模型。
4. **快照是单文件语义**：`restore_config_snapshot` 只快照 `user/settings.json` 一个文件（`src-tauri/src/config.rs:1028`）。主方案 M3「复用既有快照语义」**不成立**，迁移级快照必须新做事务级全环境快照。
5. **沙箱前置安全未满足**：CSP 为 `null`、asset protocol 范围 `**`（`src-tauri/tauri.conf.json:29`）。任何代码执行形态（即使只是动作配方）之前必须先收紧网络、协议与路径边界。
6. **排期依赖倒挂**：T5 依赖 P1-8（冲突合并规则），主方案把 P1-8 排在第三批而 T 批在第二批。优先级表已修正（P1-8 前移到优先级 4，与 T 批同窗）。

## 3. 评审裁定修订（相对主方案 §三/§五/§六 与反馈稿）

| 议题 | 裁定 | 关键内容 |
|---|---|---|
| 格式能力=内置 | **修订采纳** | 「当前由内置宿主实现」可；「需要代码所以属于核心」判据不成立——代码插件与格式是否核心是两个维度 |
| 深度自定义=数据面两步走 | **修订** | 缺的不止工作流：需 **presentation profile**（默认面不变，用户方案存按稳定 id 的局部覆盖层而非替换文件集）+ 整套导入导出 + 跨面事务 + 图标资产校验 |
| 灯畔四层模型 | **修订** | 四层 = token / effect（宿主定义效果原语+参数，禁任意 CSS）/ asset（本地、限尺寸、无外链、无脚本）/ content（纯数据、净化展示）；节日日程不是第五层，是独立的「主题策略」模型；农历由宿主代码或版本化日历表解析；灯谜题库是 content、答题计分是宿主行为；`kind=content` 需正式扩 manifest schema |
| 代码执行三档渐进 | **否决改道** | 不做通用 DSL（变量+条件即是语言，会形成第二套运行时）。改 **JSON 声明式动作配方**：固定变量 + 枚举操作符（trim/upper/replace/prefix…），条件为受控对象，禁循环/递归/IO/网络，正则限线性时间，输出只能是建议补丁；有真实用户样本才做（优先级 12） |
| 沙箱 | **独立信任域** | 不是现有体系的「档位」。Worker 不是安全边界。无 IO 原型 = 独立 Tauri webview（不加入主窗口 capability）+ 严格 CSP；生产级 = 独立子进程或 WASM。最小权限面七项：document.read.selection / document.proposeEdit / file.*.grant / network.fetch（精确 origin）/ clipboard.write 等；**永不开放** keyring、原始 IPC、任意 FS、shell。先出 ADR（优先级 0） |
| PPT | **拆成两个需求** | 「打开 .pptx」（只读，优先级 7，用户诉求本体）≠「Markdown 演示」（优先级 9，独立立项）。.pptx 只读应优先于 Marp 模式 |
| 格式查看实现 | **不拿 Markdown 当通用中间表示** | Rust 做扩展名/magic 检测 + 受限解包 + 资源配额，专用 viewer 解成受控文档节点，不进 CM6。只读成本排序：XMind 大纲 < Excalidraw 静态渲染 < Draw.io |
| 命名方案 | **两步走采纳** | 实现即 presentation profile（`activeProfileId` 切换、导入先 diff 再原子应用、应用前联合快照）。「下划线自定义」纠正：线型/颜色已存在，合理落点是 `underline-styles` 数据面让用户加预设；语义标记需稳定 Markdown 语法 + CM6 decoration，snippets 只能插静态模板 |

**已确认的分歧裁定**（原方与评审的分歧，最终采纳评审）：DSL 改动作配方；PPT 拆两需求；其余 6 条阻断项 + 4 条修订全部采纳。

## 4. 执行路线：优先级 0–13（取代主方案 §八）

| 优先级 | 内容 | 备注 |
|---|---|---|
| **0** | 修正基线：data-surface.md 五→九形状勘误；主题激活模型设计（当前主题选择层）；事务级快照设计；CSP/asset protocol 边界收紧；沙箱+动作配方 ADR | 全是文档/设计/安全前置，不产出用户功能 |
| **1** | 主方案第一批 P0-1…P0-6 + E1/E2（管理面诚实与可信） | 即主方案 §四 第一批 |
| **2** | 迁移批 M1–M5 | M3 改为事务级快照（见 §2.4） |
| **3** | Surface profile + 批量换装底座 + 命名第一阶段 + 下划线预设数据面 + **设置页浮窗完整重排** | 见 §5 设置页裁定 |
| **4** | P1-8 冲突合并规则前移 + 主题包 T1–T3/T5/T6 批 | T5 依赖 P1-8，二者同窗 |
| **5** | T4 竞品主题导入器 | 复用迁移批 M2 导入边界 |
| **6–8** | 格式只读：docx → xlsx/pptx → xmind/excalidraw/drawio | 按成本升序 |
| **9** | Markdown 演示（独立立项） | 与 .pptx 无替代关系 |
| **10** | 内容包 + 节日主题（灯畔四层模型 + 主题策略） | |
| **11** | 灯宠 | 独立立项 |
| **12** | 声明式动作配方 | 有真实样本才做 |
| **13** | 沙箱原型 | ADR 之后 |

持续项不变：B 档 11 项逐项跟随消费它的功能 change，不独立立项（主方案 §六裁定有效）。

## 5. 设置页裁定（本轮新增）

用户反馈「设置页分类布局随意、很多条目不是最新状态」。裁定：

1. **现在（并入优先级 0）**：盘点 `SettingsView.tsx` 全部条目（现 11 分类），逐条标注「真实对应 config / 已废弃 / 从未生效」，删除陈旧条目；同时立「新设置项落点规则」——此后每批新能力的设置条目必须按 03 号设计稿 §3.2 目标分类归位、按数据面契约登记。
2. **优先级 3 同窗**：设置页浮窗完整重排（按已评审的 `03-settings-page-optimization.md`：独立浮窗 + 9 分类）。不提前做——新分类「插件」「数据文件」要对接真实能力，profile/主题批也会新增设置项，提前重排会做两遍。

## 6. 开放问题（实现前需用户确认）

1. **「灯畔」更名范围**：只改显示名（小事）还是连带 bundle id/签名/数据目录（涉及用户数据迁移，需单独设计）。
2. **主方案文档折回**：本文 §2–§4 的修订尚未折回 `plugin-management-and-migration-plan.md`，建议优先级 0 一并做（文档勘误）。
3. **gstack 工具包升级**（1.88.1.0 → 1.111.0.0）：环境事项，非实现阻塞。

## 7. 流程纪律（接手 agent 必读）

- 每批按仓库硬约束走 **OpenSpec 闭环**（G0–G4），先 `/opsx-propose` 建 change 再实现；禁止绕过 change 改主规格。
- 触及可配置面（配置字段/主题/图标/菜单/开关）必须按 `docs/agents/data-surface.md` 写六栏表，并在 G0/G0-POST/G1 跑 `./scripts/cw-data-surface.sh` 机检。
- 交付前跑 `bash scripts/verify.sh`；UI 行为验收必须 `npm run tauri dev` 真机走查，headless 绿灯不算验收。
- 设计数值只引用 `docs/design/system/spec.md` 条款号，不复制像素值。
- 管理规范十条（主方案 §七）对所有插件相关 ticket 生效，特别是零执行铁律与密钥纪律（ADR 0005）。
