# 需求输入包 — surface-migration-batch2-v1

## 来源可追溯

- 实施计划：`docs/delivery/plans/malleability-delivery-plan.md` §3 M3/M4/M5、§4 序 4。
- spec issue：#1780（含 `## 输入对账` 8 条 + 确认行）。
- 维护者确认：2026-11-29「M4 范围，全做；其他默认」。

## 空白显式化

- 无 `open-question`：`propertyBar.newDocVisible` 是否迁面已明确暂缓（与 P-2 配置键冲突，另开票）；其余默认由对账表 ★ 给出并经确认。
- 明确不做：设置页改键录制 UI、新增键位条目、M6/M7/Q5、#897。

## 一手证据

- 键位注册表 67 条：`src/lib/shortcuts.ts:68-541`；显示消费 `ShortcutOverlay.tsx`、`SettingsView.tsx`、`menu-shortcuts.ts`。
- 实际派发：`src/App.tsx:587-984`（App 层）；`src/components/GridView.tsx:354-500`（j/k/h/l/Home/End/PageUp/PageDown/Enter/⌘1–9）；`src/components/Content/VideoPlayer.tsx:1155-1195`（Artplayer `hotkey.add`）；`src/components/Content/SuggestMenu.tsx:82`、`SearchReplacePanel.tsx:608`、`DocPropertyBar.tsx:1999`（局部 ⌘1–9）。
- 命令目录 42 条：`src-tauri/src/resources/commands.default.json`；缺 `open-file / save-file / new-tab / close-tab / toggle-*` 等 App 级命令。
- 导出子菜单 6 项：`src-tauri/src/resources/menus.default.json`（`export-submenu`）；校验 `src-tauri/src/surfaces.rs:520-530`（`menu_action_allowed`）。
- 新建默认：`src/stores/index.ts:918` → `newDocFrontmatter()`（`src/lib/frontmatter.ts:213-216`，输出 `title/created/updated`）。
- 现有门禁段：`scripts/verify.sh` 3c/3d/3e（token/interaction/icon），无 surface-constants 段。

## 冲突显式

1. **C-4 vs 现状**：`openspec/specs/file-management/spec.md` C-4 要求新建初始内容为空字符串；现状写最小 frontmatter。裁决：以现状为准，C-4 增 MODIFIED，默认写最小 frontmatter、不写正文问候语。
2. **计划 export-menu 面 vs DS-5**：DS-5 明定 `menus` 覆盖导出子菜单；新建 `export-menu` 面会形成双真相。裁决：复用 `menus`，只补证明与拒绝用例。
3. **计划「替代 newDocVisible」vs P-2**：`newDocVisible` 是 `propertyBar` 配置键，P-2 明定全局设置。裁决：暂缓迁面，保留原键。
4. **计划 M3 文件名单过时**：`slots.ts` / `paneHeaderMenu.ts` 已无常量。裁决：按真实存量重定扫描名单与基线。
5. **M4 范围**：原建议仅 App 层；维护者裁定全做（67 条全部可重映射）。

## 验收锚点

见 `openspec/changes/surface-migration-batch2-v1/anchors.md`：A-1.1…A-5.2（exact / state-machine / perceptual），来源为计划条款、规格条款与本次实测行号。
