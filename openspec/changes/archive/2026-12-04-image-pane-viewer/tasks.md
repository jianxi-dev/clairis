# 任务

## 1. 删除弹层与探针（prefactor）

- [x] 1.1 移除 `imageToolbar.ts` 的 maximize 模块与导出、`src/lib/imageMaximize.ts`、#2096 探针与 `scripts/measure-image-zoom-stress.mjs`
- [x] 1.2 移除预览/编辑态双击打开查看层入口；删除仅测浮层的 e2e/单测，保留编辑态内联工具条用例
- [x] 1.3 四件套门禁全绿（tsc/eslint/vitest/相关 Playwright）

## 2. 窗格内查看器

- [x] 2.1 `ImagePreview` 实现基准宽、缩放、旋转、复位、双向滚动与 ⌘±0
- [x] 2.2 顶部居中浮层控制条（6 控件、默认淡出/hover 0.9/条上 1.0、设计系统锚点）
- [x] 2.3 e2e：默认 960/窄窗格、缩放、双击复位、旋转、无弹层、内联双击无动作、右键菜单
- [ ] 2.4 真机确认（WKWebView 捏合/滚动/旋转/显隐）——待维护者复核

## 3. 收尾

- [x] 3.1 归档 change、更新 `docs/delivery/requirements-status.md`、关闭 #2096、`decisions.md` 追加控制条裁决
