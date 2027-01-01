# 任务 — drawio-editing

> 1 任务 = 1 票；票标题前缀 `[change=drawio-editing/<任务号>]`。
> 验收锚点：本 change 无原型，锚点来源一律写「决策：探索稿 §5.1 数值」或「一手观察：<现网行为>」，不得写「原型 §」。
> 对账行：#1/#2 按默认（规格落点 A；推翻「图表永不回写」边界）；#3–#5 默认未异议；#6 Visio 按用户指示纳入且不限制（spec issue #3426 `## 输入对账`）。
> 依赖：1.1 为底座（editor 构建 + 编辑入口）；1.2 依赖 1.1；1.3 依赖 1.1；1.4 依赖 1.1；2.1 依赖 1.1（Visio 路由复用编辑表面）；3.1 / 3.2 依赖 1.1（编辑能力先行）；4.1 收口依赖全部前票。
> 数据面：本 change 命中信号（命令目录 + 窗格菜单），六栏表见 design.md `## 数据面`；各票票面第 8 字段声明落点归属。
> 无纯规格票：reading / file-management 的 spec delta 并入首张可见票（1.1 = spec delta + drawio 编辑最小可见切片 + vsdx spike），满足 QG-7。

## 1. drawio 编辑（默认只读 + 显式编辑入口）

- [ ] 1.1 `[change=drawio-editing/1.1]` 官方 editor 构建打包 + 只读视图「编辑」入口 + 编辑态渲染 + vsdx 离线导入 spike + reading/file-management spec delta 落盘
  - 用户可见结果：打开 `.drawio` 仍是既有只读预览（不加载编辑引擎）；只读视图出现「编辑」入口；点「编辑」后官方 draw.io 编辑器在应用内打开并渲染当前图（可编辑画布）；`.vsdx` 打开后官方导入模块在 sandbox 内转换并渲染为可编辑画布（spike 结论落 `.artifacts/drawio-editing/vsdx-spike.md`，含探针页截图）
  - 实现：`public/viewers/drawio/` 打包官方 editor 构建（固定上游提交、与 viewer 同版本族 v32.8.8、Apache-2.0，构建脚本核对提交）；`DrawioViewer.tsx` 加「编辑」入口（`[data-testid="drawio-edit-entry"]`）+ 动态 `import("./DrawioEditor")`；新增 `DrawioEditor.tsx` 复用 `DrawioViewer` 的 sandbox iframe / CSP / 双重净化 / postMessage 链路，iframe 内 `new EditorUi(new Editor())`；Rust `read_drawio_source`（原始 mxfile XML + `base_sha256`）；spec delta 落 `openspec/changes/drawio-editing/specs/reading/spec.md`（六条 MODIFIED + 三条 ADDED）与 `specs/file-management/spec.md`（C-4 MODIFIED + Visio ADDED）
  - e2e：`e2e/tauri/drawio-editing.spec.ts`（默认只读无编辑 chunk → 点「编辑」→ 画布渲染 → 退出回只读）；vsdx spike 探针页截图落 `.artifacts/drawio-editing/`
  - **接线归属**：新增 Rust `read_drawio_source` 由本票接进 `src-tauri/src/lib.rs` `invoke_handler`；新增 `DrawioEditor` 由本票接进 `ContentArea.tsx` drawio 分支；spec delta 由本票落盘（归档时经 `/opsx-sync` 并入主规格）
  - **数据面**: 规格
  - **视觉锚点**: `ledger:excalidraw 编辑入口`（复用既有台账行：`--sf-ctrl-height` / `--radius-8` / `--space-8` / `--fs-12` / `--app-surface` / `--app-border`）
  - **粒度**: 用户可见交付物

- [ ] 1.2 `[change=drawio-editing/1.2]` 编辑态形状 / 连线 / 文本编辑 + 200ms 防抖回传 + 屏蔽上游菜单 + 多页保持
  - 用户可见结果：编辑态可拖放形状 / 连线 / 输入文字 / 撤销重做；多页图切换页后画布呈现对应页；上游 `save/saveAs/new/open/export/print` 菜单不再触发官方动作（改为 flush 回宿主）
  - 实现：`DrawioEditor.tsx` 的 `changed()` 200ms 防抖 → postMessage 回宿主 → 宿主更新 buffer + dirty；`flush` 语义（保存前同步）；屏蔽上游菜单循环（`save` / `saveAs` / `new` / `open` / `export` / `print` → `flush`）
  - e2e：编辑态拖形状 → 画布出现该形状；多页图切页 → 画布内容变化；断网下编辑 → 远程请求数 0
  - **接线归属**：无新增导出（复用 1.1 的 `DrawioEditor` 与宿主链路）
  - **数据面**: 无
  - **视觉锚点**: `ledger:excalidraw 编辑入口`
  - **粒度**: 用户可见交付物

- [ ] 1.3 `[change=drawio-editing/1.3]` 手动保存（⌘S / 按钮）+ 原子写 + `base_sha256` 冲突拒收 + 脏守卫 + 保真序列化
  - 用户可见结果：编辑态按 ⌘S 或「保存」把改动原子写回原文件；文件被外部改过后保存收到可读冲突提示且不覆盖外部改动；关闭 / 离开页签有未保存改动时被拦截；保存后原文件多页与自定义 `mxfile` 属性保留
  - 实现：新增 `drawioSaveBridge.ts`（模块级 `Map<tabId, saveFn>`，与 `excalidrawSaveBridge.ts` 同构）；`App.tsx` `handleSaveFile` 在 drawio 编辑态转调；Rust `save_drawio_document(path, content, base_sha256)`（temp + rename 原子写 + `base_sha256` 校验 + 拒收不覆盖 + 16MB 上限）；`DrawioEditor` 保存产物为 editor `getFileData()` 序列化的 mxfile XML
  - e2e：编辑 → ⌘S → 文件字节变化且只读预览刷新；冲突态（外部改文件后保存）→ 拒收 + 磁盘不变 + 编辑仍脏；脏关闭守卫；含多页 / 自定义属性的夹具保存后逐字段断言
  - **接线归属**：新增 Rust `save_drawio_document` 由本票接进 `src-tauri/src/lib.rs` `invoke_handler`；`drawioSaveBridge` 由本票接进 `App.tsx` `handleSaveFile`
  - **数据面**: 无
  - **视觉锚点**: `ledger:excalidraw 编辑入口`
  - **粒度**: 用户可见交付物

- [ ] 1.4 `[change=drawio-editing/1.4]` 安全上限（16MB / 8MB / 100 页 / 10 万元素）+ 无效文件错误态 + 零远程断言
  - 用户可见结果：超 16MB / 压缩数据超 8MB / 超 100 页 / 超 10 万元素的编辑源整体失败并给可读提示（不产生半开页签）；缺 `<mxGraphModel>` / `<mxfile>` 或 XML 畸形的文件显示可读错误并保留源文（不用空图覆盖）；编辑态全程零远程请求、CSP 零违规
  - 实现：Rust `read_drawio_source` / `save_drawio_document` 校验四项上限；无效文件走既有错误态；离线探针断言远程请求数 = 0
  - e2e：16MB+ / 8MB 压缩+ / 100 页+ / 10 万元素+ 夹具整体失败；畸形 XML 错误态 + 源文不变；断网编辑 → 远程请求数 0
  - **接线归属**：无新增导出（复用 1.3 的 `save_drawio_document` 与 1.1 的 `read_drawio_source`）
  - **数据面**: 无
  - **视觉锚点**: `ledger:excalidraw 编辑入口`
  - **粒度**: 用户可见交付物

## 2. Visio 支持

- [ ] 2.1 `[change=drawio-editing/2.1]` `.vsdx` 登记为可打开类型 + 路由至编辑器表面 + `.vsd` 可读提示 + file-management spec delta 落盘
  - 用户可见结果：打开对话框「文档」filter 可选中 `.vsdx`；拖入 `.vsdx` 打开后进入可编辑画布（原始 `.vsdx` 字节不变）；最近扫描与检索出现 `.vsdx`；打开 `.vsd` 显示可读提示（离线不支持老式二进制转换）
  - 实现：`FileKind` 加 `"vsdx"`；`MEDIA_EXTENSIONS` / `DOC_EXTENSIONS` / `BINARY_EXTENSIONS` / `fileType.ts`（`EXT` / `TYPE_COLORS` / `iconOfType`）/ `railView.ts`（`RAIL_KIND_ORDER` / `RAIL_KIND_LABELS`）登记 `vsdx`；`detectFileKind` 路由至 drawio 编辑表面；`.vsd` 不登记、给可读提示；spec delta 落 `specs/file-management/spec.md`（Visio ADDED requirement）
  - e2e：打开 `.vsdx` → 可编辑画布 + 原文件字节不变；`.vsd` → 可读提示；最近扫描出现 `.vsdx`
  - **接线归属**：无新增导出（复用 1.1 的 `DrawioEditor` 与路由链路）
  - **数据面**: 规格
  - **视觉锚点**: `design-system:§6`（类型色条款）
  - **粒度**: 用户可见交付物

## 3. 新建图表文件命令

- [ ] 3.1 `[change=drawio-editing/3.1]` 新建 Excalidraw 白板命令（命令面板 + 窗格菜单 + 无标题页签 + 首次另存为）
  - 用户可见结果：命令面板点「新建 Excalidraw 白板」→ 出现无标题 Excalidraw 页签并直接进入可编辑画布；首次 ⌘S 走另存为落盘 `.excalidraw`；窗格菜单同入口；不占快捷键
  - 实现：`commands.default.json` 加 `new-excalidraw-file` 目录项；`menus.default.json` 的 `pane-header` 组加菜单项（action = `new-excalidraw-file`）；`src/lib/commands/builtins.ts` 注册执行体（种子最小场景 JSON + `newTabWith(title, content, fileKind)`）；`stores/index.ts` `newTabWith` 增 `fileKind` 参数；`App.tsx` 命令处理器表加 case；`PaneTreeView.runMenu` 加 case
  - e2e：命令面板点「新建 Excalidraw 白板」→ 无标题页签 + 可编辑画布；⌘S → 另存为落盘 `.excalidraw`；窗格菜单同路径；⌘N 行为不变
  - **接线归属**：新增命令执行体由本票接进 `src/lib/commands/builtins.ts`；`newTabWith` 的 `fileKind` 参数由本票接进 `stores/index.ts`；命令面板接线 = `App.tsx` dispatch case + `commands.default.json` 目录项；窗格菜单接线 = `PaneTreeView.tsx` `runMenu` case + `menus.default.json` 菜单项
  - **数据面**: 存储,校验,桥接,消费
  - **视觉锚点**: `ledger:excalidraw 编辑入口`
  - **粒度**: 用户可见交付物

- [ ] 3.2 `[change=drawio-editing/3.2]` 新建 Drawio 图命令（命令面板 + 窗格菜单 + 无标题页签 + 首次另存为）
  - 用户可见结果：命令面板点「新建 Drawio 图」→ 出现无标题 Drawio 页签并直接进入可编辑画布；首次 ⌘S 走另存为落盘 `.drawio`；窗格菜单同入口；不占快捷键
  - 实现：`commands.default.json` 加 `new-drawio-file` 目录项；`menus.default.json` 的 `pane-header` 组加菜单项（action = `new-drawio-file`）；`src/lib/commands/builtins.ts` 注册执行体（种子最小 mxfile XML + `newTabWith(title, content, "drawio")`）；`App.tsx` 命令处理器表加 case；`PaneTreeView.runMenu` 加 case
  - e2e：命令面板点「新建 Drawio 图」→ 无标题页签 + 可编辑画布；⌘S → 另存为落盘 `.drawio`；窗格菜单同路径
  - **接线归属**：新增命令执行体由本票接进 `src/lib/commands/builtins.ts`；命令面板接线 = `App.tsx` dispatch case + `commands.default.json` 目录项；窗格菜单接线 = `PaneTreeView.tsx` `runMenu` case + `menus.default.json` 菜单项
  - **数据面**: 存储,校验,桥接,消费
  - **视觉锚点**: `ledger:excalidraw 编辑入口`
  - **粒度**: 用户可见交付物

## 4. 收口

- [ ] 4.1 `[change=drawio-editing/4.1]` 全链回归 + WKWebView 真机实测 + 离线探针 + 数据面 diff 机检
  - 用户可见结果：drawio 只读 → 编辑 → 保存 → 重开全链全绿；新建两命令全链全绿；`.vsdx` 打开全绿；真机 WKWebView editor 包体 / 内存 / 首帧有确认清单（标「需真机确认」）
  - 实现：扩展 `e2e/tauri/drawio-editing.spec.ts` 覆盖只读 / 编辑 / 保存 / 重开 / 新建 / vsdx；`.artifacts/drawio-editing/real-device-checklist.md`（标「需真机确认」）；`./scripts/cw-data-surface.sh diff drawio-editing` 通过；`openspec validate drawio-editing --strict` 通过
  - e2e：全链矩阵；真机清单逐项手点
  - **接线归属**：无新增导出
  - **数据面**: 回滚
  - **视觉锚点**: 无
  - **粒度**: integrate-verify
