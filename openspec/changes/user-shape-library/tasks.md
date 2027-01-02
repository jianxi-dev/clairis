# Tasks — user-shape-library

## 1. 用户图形库端到端交付（AI 工具 + drawio 合并热刷新 + 设置页入口）

- [x] 1.1 `[change=user-shape-library/1.1]` 实现用户级图形库数据面、AI 增删工具、drawio 合并与热刷新、设置页「图形库」管理入口
  - **做什么**: 新增 `src-tauri/src/shape_library.rs`（数据模型/上限/SVG 白名单校验/原子写/写前快照/恢复默认/恢复内置/恢复快照/内置品牌清单）、`src-tauri/src/commands/shape_library_cmd.rs`（load/add/remove/restore/pick_svg 命令）及 `resources/shape-library-builtins.json`；在 `ai_agent.rs` 注册 `shape_library_list/add/remove/restore` 工具；`DrawioEditor` 通过 `load_shape_library` 注入 boot 并监听图形库变更热刷新；`biaoyue.html` 合并用户库与隐藏内置品牌并局部重建两个 palette；新增 `ShapeLibrarySettings` 与 SettingsView「图形库」段；`useAiEntry` 写后派发刷新事件；补齐 e2e mock 与单测/e2e。
  - **为什么**: 用户要求图形库可由用户通过 AI 自行增补删减，并在设置页可管理；内置品牌可隐藏不可删除，用户库支持恢复默认。
  - **验收**: `shape_library_add` 添加合法 SVG 后 drawio 两个品牌栏出现自定义条目、label/id 可搜索；`shape_library_remove` 用户项消失、内置 id 从品牌栏隐藏（内置文件未改）；`shape_library_restore` 恢复内置/恢复默认/恢复快照；非法 SVG（script/onload/外链/超限）拒绝且文件不变；设置页可添加/删除/隐藏/恢复/恢复默认；AI 或设置变更后已打开编辑器热刷新且文档内容保留；`cargo test`、`tsc`、`vitest`、`e2e` 通过。
  - **数据面**: 规格,存储,校验,桥接,消费,回滚
  - **同批附带（对账第十二轮补充反馈）**: 内置品牌库 206→226（新增 20 个中国热门品牌/AI 工具）；修复 Orca 空图标（路径提取 bug）；版权来源限定 CC0/MIT；排序调整按用户要求暂缓。
