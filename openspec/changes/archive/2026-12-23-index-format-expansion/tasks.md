> 1 task = 1 ticket。本 change 为单票（#3133，父 change #3132 的 1.1 提取扩展）。数据面：无。

## 1. 索引提取扩展

- [x] 1.1 索引提取扩展：HTML/PPTX/Excalidraw/XMIND/PDF/MDPKG/ZIP 穿透。`extract.rs` 新增 `ExtractKind::{Html,Pptx,Excalidraw,Xmind,Pdf,Mdpkg,Zip}` 与 `detect_kind` 分支（含 `.html.bak`/`.htm.bak` 复合后缀）+ `extract_html`（dom_query 方案 B）/ `extract_pptx` / `extract_excalidraw` / `extract_xmind`（复用 xmind_viewer 标题树）/ `extract_pdf`（pdf-extract + catch_unwind + 64 MiB 上限）/ `extract_mdpkg`（manifest 校验 + 入口优先 + 穿透包内全部受支持文档）/ `extract_zip`（遍历全部条目、按内层文件名判定、穿透全部受支持内部文档 + 嵌套 zip 递归 ≤3 + tempfile 落盘 + 条目 ≤2000 / 单条目 ≤20 MiB / 总量 ≤50 MiB；零受支持 → Unsupported、全失败 → Corrupt、部分成功返回成功部分）+ 有界 helper；`scan::kind_of` / `search::kind_of_path` 对齐；更新既有 `.pdf` unsupported 夹具（extract/search/service/dataSources.test/e2e）；新增各格式 + zip 穿透/嵌套/mdpkg/xmind 提取与搜索命中单测。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: —｜接线归属: 无新增导出（extract.rs 内部 + detect_kind/scan::kind_of/search::kind_of_path 对齐）｜no-ui-impact
