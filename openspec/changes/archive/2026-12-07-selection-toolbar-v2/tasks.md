## 1. 默认胶囊 + 数据面

- [x] 1.1 `[change=selection-toolbar-v2/1.1]` 默认工具条改胶囊
  - 用户可见：编辑态选中文字默认出现胶囊（非轮盘）；设置里仍可切回轮盘
  - 改动：`src/types/index.ts` `selectionToolbar` 默认、`SettingsView.tsx` 兜底 `?? "capsule"`、`floating-toolbar.ts` 判据
  - 验证：单测默认值；e2e 选中文字出现胶囊

- [x] 1.2 `[change=selection-toolbar-v2/1.2]` DS-7 胶囊面扩为 v2 两层项集
  - 用户可见：胶囊按上层/下层渲染默认按钮集
  - 改动：`src/lib/dataSurfaces/store.ts` `getCapsuleItems()` 默认集 + `row` 字段；默认 JSON 面
  - 验证：单测默认集含两层项；`cw-data-surface.sh` 六栏齐全

## 2. 胶囊组件

- [x] 2.1 `[change=selection-toolbar-v2/2.1]` 两层布局
  - 用户可见：胶囊上下两行按钮
  - 改动：`capsule-toolbar.ts` 单行→两行；`src/styles/*` 胶囊样式（`--radius-full`/`--shadow-panel`/图标档）
  - 验证：e2e 断言两行 DOM；视觉截图

- [x] 2.2 `[change=selection-toolbar-v2/2.2]` 图标状态化
  - 用户可见：B/I/U/S/代码/链接/颜色/对齐/转换 按钮反映选区状态（激活态）
  - 改动：`floating-toolbar.ts` 探测 marks/块状态 → 传入 capsule；`capsule-toolbar.ts` `is-active`
  - 验证：e2e 选中粗体文本 → B 激活；混合态定义

## 3. 二级面板

- [x] 3.1 `[change=selection-toolbar-v2/3.1]` 下划线面板（附图）
  - 用户可见：颜色行（默认+8 色）、线型行（实线/虚线/点线/波浪）、恢复默认（行下横条）
  - 改动：`capsule-toolbar.ts` 面板；`floating-toolbar.ts` 应用 `text-decoration-style`/`-color`；受控行内序列化扩展；预览/导出同步渲染
  - 验证：单测序列化；e2e 选线型后源码与预览一致

- [x] 3.2 `[change=selection-toolbar-v2/3.2]` 颜色面板
  - 用户可见：字体色/背景色/恢复默认/复用 `FONT_COLORS`/`BACKGROUND_COLORS`
  - 改动：复用 `colorAction`；`capsule-toolbar.ts` 面板
  - 验证：e2e 选色写回 `mdb-color-*`/`mdb-bg-*`；恢复默认清除

- [x] 3.3 `[change=selection-toolbar-v2/3.3]` 对齐面板
  - 用户可见：左/中/右/两端对齐/分散对齐 + 增加/减少缩进
  - 改动：新增 justify/distribute 动作（受控序列化/预览）；复用 indent-in/out
  - 验证：e2e 各对齐源码+预览一致；缩进两级

## 4. 动作补全

- [x] 4.1 `[change=selection-toolbar-v2/4.1]` 新增动作：粘贴
  - 用户可见：胶囊「粘贴」把剪贴板纯文本写入选区
  - 改动：`floating-toolbar.ts` paste（Tauri 剪贴板读 + 受控行内）
  - 验证：单测；e2e 粘贴纯文本

- [x] 4.2 `[change=selection-toolbar-v2/4.2]` 复制/剪切/格式刷/AI/转换 复用校验
  - 用户可见：上层复制、AI（改写/翻译/润色）、转换；下层剪切、格式刷 均可用
  - 改动：复用 `history-copy/cut`、`painterState`、`ai-*`、convert 组
  - 验证：e2e 冒烟各按钮

## 5. 表格复用

- [x] 5.1 `[change=selection-toolbar-v2/5.1]` 表格单元格工具条复用胶囊
  - 用户可见：表格单元格选中文字出现同一胶囊按钮集/面板，作用于单元格选区
  - 改动：`table.ts` 挂 `createCapsuleToolbar`，动作作用域改 `contenteditable` 选区 + `cellDomToMarkdown` 序列化
  - 验证：e2e 单元格内加粗/颜色/对齐写回；真机验收（WKWebView）

## 6. 收口

- [x] 6.1 `[change=selection-toolbar-v2/6.1]` 全量验证
  - `npx tsc --noEmit`、`bash scripts/css-manifest-check.sh`、`npx vitest run`、相关 e2e、`bash scripts/verify.sh`、真机手点
  - 视觉数值核对 `docs/design/system/spec.md`；单点裁决落 `docs/design/system/decisions.md`
