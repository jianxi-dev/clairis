# drawio-editing 需求四要素

- spec issue: #3426（https://github.com/jianxi-dev/clairis/issues/3426）；正文与 `## 输入对账`（6 行，确认：#1/#2 按默认，规格落点 A = reading 内新增 drawio 专属 requirement、镜像 excalidraw 先例，同意推翻「图表永不回写」边界；#3–#5 默认未异议；#6 Visio 按用户指示纳入且不限制）。
- 输入源：用户请求「实现drawio的编辑能力；增加新建excalidraw和drawio文件的命令」（2026-12-31）+ 探索稿 `docs/design/explorations/office-and-drawio-editing-capability-plan.md`（Phase 1）。
- 验收锚点：本 change 无原型，锚点来源一律写「决策：探索稿 §5.1 数值」或「一手观察：<现网行为>」，不得写「原型 §」。
- 对账确认：`确认：#1#2 按默认（2026-12-31 用户「1+2」）；#3–#5 默认未异议；#6 Visio 按用户指示纳入且不限制`（已固化在 spec issue #3426 `## 输入对账` 段）。

## What（做什么）

1. **drawio 编辑能力**（#1）——把 `.drawio` 从硬锁只读改为「默认只读 + 显式编辑入口」：官方 draw.io editor 构建（与现用 viewer 同版本族 v32.8.8、固定上游提交、Apache-2.0）动态加载；复用现有 sandbox iframe + CSP + 净化 + postMessage 链路；200ms 防抖回传；保存套 excalidraw 契约（只手动保存 ⌘S / 按钮、原子写、`base_sha256` 冲突拒收、脏状态关闭拦截）；安全上限 16MB 文件 / 8MB 压缩 / 100 页 / 10 万元素；无效文件显示错误并保留源文不用空图覆盖；多页保持；WKWebView 包体 / 内存真机实测票。
2. **新建 Excalidraw 文件命令**（#2）——命令面板新增「新建 Excalidraw 白板」：开无标题页签（`fileKind=excalidraw`，种子最小场景 JSON），进编辑态直接可画；首次 ⌘S 走另存为落盘 `.excalidraw`；入口 = 命令面板 + 窗格菜单，不占快捷键。
3. **新建 Drawio 文件命令**（#3）——同 #2 形态：无标题页签（`fileKind=drawio`，种子最小 mxfile XML），首次保存落盘 `.drawio`；票序排在编辑能力之后。
4. **Visio 格式支持**（#6，用户明确要求，不限制）——`.vsdx` 登记为可打开类型，路由至 drawio 编辑器表面，官方导入模块客户端内存转换、原始 `.vsdx` 字节不回写、保存产出 `.drawio`；老式 `.vsd` 二进制官方需在线服务转换，与零远程约束冲突，给可读提示；离线可行性以 spike 先验。
5. **规格落点**（#1 裁决 A）——reading 修订现有六条 drawio 只读 requirement 为「默认只读 + 显式编辑入口」措辞（excalidraw 模板），新增「drawio 编辑会话与保存」与 Visio 场景；file-management 扩展新建文档类型与 `.vsdx` 打开登记。

## Why（为什么）

- `.drawio` 在本仓是硬锁只读：reading 规格六条 drawio requirement 明确 SHALL NOT 编辑 / SHALL NOT 存回，用户画不了图、改不了节点。
- 新建入口只有 Markdown：file-management C-4 硬绑定 `.md`，没有新建 Excalidraw / Drawio 文件的命令。
- Visio（.vsdx）作为图表界通用格式无任何入口。
- excalidraw 已有完整 opt-in 编辑契约（reading「excalidraw 编辑会话与保存」）与实现外壳（动态加载、saveBridge、原子写、冲突拒收），证明该模式在本仓可行；探索稿判定 drawio 编辑为最高 ROI：官方 editor 与 viewer 同源同 license，沙箱 / 净化 / 保存外壳可直接复用。

## Scope（范围）

- 前端：`src/components/Content/DrawioViewer.tsx`（编辑入口）、新增 `DrawioEditor.tsx` / `drawioSaveBridge.ts` / `drawioMerge.ts`（镜像 excalidraw 三件套）、`src/components/Content/ContentArea.tsx`（编辑态分支）、`src/stores/index.ts`（`newTabWith` 的 `fileKind` 参数）、`src/types/index.ts`（`FileKind` 加 `vsdx`）、`src/lib/fileType.ts` 与 `src/lib/railView.ts`（`vsdx` 类型 / 图标 / 色）、`src/App.tsx`（命令 dispatch case）、`src/components/Content/PaneTreeView.tsx`（窗格菜单分派）、`src/lib/commands/builtins.ts`（新命令执行体）。
- 后端：`src-tauri/src/drawio_viewer.rs`（新增 `read_drawio_source` / `save_drawio_document` + 四项上限校验）、`src-tauri/src/commands/file.rs`（`DOC_EXTENSIONS` / `BINARY_EXTENSIONS` 登记 `vsdx`）、`src-tauri/src/lib.rs`（`invoke_handler` 注册新命令）。
- 数据面：`src-tauri/src/resources/commands.default.json`（两条新命令目录项）、`src-tauri/src/resources/menus.default.json`（`pane-header` 组两项）；六栏表见 `openspec/changes/drawio-editing/design.md` `## 数据面`。
- 资产：`public/viewers/drawio/` 打包官方 editor 构建（固定上游提交）。
- 测试：`src/__tests__/**`（保存 merge、冲突拒收、脏守卫、新建种子内容、上限校验）、`e2e/tauri/drawio-editing.spec.ts`（编辑入口 → 形状编辑 → 保存往返；新建命令 → 另存为落盘；`.vsdx` 打开 → 导入渲染；无效文件错误态；离线探针零远程断言）。
- 制品：`openspec/changes/drawio-editing/**`、`docs/requirements/drawio-editing/**`。

## Non-goals（不做什么）

- 不做 xlsx / docx / pptx 编辑与解锁（探索稿 Phase 2/3，后续 change）。
- 不抽通用 `format-edit-session` capability（当前仅 drawio 一个消费方，属提前抽象，第二个编辑格式出现时再抽）。
- 不做 orca 式三方 merge：首版仅 `base_sha256` 拒收。
- 不做 `.vsd`（老式二进制 Visio）离线转换：官方需在线服务，与离线约束冲突，只给可读提示。
- 不做 `.vsdx` 回写为 Visio 格式：保存 / 另存为产出 `.drawio`。
- 不做行列 / 公式 / 云服务 / Mermaid / MathJax / 在线搜索 / AI / 远程图片字体（lindoo 范围裁剪）。
- 不改 excalidraw 既有编辑契约与实现；不改 agent 只读边界（编辑只走用户显式动作）。
- 不改 `openspec/specs/` 主规格（只写本 change delta，归档时经 `/opsx-sync` 并入）。

## 一手证据（来源可追溯）

| 证据 | 位置 | 观察 |
|---|---|---|
| drawio 六条只读 requirement | `openspec/specs/reading/spec.md:1487-1578`、`:1784` | 逐条「SHALL NOT 编辑 / SHALL NOT 存回」；场景级「编辑 / 源码切换与保存入口 SHALL NOT 出现」 |
| excalidraw 编辑模板 | `openspec/specs/reading/spec.md:1397`（只读查看）、`:1985`（编辑会话与保存） | 「默认只读 + 显式编辑入口」双段式 + opt-in 编辑态契约（动态 chunk / 手动保存 / 原子写 / `base_sha256` / 脏守卫 / 32MB 上限） |
| drawio 只读实现 | `src/components/Content/DrawioViewer.tsx`；`src-tauri/src/drawio_viewer.rs` | 官方 viewer.min.js v32.8.8 本地打包；sandbox iframe + CSP + 双重净化；无保存命令 |
| excalidraw 编辑外壳 | `src/components/Content/{ExcalidrawEditor,excalidrawSaveBridge,excalidrawMerge,ExcalidrawUnsavedCloseDialog}.tsx`；`src-tauri/src/excalidraw_viewer.rs`（`save_excalidraw_document` / `read_excalidraw_source`） | 动态 import + 模块级 saveBridge + 原子写 + 冲突拒收 + 脏守卫，可直接复用 |
| 命令目录 / 菜单面 | `src-tauri/src/resources/commands.default.json`；`src-tauri/src/resources/menus.default.json`；`src-tauri/src/surfaces.rs`（`command_catalog_ids` / `menu_action_allowed` / `MENU_GROUPS`） | 菜单 action 必须命中命令目录 id 才合法；`pane-header` 组含 `pane-new-file` |
| 新建 store 硬编码 | `src/stores/index.ts:1217` | `newTabWith(title, content)` 硬编码 `fileKind: "markdown"` |
| 命令面板派发 | `src/components/QuickOpen.tsx`；`src/lib/commands/registry.ts` | 目录条目经 `executeCommand(id)` 派发；执行体在 `builtins.ts` 注册 |
| 文件类型登记 | `src/types/index.ts`（`FileKind`）；`src/stores/index.ts`（`TEXT_EXTENSIONS` / `MEDIA_EXTENSIONS`）；`src-tauri/src/commands/file.rs`（`DOC_EXTENSIONS` / `BINARY_EXTENSIONS`） | drawio / excalidraw 已登记，无 vsdx |
| 探索稿数值 | `docs/design/explorations/office-and-drawio-editing-capability-plan.md` §5.1 | 16MB / 8MB / 100 页 / 10 万元素、200ms 防抖、flush 语义、屏蔽菜单清单、无效文件不覆盖 |

## 冲突与空白（显式化）

- **推翻既有边界**：探索稿 `docs/design/explorations/format-viewers-and-document-agent-strategy.md` L17 / L104 写死「不做 L5 编辑回写 / 图表永不回写」；excalidraw 编辑已是该边界的既定例外，drawio 照做即一致性延伸（对账 #1 已裁决推翻）。
- **上限口径差**：drawio 只读查看现行上限 2MB（`MAX_DIAGRAM_TEXT_BYTES`），编辑态按探索稿 §5.1 收紧到 16MB / 8MB / 100 页 / 10 万元素；spec delta 显式写明两个口径，避免实现与验收混淆。
- **vsdx 离线可行性未知**：官方 editor 客户端在本仓 sandbox iframe + 零远程约束下能否导入 `.vsdx` 需 spike 先验；不可用则降级为可读提示 + 引导另存为 `.drawio`，不阻塞编辑主线。
- **与 viewer-stream-open 的邻接**：该活跃 change 改 docx / xlsx 查看链路，与本 change 共用解析层但格式不重叠（drawio vs docx / xlsx），无文件冲突。
