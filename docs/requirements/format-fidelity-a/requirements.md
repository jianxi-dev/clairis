# requirements.md — format-fidelity-a

> 需求定义面见 spec issue [#2787](https://github.com/jianxi-dev/clairis/issues/2787)。四要素映射，供 OpenSpec proposal 输入。

## What（做什么）

1. **DOCX L2 保真**：视觉层引入 `docx-preview`（独立容器、DOMPurify 净化、禁 altChunk / 远程资源）+ Rust 结构锚点（blockKey）；citation DOM 对齐 spike 先行（硬门槛，失败降级为仅读取 / 选中提取）。
2. **XLSX 样式矩阵**：Rust 模型扩展到 §3.1 全项（styles.xml 字体 / 填充 / 边框 / 对齐 / wrap / 旋转 / 数字格式 + 列宽 / 行高 / 合并 / 隐藏 / 冻结 / 公式缓存值）+ 前端虚拟网格（有界视口）。
3. **DRAWIO 官方 viewer**：本地打包 `viewer.min.js`，sandbox iframe 离线渲染，多页解码 / 页面切换 / 缩放。
4. **夹具与一致性制品**：三格式共用夹具 + L2 子集一致性制品（哈希锁定）。

## Why（为什么）

用户拿到的「能看」离「看得懂」差一层：docx 无编号 / 样式 / 图片，xlsx 无列宽 / 合并 / 数字格式，drawio 大量 shape 失真。定稿方案把这三格式列为高频痛点（外部证据：Word/Excel 支持不足会让用户离开；结构感知解析是 RAG 质量主导因素）。基座（change #1）已把样式隔离 / 受控通路 / 依赖审计规铺好，本 change 在其上推保真。

## Scope（范围）

- DOCX：视觉层（docx-preview）+ 结构锚点 + citation spike（门槛）。图片显示限本地嵌入图。
- XLSX：Rust styles.xml 模型 + 虚拟网格渲染。
- DRAWIO：官方 viewer 沙箱 + 多页。
- 三格式共用夹具与一致性制品（哈希锁定）。
- 依赖审计：三个新依赖先过 #2771 审计规。

## Non-goals（明确不做）

- PPTX 子集渲染器与 EXCALIDRAW 官方导出（归 `format-fidelity-b`）。
- 编辑 / 存回原文件；公式引擎重算；宏执行。
- 透视表 / 条件格式全量 / 数据验证 / 切片器 / 图表 / 图片外链 / 跨簿引用 / 打印分页精确还原。
- 高保真转换包（LibreOffice headless）——另立 change/ADR。
- 数据源管理 / 索引 / 搜索（`data-sources-local-index`）。
