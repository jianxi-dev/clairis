# Tasks — drawio-sidebar-navigation

## 1. 左侧图形栏：磁贴导航 + 吸顶搜索/三图标 + 旧版清理 + 品牌去重/补全

- [x] 1.1 `[change=drawio-sidebar-navigation/1.1]` 实现侧栏分类磁贴、吸顶搜索与三图标、按钮对比度、旧版/停用清理、分类补译、品牌库互补拆分与 WorkBuddy 等热门补充
  - **做什么**: `biaoyue.html` 新增分类磁贴视图与单分类瀑布展开/返回、吸顶搜索栏 + 折叠所有/展开所有/更多图形三图标（移除底栏）、搜索态切换；补 `nature/science` 等分类词；`MODERN_BRANDS` 拆为 logos/icons 互斥 237 品牌（去 Windows 重复、加 WorkBuddy 原创图标 + CodeBuddy/Replit/v0/NotebookLM/Framer/Arc/Zen Browser/Vivaldi/GitHub Actions/Jupyter/Kaggle）；过滤旧版/停用 entries/configuration 及 legacy 图形；`drawioTheme.ts` 注入 `--primary-text-color` 并让 `.gePrimaryBtn` 文字自适应；同步 builtins 资源/PROVENANCE；更新并新增 e2e。
  - **为什么**: 用户反馈 6 条：分类英文、跨库重复图形、缺 WorkBuddy 等热门、旧版停用未清理、搜索不吸顶/缺三图标/底栏多余、按钮文字对比度差、瀑布分类难找。
  - **验收**: 标识分类全中文；网页徽标/网页图标无重复品牌（各 237 品牌互补，Windows 移除，WorkBuddy 等存在）；旧版/停用分类与 legacy 图形不显示；搜索栏滚动后保持可见且可搜索、右侧三图标动作正确、底部更多图形不存在；浅/深主题更多结果/更多图形文字对比度达标；默认 2 列分类磁贴，点击展开对应分类瀑布并可返回分类；e2e/vitest/tsc/openspec 通过。
  - **数据面**: 规格,存储,校验,桥接,消费,回滚
