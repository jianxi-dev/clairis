> 垂直切片（QG-7）：每票做完用户能看到点东西（prefactor 票为依赖审计 / 夹具 / 结构层，单独成条、标 no-ui-impact）。每行 `｜` 后为票面元数据（数据面 / 粒度 / 视觉锚点 / 接线归属），供 to-tickets 继承（C8/C10 机检）。
> 1 task = 1 ticket。数据面字段按 `openspec/config.yaml` tasks 规则声明本票负责的落点；本 change 数据面机检 SKIP（`cw-data-surface.sh new` 未命中信号），全部为「无」。

## 1. 依赖审计与夹具（prefactor）

- [ ] 1.1 渲染依赖审计：`docx-preview` 与 drawio `viewer.min.js` 过 `docs/delivery/format-viewers-dependency-audit.md` 四栏审计（license / 版本 / sha256 / 运行时资源 + 离线渲染判定门），审计行落档；审计未过前渲染票不得合并。｜数据面: 无｜粒度: 用户可见交付物（文档）｜视觉锚点: —｜接线归属: 无新增导出｜no-ui-impact
- [ ] 1.2 三格式合成夹具：`e2e/fixtures/viewers/` 新增 docx（多级编号 / 表格 / 合并单元格 / 本地嵌入图 / 页眉页脚 / 字号段距差异）、xlsx（§3.1 样式矩阵逐项 + 列宽 / 行高 / 合并 / 隐藏 / 冻结 / 公式缓存值 + 损坏样本）、drawio（多页 / 压缩 diagram / 官方 shape / 拐点正交边 / 损坏样本）；Rust 单测与 e2e 共用。｜数据面: 无｜粒度: 用户可见交付物（测试资产）｜视觉锚点: —｜接线归属: 无新增导出｜no-ui-impact

## 2. DOCX 保真

- [ ] 2.1 DOCX Rust 结构锚点：`docx_viewer.rs` 新增解析 `word/document.xml` 顶层元素（段落 / 标题 / 表格 / 列表，含合并单元格 span），产出结构单元 + 稳定 `blockKey`（标题路径 + 块序 + 原文 hash）；新增只读 Tauri 命令（ACL 登记）；同文档重复解析 blockKey 逐块一致。｜数据面: 无｜粒度: 用户可见交付物（结构层）｜视觉锚点: —｜接线归属: 2.3（`DocxViewer.tsx` 消费结构单元命令）｜Blocked by: 1.2
- [ ] 2.2 DOCX citation spike（硬门槛，先行）：docx-preview 生成 DOM 后按「标题路径 + 段落序号」匹配 blockKey 并打 `data-biaoyue-anchor`；夹具验证表格 / 列表 / 合并单元格三类形态；原始输出（红→绿）落 `.artifacts/`；未过 → 记录降级判定（DOCX 降级为仅读取 / 选中提取，不阻塞 3.x / 4.x）。｜数据面: 无｜粒度: 用户可见交付物（验证）｜视觉锚点: —｜接线归属: 探针独立（无应用接线）；结论决定 2.3 的验收路径｜no-ui-impact｜Blocked by: 1.1, 1.2, 2.1
- [ ] 2.3 DOCX 视觉层：`DocxViewer.tsx` 引入 `docx-preview` 独立容器渲染（DOMPurify 净化、禁 altChunk / 远程图片 / 字体 / 样式 / 链接外发）；本地嵌入图经受控通路显示；编号恢复（`•/1./1.1`）、字号段距、表格样式、页眉页脚可读；spike 通过时在 DOM 打 `data-biaoyue-anchor`（未过走降级路径）；e2e：打开→渲染→损坏→不可保存。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§阅读排版｜接线归属: 无新增导出（改 `DocxViewer.tsx` + `viewers.css`）｜Blocked by: 1.1, 1.2, 2.1, 2.2

## 3. XLSX 保真

- [ ] 3.1 XLSX Rust 模型扩展：`xlsx_viewer.rs` 按 §3.1 扩展——`styles.xml`（字体名称/字号/粗斜/颜色、填充、边框、水平/垂直对齐、wrap、旋转 0/90、数字格式内置+常见日期时间）+ 列宽 / 行高 / 合并 range / 隐藏行列 / 冻结窗格 / sheet 顺序名称 / 公式缓存值；日期序列号换算（`46336→2026-11-10`）；公式不重算。｜数据面: 无｜粒度: 用户可见交付物（结构层）｜视觉锚点: —｜接线归属: 3.2（`XlsxViewer.tsx` 消费扩展模型）｜Blocked by: 1.2
- [ ] 3.2 XLSX 虚拟网格：`XlsxViewer.tsx` 重写为虚拟网格（虚拟滚动优先：可视区间 + 缓冲渲染，分块流式供数、释放旧区间，后台解析可取消）；列宽按原文件渲染（宽表横向滚动）、合并 / 冻结常驻 / 隐藏不渲染 / 数字格式显示值；契约上限（~256 行/块、~100k 区间、~750ms 等待）超限 fail-closed 整体失败 + 聚合告警；e2e：打开→渲染→损坏→不可保存。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§阅读排版｜接线归属: 无新增导出（改 `XlsxViewer.tsx` + `viewers.css`）｜Blocked by: 1.2, 3.1

## 4. DRAWIO 保真

- [ ] 4.1 DRAWIO Rust 多页解码：`drawio_viewer.rs` 解码 `<diagrams>` 多页（含压缩 diagram 的 base64+deflate），产出页清单（页名 / 页 id / cell 结构）；新增只读 Tauri 命令（ACL 登记）；压缩页解码出 cell 结构不丢页。｜数据面: 无｜粒度: 用户可见交付物（结构层）｜视觉锚点: —｜接线归属: 4.2（`DrawioViewer.tsx` 消费页清单命令）｜Blocked by: 1.2
- [ ] 4.2 DRAWIO 官方 viewer：本地打包 `viewer.min.js`（离线判定门），`DrawioViewer.tsx` 改为 sandbox iframe 渲染（postMessage 传数据、净化、外链阻断），替换自研 SVG；页面切换 / 适应画布 / 缩放；不支持 stencil 显式告警；e2e：打开→渲染→损坏→不可保存。｜数据面: 无｜粒度: 用户可见交付物｜视觉锚点: design-system:§阅读排版｜接线归属: 无新增导出（改 `DrawioViewer.tsx` + `ContentArea.tsx` 传参 + `viewers.css`）｜Blocked by: 1.1, 1.2, 4.1

## 5. e2e 汇总与真机确认

- [ ] 5.1 三格式 e2e 四态汇验：docx / xlsx / drawio 各覆盖「打开 → 渲染 → 损坏 → 不可保存」（mock 桥 + 夹具），断言计算样式 / 几何 / 文本（编号字形、列宽像素、日期 `46336→2026-11-10`、页切换画布变化、远程请求 0），元素存在型断言数 = 0；交付说明标注「需真机确认」（WKWebView 字体度量 / sandbox 行为）。｜数据面: 无｜粒度: 用户可见交付物（测试）｜视觉锚点: —｜接线归属: 无新增导出｜Blocked by: 2.3, 3.2, 4.2
