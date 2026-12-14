## ADDED Requirements

### Requirement: xlsx 只读查看

应用 SHALL 支持**只读**打开 `.xlsx`（OOXML Excel 表格）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 xlsx。打开 SHALL 经「检测 → 受限解包 → 解析受控表格节点 → 只读渲染」四步，全程零执行。

#### Scenario: 扩展名与 magic 与结构三条件检测

- **WHEN** 用户打开一个扩展名为 `.xlsx` 但不含 `xl/workbook.xml` 的 ZIP
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 Excel 表格」，SHALL NOT 出现正文

#### Scenario: 受限解包超限整体失败

- **WHEN** 用户打开一个超过条目数 / 单文件 / 总字节上限的 xlsx
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控表格节点解析

- **WHEN** 用户打开一个含多 sheet / 共享字符串 / 数值 / 内联字符串单元格的 `.xlsx`
- **THEN** 解析产物 SHALL 为受控表格节点（sheet 名 + 行 / 单元格格值），SHALL NOT 含任意 XML 透传，未知元素被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.xlsx` 并尝试切换编辑 / 源码模式或触发保存 / 自动保存
- **THEN** 页签 SHALL 保持只读视图，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

#### Scenario: 零执行与宏拒绝

- **WHEN** 用户打开一个含宏（`.xlsm` 或 `vbaProject.bin`）或外链图片引用的 xlsx
- **THEN** 宏部分 SHALL NOT 被执行且出现聚合告警，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.xlsx`，或把 `.xlsx` 拖入窗口
- **THEN** 页面 SHALL 出现该 xlsx 的只读表格视图

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `xl/workbook.xml` 的 `.xlsx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

### Requirement: xlsx 检测与受限解包

xlsx 检测 SHALL 按「扩展名 `.xlsx`（大小写不敏感）+ ZIP magic（`PK\x03\x04` 或 `PK\x05\x06`）+ 含 `xl/workbook.xml` 条目」三条件判定；扩展名与 magic 冲突时以 magic 为准。非 xlsx 的 ZIP SHALL NOT 走 xlsx 解析路径。

解包 SHALL 复用既有只读查看的路径安全（拒绝对路径 / `..` 穿越 / symlink 条目）与三条配额（条目数 / 单文件 / 总字节上限）；只按名读取 `xl/workbook.xml` / `xl/_rels/workbook.xml.rels` / `xl/sharedStrings.xml` / `xl/worksheets/sheetN.xml`；不解压整包到磁盘。非法 / 超限 SHALL 整体失败并聚合告警。

#### Scenario: 非 xlsx 的 ZIP 被拒

- **WHEN** 用户打开一个不含 `xl/workbook.xml` 的 `.zip`
- **THEN** 该文件 SHALL NOT 走 xlsx 解析路径

### Requirement: xlsx 受控表格节点

xlsx SHALL 解析为受控节点闭集：`workbook`（sheet 列表）/ `sheet`（`name` + `rows`）/ `row`（`cells`）/ `cell`（格值 + 类型标记 `text` / `number` / `empty`）。共享字符串 SHALL 从 `sharedStrings.xml` 按索引解析；`t="s"` 查表、`t="inlineStr"` 取内联文本、数值取原文本。公式单元格 SHALL 只呈现缓存值 / 原式文本，SHALL NOT 重算。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 xlsx 解析产物
- **THEN** 产物 SHALL 为受控表格节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 公式不重算

- **WHEN** 打开一个含公式单元格的 `.xlsx`
- **THEN** 该单元格 SHALL 只呈现缓存值 / 原式文本，SHALL NOT 重算

### Requirement: xlsx 只读 view 模式

xlsx 页签 SHALL 为只读预览类（与既有媒体类及 docx 同构）：SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.xlsx`。打开失败（损坏 / 非 xlsx / 超限 / 缺 `xl/workbook.xml`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.xlsx` 并停留在只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现

#### Scenario: 打开失败错误态

- **WHEN** 用户打开一个损坏 / 缺 `xl/workbook.xml` 的 `.xlsx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃、SHALL NOT 出现空白页签

### Requirement: xlsx 零执行

查看 SHALL NOT 执行包内任何脚本 / 宏 / 外链资源；SHALL NOT 加载 `xl/media/*` 为可执行内容、SHALL NOT 解析为 HTML 或注入 DOM、SHALL NOT 发起网络请求。含宏（`.xlsm` 或 `vbaProject.bin`）的文档 SHALL 被拒绝或忽略宏部分并聚合告警。

#### Scenario: 宏不执行

- **WHEN** 用户打开一个含宏的 xlsx
- **THEN** 宏部分 SHALL NOT 被执行，SHALL 出现聚合告警

#### Scenario: 外链不发起

- **WHEN** 用户打开一个含外链图片引用的 xlsx
- **THEN** 网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

### Requirement: pptx 只读查看

应用 SHALL 支持**只读**打开 `.pptx`（OOXML PPT 演示）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 pptx。打开 SHALL 经「检测 → 受限解包 → 解析受控幻灯片节点 → 只读渲染」四步，全程零执行。

#### Scenario: 扩展名与 magic 与结构三条件检测

- **WHEN** 用户打开一个扩展名为 `.pptx` 但不含 `ppt/presentation.xml` 的 ZIP
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 PPT 演示」，SHALL NOT 出现正文

#### Scenario: 受限解包超限整体失败

- **WHEN** 用户打开一个超过条目数 / 单文件 / 总字节上限的 pptx
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控幻灯片节点解析

- **WHEN** 用户打开一个含多页 / 标题 / 正文文本 / 图片占位的 `.pptx`
- **THEN** 解析产物 SHALL 为受控幻灯片节点（每页文本块 / 标题 / 图片占位），SHALL NOT 含任意 XML 透传，未知元素被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.pptx` 并尝试切换编辑 / 源码模式或触发保存 / 自动保存
- **THEN** 页签 SHALL 保持只读视图，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

#### Scenario: 零执行与宏拒绝

- **WHEN** 用户打开一个含宏（`.pptm` 或 `vbaProject.bin`）或外链图片引用的 pptx
- **THEN** 宏部分 SHALL NOT 被执行且出现聚合告警，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.pptx`，或把 `.pptx` 拖入窗口
- **THEN** 页面 SHALL 出现该 pptx 的只读幻灯片视图

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `ppt/presentation.xml` 的 `.pptx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

### Requirement: pptx 检测与受限解包

pptx 检测 SHALL 按「扩展名 `.pptx`（大小写不敏感）+ ZIP magic（`PK\x03\x04` 或 `PK\x05\x06`）+ 含 `ppt/presentation.xml` 条目」三条件判定；扩展名与 magic 冲突时以 magic 为准。非 pptx 的 ZIP SHALL NOT 走 pptx 解析路径。

解包 SHALL 复用既有只读查看的路径安全（拒绝对路径 / `..` 穿越 / symlink 条目）与三条配额（条目数 / 单文件 / 总字节上限）；只按名读取 `ppt/presentation.xml` / `ppt/_rels/presentation.xml.rels` / `ppt/slides/slideN.xml`；不解压整包到磁盘。非法 / 超限 SHALL 整体失败并聚合告警。

#### Scenario: 非 pptx 的 ZIP 被拒

- **WHEN** 用户打开一个不含 `ppt/presentation.xml` 的 `.zip`
- **THEN** 该文件 SHALL NOT 走 pptx 解析路径

### Requirement: pptx 受控幻灯片节点

pptx SHALL 解析为受控节点闭集：`presentation`（slide 列表）/ `slide`（`index` + `title` + `blocks`）/ `block`（文本段落 / 图片占位最小集）。图片占位 SHALL 只记录「此处有图」与关系 id，SHALL NOT 渲染包内图片为可执行内容。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 pptx 解析产物
- **THEN** 产物 SHALL 为受控幻灯片节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 图片占位不渲染为可执行内容

- **WHEN** 打开一个含图片的 `.pptx`
- **THEN** 该图片 SHALL 只呈现占位（关系 id），SHALL NOT 渲染包内图片为可执行内容

### Requirement: pptx 只读 view 模式

pptx 页签 SHALL 为只读预览类（与既有媒体类及 docx 同构）：SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.pptx`。打开失败（损坏 / 非 pptx / 超限 / 缺 `ppt/presentation.xml`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.pptx` 并停留在只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现

#### Scenario: 打开失败错误态

- **WHEN** 用户打开一个损坏 / 缺 `ppt/presentation.xml` 的 `.pptx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃、SHALL NOT 出现空白页签

### Requirement: pptx 零执行

查看 SHALL NOT 执行包内任何脚本 / 宏 / 外链资源；SHALL NOT 加载 `ppt/media/*` 为可执行内容、SHALL NOT 解析为 HTML 或注入 DOM、SHALL NOT 发起网络请求。含宏（`.pptm` 或 `vbaProject.bin`）的文档 SHALL 被拒绝或忽略宏部分并聚合告警。

#### Scenario: 宏不执行

- **WHEN** 用户打开一个含宏的 pptx
- **THEN** 宏部分 SHALL NOT 被执行，SHALL 出现聚合告警

#### Scenario: 外链不发起

- **WHEN** 用户打开一个含外链图片引用的 pptx
- **THEN** 网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容
