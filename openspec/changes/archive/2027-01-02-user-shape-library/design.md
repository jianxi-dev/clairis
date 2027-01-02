# Design — 用户图形库（user-shape-library）

## 上下文与目标

当前品牌图形库（206 个内置品牌、两套 palette）编译在 `public/viewers/drawio/editor/biaoyue.html` 与 `resources/brands|brand-icons` 中。目标是在不修改打包内置资产的前提下，引入用户级可增删图形库，并让 AI 工具与设置页都能管理它，drawio 编辑器实时可见。

## 决策

### D1 用户数据格式与落点

`<app_config>/user/shape-library.json`：

```json
{
  "schemaVersion": 1,
  "items": [
    { "id": "my-icon", "label": "我的图标", "palettes": ["logos", "icons"], "svg": "<svg ...>...</svg>" }
  ],
  "hiddenBuiltins": ["wechat"]
}
```

- 自定义图形内联保存 SVG（避免文件引用与路径暴露，单文件即可原子写/快照/备份）。
- 与 `user/settings.json`、`surfaces` 用户覆盖独立；不改打包 `resources/brands*` 与 `scratchpad`。
- 文件损坏/版本不支持/单条非法：加载降级为空库或过滤该条并给 `warnings`，不覆盖原文件；下次写入前先快照。

### D2 安全校验与上限

- SVG 必须为 UTF-8 XML，根元素 `<svg>`；只允许白名单标签（`svg/g/path/rect/circle/ellipse/line/polyline/polygon/defs/linearGradient/radialGradient/stop/clipPath/mask/use/title/desc/symbol/text/tspan/pattern/filter/feGaussianBlur/feOffset/feBlend/feColorMatrix`）。
- 禁止 `script`/`foreignObject`/`iframe`/`object`/`embed`/`image`/`a`/`style` 标签，禁止 DOCTYPE/实体、处理指令（XML 声明除外）；禁止 `on*` 事件属性；`href`/`xlink:href` 仅允许 `#...` 内部引用；属性值禁止 `javascript:` / `vbscript:` / `data:` / `expression(` / `@import` / `url(`（`url(#...)` 除外）。
- 限制：单个 SVG ≤ 48KB、最多 200 个自定义项、单图形 label 1–40 字符、id 匹配 `^[a-z0-9][a-z0-9-]{0,39}$` 且不得与内置品牌 id 冲突；序列化后的清单 ≤ 2MB；元素数 ≤ 2000、嵌套深度 ≤ 32。
- `palettes` 非空子集 `["logos","icons"]`；`hiddenBuiltins` 只接受内置品牌 id（来自 `resources/shape-library-builtins.json`）。

### D3 AI 工具边界

- 新增 `shape_library_list`（只读）、`shape_library_add`（upsert 用户图形）、`shape_library_remove`（删用户项；若为内置 id 则加入 `hiddenBuiltins`）、`shape_library_restore`（`id` 恢复单个内置；省略 id 清空用户库；`snapshot` 从快照恢复）。
- 全部参数为 JSON 字段（id/label/palettes/svg/snapshot），**不接受路径**；写入遵循「先校验 → 先快照 → 原子写」；错误返回结构化 `tool_err`（validation/unknown id/limit）。
- 不新增前端写工具确认卡；沿用现有 AI 工具权限模型；写后 `useAiEntry` 通知图形库事件刷新 DrawioEditor。

### D4 drawio 合并与热刷新

- `DrawioEditor` 进入编辑态前通过 `load_shape_library` 读取用户库；boot 消息携带 `shapeLibrary`；后续监听窗口事件 `biaoyue:shape-library-changed` 重新读取并通过 `drawio:editor:shape-library` 发送给 iframe。
- `biaoyue.html` 构建 `网页徽标`/`网页图标` palette 时：内置品牌按 `hiddenBuiltins` 过滤；自定义项按 `palettes` 过滤并以 `data:image/svg+xml;base64,...` 作为 `image` 样式；用户条目加入标签跳过集合（沿用 `MODERN_BRAND_LABELS` 的跳过逻辑），保留搜索关键字（label + id）。
- 热更新时重建 `weblogos` / `webicons` 两个 palette（移除旧节点并重新调用 `addWebLogosPalette` / `addWebIconsPalette`，保留显示/展开态），不动文档内容与其它 palette。
- 默认无用户库（文件不存在）时行为与当前 206 品牌完全一致。

### D5 设置页入口

- SettingsView 新增「图形库」导航段，渲染 `ShapeLibrarySettings`：
  - 摘要：自定义 N 个 / 隐藏内置 M 个；
  - 自定义图形列表：预览、label、id、显示位置标签、删除；
  - 添加表单：选择 SVG 文件（Tauri dialog，Rust 读取返回 fileName+svg）、名称、ID、显示位置复选（网页徽标/网页图标），提交调用 `add_shape_library_item`；
  - 内置品牌管理：搜索框 + 列表（label/id + 隐藏/恢复按钮）；
  - 恢复默认按钮（清空自定义与隐藏，先快照）；错误/成功以文本提示，不弹系统提示框。
- 前端通过 `src/lib/shapeLibrary.ts` 统一调用命令并派发 `biaoyue:shape-library-changed` 事件。

### D6 回滚与快照

- 每次写前把当前 `user/shape-library.json` 复制到 `snapshots/shape-library/<UTC 时间戳>.json`，最多保留 10 份；`shape_library_restore` 可传 `snapshot` 恢复（恢复前再次快照当前状态）；恢复默认同样先快照；文件不存在时不写空快照。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design:D2 | — | 用户图形库字段/上限/SVG 白名单以本设计 D1/D2 为准 |
| 存储 | src-tauri/src/shape_library.rs | shape_library_path | 用户数据写 `<app_config>/user/shape-library.json`，内置品牌资产只读不改 |
| 校验 | src-tauri/src/shape_library.rs | validate_svg | 非法 SVG/ID/label/palettes/未知内置 id/超限拒绝且零写入 |
| 桥接 | src/components/Content/DrawioEditor.tsx | loadShapeLibrary | 宿主加载用户库并注入编辑 iframe；监听图形库变更事件热刷新 |
| 消费 | public/viewers/drawio/editor/biaoyue.html | applyShapeLibrary | 两套品牌 palette 合并用户库并过滤 hiddenBuiltins |
| 回滚 | src-tauri/src/shape_library.rs | restore_shape_library | 写前快照保留 10 份，可恢复默认/单内置/指定快照 |

## 风险与非目标

- 不物理删除安装包内置品牌/内置 stencil；自定义仅支持 SVG 品牌型图形，不实现任意 drawio stencil 导入。
- 不引入远程 URL、位图、字体或脚本；不改变 AI 权限/路径边界。
- 热刷新只重建两个品牌 palette；其它 sidebar palette、当前文档编辑状态不受影响。

### D7 内置品牌内容补充与版权口径

- 内置品牌库从 206 扩充到 226：新增 20 个中国/中美热门品牌与 AI 工具（携程、搜狗、月之暗面、魔搭社区、大疆、影石、OPPO、vivo、一加、魅族、联想、荣耀、米哈游、速卖通、Ant Design、Dify、扣子、LM Studio、n8n、vLLM），资源由 simple-icons（CC0）生成徽标/透明图标两套资产，`shape-library-builtins.json` 同步。
- 修复 Orca 图标：`logo.svg` 路径提取误用了 `id="path1"` 中的 `d="path1"`，导致图形为空；重新提取真实 `d` 并生成两套资产。
- 版权/商用口径：仅收录 CC0/MIT 等明确许可来源（simple-icons CC0；Pi `earendil-works/pi` MIT；Orca `stablyai/orca` MIT），许可不明或限制商用的图标不收录；品牌商标归权利人所有。
- 排序调整：用户要求暂停，本 change 不改变品牌显示排序（保持现有顺序，新增项追加）。
