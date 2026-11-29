# 需求四要素 — surface-migration-batch2-v1

来源：`docs/delivery/plans/malleability-delivery-plan.md` §3 M3/M4/M5 与 §4 序 4；维护者 2026-11-29 确认「M4 范围全做，其他默认」。spec issue：#1780。

## What（要做什么）

把 B4 三件事落成可验收的交付：

1. **M4 键位面**：`keybindings` 数据面承载 62 条默认键位，全部可重映射；App、网格、媒体播放器、局部上下文四类派发统一读面。加载时校验命令 id / 键冲突 / 三修饰键；原子替换 + 回读比对，半生效整体回滚。
2. **M3 反向棘轮**：新增 `check-surface-constants` 门禁，数据面消费端不得再声明默认菜单/工具条项常量；存量进基线只减不增；接入 `verify.sh`。
3. **M5 导出与新建默认**：导出子菜单沿用 `menus` 面并证明「改文件立即生效 + 未知命令拒绝」；新建默认迁 `new-doc` 面（文件名模式 + 初始模板，默认最小 frontmatter），C-4 增 MODIFIED。

## Why（为什么现在做）

- 键位「显示」与「行为」是两套真相：`SHORTCUTS` 62 条只是显示元数据，实际派发散在 App.tsx 约 30 条 if 分支、GridView、Artplayer hotkey 与局部上下文。AI 改键位只能改显示，改不动行为。
- 半生效风险真实存在：播放器热键逐条 `hotkey.add`、网格与 App 各有一套匹配逻辑；没有原子替换 + 回读，一条坏键位会留下「一半新一半旧」。
- 数据面旁仍会长出代码常量：D2/D3 迁移后 `slots.ts`、`paneHeaderMenu.ts` 已清空常量，但没有门禁阻止下一次回潮。
- 导出菜单已在 `menus` 面，却缺「改文件立即生效」的证据；新建文档实际写最小 frontmatter，与 C-4 的空字符串条款不符，需要在本 change 裁决并同步规格。

## Scope（范围）

**在内**

- `resources/keybindings.default.json` + `SurfaceShape::Keybinding`（Rust 登记 / 校验 / 告警）+ 前端解析器与四类消费端接线。
- 键位冲突检测（同 scope+context）、三修饰键拒绝、原子替换与回读回滚。
- `scripts/check-surface-constants.mjs` + `scripts/surface-constants-baseline.json` + `verify.sh` 3f 段 + fixture 注入用例。
- 导出子菜单「改文件立即生效」「未知命令过滤」e2e（复用 `menus`）。
- `resources/new-doc.default.json` + `SurfaceShape::NewDoc` + 新建流程接线（文件名模式、模板内容）。
- 规格 delta：`data-surfaces`（新增键位面 / 新建默认面 / 反棘轮）、`navigation`（键位文件化与重映射约束）、`file-management`（C-4 修订）。
- 一致性制品：`anchors.md` + `conformance.json` + `conformance.lock`。

**不在内（Non-goals）**

- 不做 M6 插件 manifest v2、M7 loader 元数据、Q5 px 专项。
- 不新增键位条目（只迁移既有 62 条）；不改默认键位组合；不加设置页「点击录制改键」UI。
- 不迁移 `propertyBar.newDocVisible`（与 P-2 配置键冲突，另开票）。
- 不处理历史票 `editor-surface-batch20`（#897）。
- 不改媒体播放器交互语义、网格几何算法、局部菜单结构。

## 验收锚点来源

`openspec/changes/surface-migration-batch2-v1/anchors.md`（R-1…R-5）与 `conformance.json`；一手证据见 `input-package.md`（代码行号、规格条款与实测数字）。
