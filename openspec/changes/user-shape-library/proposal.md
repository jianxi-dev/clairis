# Why

`网页徽标` / `网页图标` 与 drawio 图形库目前全部是打包静态资产：用户无法把公司/团队/个人图标放进图形库，也无法隐藏用不到的内置品牌；AI 只能改配置，不能像用户期望的那样"自行增补删减图形库"。用户明确要求按 change 流程补齐这一能力。

# What Changes

- **用户图形库数据面**：`<app_config>/user/shape-library.json` 保存自定义图形（id / label / palettes / svg）与隐藏的内置品牌 id（`hiddenBuiltins`）；写前快照到 `snapshots/shape-library/`（保留 10 份）+ 原子写；损坏/非法条目降级加载并给告警。
- **AI 工具**：新增 `shape_library_list` / `shape_library_add` / `shape_library_remove` / `shape_library_restore`，支持列出用户图形与可隐藏内置品牌、添加/更新自定义 SVG、删除自定义项或隐藏内置品牌、恢复内置/恢复默认/恢复快照；工具不接受任何文件路径参数；SVG 白名单校验与体积上限（48KB / 项、200 项、2MB 总文件）。
- **drawio 消费**：`biaoyue.html` 将用户库合并进 `网页徽标` / `网页图标` 两套 palette；`hiddenBuiltins` 过滤内置品牌；用户 SVG 以 data URL 注入；用户标签不二次翻译；AI/设置页改动后通过宿主消息热刷新两个 palette（不丢编辑文档）。
- **内置品牌内容补充**：内置品牌库 206 → 226，新增 20 个中国热门品牌/AI 工具（携程、搜狗、月之暗面、魔搭社区、大疆、影石、OPPO、vivo、一加、魅族、联想、荣耀、米哈游、速卖通、Ant Design、Dify、扣子、LM Studio、n8n、vLLM）；修复 Orca 图标提取路径为空（`d="path1"` bug）；仅收录 CC0/MIT 等明确可商用来源图标；排序调整按用户要求暂缓（本 change 不改全局排序）。
：新增设置段，支持上传 SVG 添加自定义图形（选择文件、名称、ID、显示位置）、删除自定义图形、隐藏/恢复内置品牌（可搜索）、恢复默认；改动即时持久化并通知已打开的 drawio 编辑器。

# Capabilities

## ADDED Requirements

- `reading`：新增「用户图形库（AI 可增删）」——用户级自定义图形与内置品牌隐藏规则、AI 工具、drawio 图形库合并与热刷新、设置页管理入口的验收要求。

# Impact

- 后端：新增 `src-tauri/src/shape_library.rs`、`src-tauri/src/commands/shape_library_cmd.rs`，注册命令与 4 个 AI 工具；新增内置品牌清单资源 `resources/shape-library-builtins.json`。
- 前端：`src/lib/shapeLibrary.ts`、`src/components/Settings/ShapeLibrarySettings.tsx`、`src/components/SettingsView.tsx`、`src/components/Content/DrawioEditor.tsx`、`src/hooks/useAiEntry.ts`（写后事件）、`src/hooks/useConfig.ts`（写工具集合）。
- 静态编辑页：`public/viewers/drawio/editor/biaoyue.html`（用户库合并/隐藏/刷新）。
- 测试：`src-tauri` 单测、`src/__tests__/**`、`e2e/tauri/drawio-editing.spec.ts` / 设置页 e2e。
- 数据面：新增 `user/shape-library.json` 用户数据与 `snapshots/shape-library/` 回滚快照；内置资产不参与写入。
