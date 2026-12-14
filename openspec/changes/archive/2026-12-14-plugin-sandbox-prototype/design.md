# 设计 — plugin-sandbox-prototype

> 归属：优先级 13（交接 §4）。上游依据：`docs/architecture/decisions/0013-plugin-sandbox-and-action-recipes.md`（accepted，核心裁定见 §1–§5）、`docs/design/plugin-management-and-migration-plan-handover.md` §3「沙箱=独立信任域」（42 行）/ §4 优先级 13（64 行）。
> 前置状态：优先级 0 安全前置（CSP / asset protocol 收紧，#2524）**仍 OPEN**，`src-tauri/tauri.conf.json` 实测 `csp: null`、`assetProtocol.scope: ["**"]`；主窗口 capability（`src-tauri/capabilities/default.json`）覆盖 `main` 与 `overlay`。
> 本文件只设计、不实现；实现归本 change 的各任务票。**原型非生产**（见 proposal「原型非生产声明」与 D1）。

## Context

现状（实测，行号可能漂移，开工前复核）：

| 事实 | 位置 | 说明 |
|---|---|---|
| 主窗口 | `src-tauri/tauri.conf.json` `app.windows[0]` | `title: "标月"`，`visible: false`（启动时隐藏，由 Rust 显示） |
| overlay 窗口 | `src-tauri/src/lib.rs` `setup`（197–215 行） | `WebviewWindowBuilder::new(app, "overlay", WebviewUrl::App("index.html?window=overlay"))`；无 decorations、always_on_top、初始隐藏 |
| 窗口创建方式 | `src-tauri/src/lib.rs` | `tauri::webview::WebviewWindowBuilder` + `tauri::WebviewUrl`；`use tauri::Manager` |
| 主窗口 capability | `src-tauri/capabilities/default.json` | `windows: ["main", "overlay"]`；权限含 `core:default` / `dialog` / `core:event` / `core:window` / `core:webview` |
| CSP | `src-tauri/tauri.conf.json` `app.security.csp` | `null`（未收紧） |
| asset protocol | `src-tauri/tauri.conf.json` `app.security.assetProtocol` | `enable: true`，`scope: ["**"]`（未收窄） |
| 自定义协议 | `src-tauri/src/lib.rs` `register_uri_scheme_protocol("media", ...)` | `media_protocol::media_protocol_handler` |
| 扩展包零执行 | `src-tauri/src/extension_packages.rs` / `extensions.rs` | `kind` 闭集 `{config, registry, skill, theme, effect, asset, content}`；数据文件不执行代码 |

**结论**：沙箱原型要验证的「独立信任域」在标月**无落点**——没有第二个 webview 宿主、没有与主窗口分离的 capability 面、CSP 未收紧。本 change 补这条**可切换、默认关闭**的原型路径。

## Goals / Non-Goals

**Goals:**

- 无 IO 原型：独立 Tauri webview（不加入主窗口 capability、无主窗口 IPC 面）+ 严格 CSP，验证「代码运行在不共享主窗口 capability 的独立信任域」。
- 最小权限面七项示例 + deny-by-default：权限按需授予、默认全拒。
- 永不开放清单可验证：`keyring` / 原始 IPC / 任意 FS / `shell` 默认拒绝且无授予路径。
- 无 IO 语义：原型插件代码无文件 / 网络 / 剪贴板 IO 的默认拒绝。
- 原型可运行 + 隔离/权限拒绝验证：谁在哪跑、CSP 生效、权限默认拒、永不开放项不可达。
- 不破坏主窗口：独立路径默认关闭、可切换；既有测试与主窗口能力不回归。

**Non-Goals:**

- 动作配方（优先级 12）——不做（需真实样本）。
- 通用 DSL——不做（ADR 0013 已否决）。
- 生产级沙箱（独立子进程 / WASM）——不做（原型只做无 IO webview 形态）。
- 真实用户数据执行——不做。
- 放开 `keyring` / 原始 IPC / 任意 FS / `shell`——不做。
- 改主窗口 CSP / asset protocol——不做（#2524 范围）。

## Decisions

- **D1 原型 = 无 IO 原型，可丢弃，明确非生产**：本 change 交付的是**无 IO 原型**——独立 Tauri webview + 严格 CSP + 最小权限面，用于验证「独立信任域」这一 ADR 核心裁定。原型**可丢弃**（`prototype` 技能精神），不是生产级沙箱（生产级 = 独立子进程或 WASM，ADR 0013 §1）。原型以 change 记录设计与验证结果，落在 `src-tauri/` 可切换的独立 webview 路径。
  - 备选：直接做生产级子进程 / WASM——**否决**：超出优先级 13 范围，且无真实样本（优先级 12 阻塞）时无法验证权限面真伪。
  - 备选：只在文档里写「沙箱应该是独立信任域」——**否决**：ADR 已裁定，但「独立信任域」在标月无落点，没有可运行原型就无法验证隔离是否成立（交接 §2.5 的安全前置缺口）。

- **D2 独立 webview = 独立信任域，不加入主窗口 capability**：原型新增一个独立 webview 窗口（标识如 `plugin-sandbox`），**不加入** `src-tauri/capabilities/default.json` 的 `windows` 列表；为它建**独立的 capability 文件**（如 `src-tauri/capabilities/plugin-sandbox.json`），只含原型所需的最小权限。窗口创建走既有 `WebviewWindowBuilder` 路径（复用 `lib.rs` 的 `overlay` 创建模式），但**默认关闭**（配置开关或编译开关），仅在原型验证时启用。
  - 备选：把插件放进 Web Worker——**否决**：ADR 0013 §1 明确「Worker 不是安全边界」。
  - 备选：复用 `overlay` 窗口——**否决**：`overlay` 在主窗口 capability 面内，无法验证「不共享主窗口 capability」。
  - 备选：把独立 webview 加入 `default.json` 的 `windows`——**否决**：这会共享主窗口 capability 面，与「独立信任域」矛盾。

- **D3 严格 CSP 只作用于独立 webview，与主窗口解耦**：原型为独立 webview 配置严格 CSP（`script-src 'self'`、无外链、无 `eval` 类），**不改主窗口 CSP**。Tauri 2 的 CSP 在 `tauri.conf.json` 是应用级；原型落地时若应用级 CSP 无法按窗口区分，则**优先用独立 webview 的 `initialization_script` / 原型专用配置**承载，或显式记录「应用级 CSP 收紧属 #2524，本原型只在独立 webview 体验证」。
  - 备选：顺手把主窗口 CSP 也收紧——**否决**：#2524 是 OPEN 票，属其范围；原型不重复做、不阻塞于它。
  - 备选：CSP 用 `unsafe-inline`——**否决**：严格 CSP 是原型要验证的隔离面之一。

- **D4 最小权限面七项（deny-by-default）**：原型定义插件可申请的权限面，宿主逐项授予、默认全拒：

  | 权限 | 含义 | 原型处理 |
  |---|---|---|
  | `document.read.selection` | 读取当前选区 | 原型声明，授予才可用 |
  | `document.proposeEdit` | 产出建议补丁（不直接落盘） | 原型声明，授予才可用 |
  | `file.*.grant` | 按 grant 访问文件 | 原型声明，授予才可用（精确路径） |
  | `network.fetch` | 仅精确 origin | 原型声明，授予才可用（origin 白名单） |
  | `clipboard.write` | 写剪贴板 | 原型声明，授予才可用 |
  | （待补 1） | 按真实样本补 | **待补**（优先级 12 真实样本） |
  | （待补 2） | 按真实样本补 | **待补**（优先级 12 真实样本） |

  - **默认全拒**：权限未授予时，对应能力不可用（deny-by-default），不回落到「允许」。
  - 备选：默认全允 + 按需收紧——**否决**：与 ADR 0013 §2「默认全拒」相悖。
  - 备选：只做 5 项、留 2 项空——**否决**：ADR 明确七项示例，2 项占位须显式标「待补」，不能静默省略。

- **D5 永不开放清单（永久不可申请）**：`keyring` / 原始 IPC / 任意 FS / `shell` **永久不可申请**。原型须给出**拒绝验证**：不仅默认拒绝，且**无授予路径**（权限注册表里不存在这些项，或存在但被硬拒）。
  - 备选：列为「暂不开放」、留授予开关——**否决**：ADR 0013 §2 明确「永不开放」，不是「暂不开放」。

- **D6 无 IO 语义**：原型插件代码**无文件 / 网络 / 剪贴板 IO 的默认拒绝**；原型不执行任何真实用户数据。原型的「插件代码」是**验证用最小样例**（证明隔离与权限拒绝），不是真实插件。
  - 备选：让原型能真跑一个插件——**否决**：动作配方（优先级 12）未做，无真实样本；原型只验证隔离与权限面。

- **D7 原型验证方式（可运行 + 隔离/权限拒绝）**：原型验收 = 可运行原型 + 隔离/权限拒绝验证：
  - **谁在哪跑**：独立 webview 窗口标识、capability 文件、不共享主窗口 capability 面（验证：主窗口 capability 的权限在独立 webview 不可达）。
  - **CSP 生效**：独立 webview 的 CSP 可观测（验证：外链脚本 / `eval` 被拒）。
  - **权限默认拒**：未授予时能力不可用（验证：deny-by-default 测试）。
  - **永不开放项不可达**：`keyring` / 原始 IPC / 任意 FS / `shell` 无授予路径（验证：拒绝测试）。
  - 验证证据落在 change 内（测试 + 报告），`no-ui-impact`（原型默认关闭）。

- **D8 明确不做**：动作配方；通用 DSL；生产级子进程 / WASM；真实用户数据执行；放开永不开放项；改主窗口 CSP / asset protocol；改 `openspec/specs/` 主规格。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | D2,D3,D4,D5,D6,D7 | — | 独立 webview / 严格 CSP / 最小权限面七项 / deny-by-default / 永不开放 / 无 IO / 原型非生产写入 `openspec/specs/plugin-sandbox/spec.md`（delta） |
| 存储 | `src-tauri/capabilities/plugin-sandbox.json` | `plugin-sandbox` | 独立 capability 文件，`windows: ["plugin-sandbox"]`，权限为七项示例子集；**不写入** `src-tauri/capabilities/default.json` 的 `windows` |
| 校验 | `src-tauri/src/`（原型权限注册表） | `SandboxPermission` | 权限授予校验：未授予即拒；`keyring` / 原始 IPC / 任意 FS / `shell` 无授予路径（硬拒） |
| 桥接 | `src-tauri/src/lib.rs` | `WebviewWindowBuilder` | 独立 webview 创建走既有 `WebviewWindowBuilder` 路径；默认关闭、可切换；不共享主窗口 IPC 面 |
| 消费 | `src-tauri/src/`（原型验证测试） | `plugin_sandbox` | 原型验证测试消费独立 webview + capability + 权限注册表；验证隔离 / CSP / 默认拒 / 永不开放不可达 |
| 回滚 | `src-tauri/capabilities/` | `plugin-sandbox.json` | 缺省回落：原型开关关闭即回到现状（无独立 webview、主窗口 capability 不变）；capability 文件可删除；无数据迁移 |

> 六栏说明：本 change 触及「权限面 / 白名单 / capability」等数据面信号词（`DATA_SURFACE_KEYWORDS` 命中 `白名单`），且 `src-tauri/capabilities/` 与 `src-tauri/src/lib.rs` 是 capability 落点。故写六栏表。**不新增数据面形状**（权限面是 capability 配置，不是 `surfaces.rs` 的 9 形状之一）；回滚沿用「开关关闭 + 文件可删」。原型默认关闭，`no-ui-impact`。

## Risks / Trade-offs

- **D2 隔离不成立** → 独立 webview 不加入 `default.json` 的 `windows`；独立 capability 文件；验证主窗口权限在独立 webview 不可达。
- **D3 CSP 应用级无法按窗口区分** → 优先用独立 webview 的 `initialization_script` / 原型专用配置；若不可行，显式记录「应用级 CSP 收紧属 #2524」，原型只在独立 webview 体验证，不阻塞。
- **D4 权限面被误当生产** → spec / design 明确「原型非生产」；2 项占位显式标「待补」，待优先级 12 真实样本。
- **D5 永不开放项被误放开** → 拒绝验证（无授予路径 + 默认拒绝测试）。
- **D2 原型破坏主窗口** → 独立路径默认关闭、可切换；既有测试与主窗口能力不回归。
- **回退**：原型开关关闭即回到现状；capability 文件可删除；无数据迁移。

## Open Questions

- ~~独立 webview 窗口标识（`plugin-sandbox` / `sandbox` / 其他）实现时定~~ → **已定（票 1）**：`plugin-sandbox`（`src-tauri/src/plugin_sandbox.rs` 的 `SANDBOX_WINDOW_LABEL`）；`capabilities/plugin-sandbox.json` 的 `windows` 只含该标识，`default.json` 仍为 `["main", "overlay"]`。
- ~~Tauri 2 应用级 CSP 能否按窗口区分（若不能，原型 CSP 的承载方式）实现时定~~ → **已定（票 1）**：Tauri 2 的 CSP 在 `tauri.conf.json` 是应用级，**无法按窗口区分**。原型改用独立 webview 的 `initialization_script` 注入 `<meta http-equiv="Content-Security-Policy">` 承载（`plugin_sandbox::initialization_script` / `csp_meta_tag`），`tauri.conf.json` 的 `app.security.csp` 保持 `null`（主窗口逐字节不变，#2524 范围不动）。**遗留**：`meta` 型 CSP 只对文档加载后的脚本生效，不覆盖 `initialization_script` 自身；若后续要更强的原型隔离，需评估独立 webview 的 `data_directory` / 自定义协议承载，属票 2/3 或后续 change。
- 最小权限面 2 项占位待优先级 12 真实样本补；本设计只约束「显式标待补」。
