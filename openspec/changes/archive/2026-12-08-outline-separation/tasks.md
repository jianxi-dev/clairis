# 任务 — outline-separation

> 1 任务 = 1 票；本 change 由 1 张票实施（单条用户反馈，单文件视觉微调）。
> **数据面**: 无（不触及配置字段 / 主题 / 图标注册表 / 菜单 / 轮盘 / 开关；仅消费既有 `--app-border-strong` 与 `--app-text-3` 令牌）。

## 1. 视觉微调与证据

- [ ] 1.1 大纲浮层边框加深与内容色阶降级：`src/styles/editor.css` 浮层未钉住态改 `1px solid var(--app-border-strong)`；钉住态由 `--app-border` 改 `--app-border-strong`；按钮钉住态边框同步；条目 `.biaoyue-outline-item` 默认 `color: var(--app-text-3)`（悬停 / 当前项 `--app-text` 既有规则不动）；`docs/design/system/decisions.md` 追加台账一行。
- [ ] 1.2 新增 `e2e/outline-separation.spec.ts`：computed-style 断言（浮层 border-width 1px 且 border-color = `--app-border-strong` 解析值且 ≠ 背景色；未钉住 / 钉住两态；条目 color = `--app-text-3` 且 ≠ `--app-text`；悬停 / 当前项 color = `--app-text`；`--shadow-panel` 不变），证据落 `.artifacts/<ticket>/` 且 state-coverage ≥4 态。
- [ ] 1.3 更新既有 `e2e/outline-border.spec.ts` / `e2e/outline-elevation-2233.spec.ts` 中「未钉住 0px」断言为新语义（1px `--app-border-strong`），不弱化其他断言；px 栅栏（`node scripts/check-px.mjs`）总量保持 1032/1032；CSS manifest 检查通过；tsc / eslint / vitest 全绿。
