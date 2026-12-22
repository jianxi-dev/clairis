# 任务 — viewer-open-performance

> 1 任务 = 1 票；票标题前缀 `[change=viewer-open-performance/<任务号>]`。
> 验收锚点：`openspec/changes/viewer-open-performance/anchors.md`（R-1..R-3，对应 spec delta A-20 / A-21 / A-22；原任务记作 A-14..A-16，因主规格 A-14..A-19 已占用而顺延）。
> 对账行：1→#1、2→#2/#6、3→#3、4→#4、5→#5、6→#7（spec issue #3035 `## 输入对账`）。
> 依赖：2.1 传输层（docx/pdf）与 2.2 模型瘦身（xlsx/pptx）无阻塞；3.1（上限 + 首屏优先）与 3.2（复用 Rust 表格信息）需先有 2.1 的 docx 字节到达路径；4.1 独立；1.1 基准脚本应先于 2.x/3.x 落地以产出优化前基线。
> 无数据面（见 design.md `## 数据面`）。

## 1. 基准与验收基建

- [x] 1.1 建立真实文件性能基准脚本（`.artifacts/perf-baseline/`）+ longtask/内存探针，产出优化前基线

## 2. 传输层

- [x] 2.1 docx/pdf 改 asset URL + fetch（ArrayBuffer），移除 base64 逐字节解码
- [x] 2.2 xlsx/pptx 模型 JSON 瘦身（样式 ID 引用 + 字段裁剪），JSON ≤ 文件字节 8 倍

## 3. docx 大文件

- [x] 3.1 Rust 单文件上限 16MB→64MB + 首屏优先渲染（可视区/前 N 页先渲染，滚动到再渲染后续）
- [x] 3.2 复用 Rust 结构层表格信息，去掉前端 `parseDocxTableInfo` 二次解析

## 4. HTML 外链

- [x] 4.1 外链 2s 超时降级 + srcdoc 先渲染（不改变脚本安全模型）

## 5. 回归与真机

- [x] 5.1 全格式回归 + WKWebView 真机首屏/内存验证
