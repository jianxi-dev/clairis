## ADDED Requirements

### Requirement: docx 只读查看

应用 SHALL 支持**只读**打开 `.docx`（OOXML Word 文档）：用户诉求本体是「能看」，SHALL NOT 编辑、SHALL NOT 存回 docx。打开 SHALL 经「检测 → 受限解包 → 解析受控节点 → 只读渲染」四步，全程零执行。

#### Scenario: 扩展名与 magic 双条件检测

- **WHEN** 用户打开一个扩展名为 `.docx` 但不含 `word/document.xml` 的 ZIP
- **THEN** 打开页面 SHALL 出现可读错误「不是有效的 Word 文档」，SHALL NOT 出现正文

#### Scenario: 受限解包超限整体失败

- **WHEN** 用户打开一个超过条目数 / 单文件 / 总字节上限的 docx
- **THEN** 打开 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果或半开页签

#### Scenario: 受控节点解析

- **WHEN** 用户打开一个含标题 / 段落 / 粗体 run / 表格 / 列表的 `.docx`
- **THEN** 解析产物 SHALL 为受控节点（段落 / 标题 / run / 表格 / 列表），SHALL NOT 含任意 XML 透传，未知元素被跳过且不吞文本

#### Scenario: 只读不可编辑不可保存

- **WHEN** 用户打开一个 `.docx` 并尝试切换编辑 / 源码模式或触发保存 / 自动保存
- **THEN** 页签 SHALL 保持只读视图，编辑 / 源码切换与保存入口 SHALL NOT 出现，文件字节 SHALL 保持不变

#### Scenario: 零执行与宏拒绝

- **WHEN** 用户打开一个含宏（`vbaProject.bin`）或外链图片引用的 docx
- **THEN** 宏部分 SHALL NOT 被执行且出现聚合告警，网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容

#### Scenario: 打开入口与拖入

- **WHEN** 用户通过 ⌘O 选中文档 filter 中的 `.docx`，或把 `.docx` 拖入窗口
- **THEN** 页面 SHALL 出现该 docx 的只读文档视图

#### Scenario: 损坏文件错误态

- **WHEN** 用户打开一个损坏 / 缺 `word/document.xml` 的 `.docx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃

### Requirement: docx 检测与受限解包

docx 检测 SHALL 按「扩展名 `.docx`（大小写不敏感）+ ZIP magic（`PK\x03\x04` 或 `PK\x05\x06`）+ 含 `word/document.xml` 条目」三条件判定；扩展名与 magic 冲突时以 magic 为准。非 docx 的 ZIP SHALL NOT 走 docx 解析路径。

解包 SHALL 复用既有 `extract_zip` 的路径安全（拒绝对路径 / `..` 穿越 / symlink 条目）与三条配额（条目数 / 单文件 / 总字节上限）；只读 `word/document.xml` 及必要的最小关系 / 样式条目；解包到临时目录，读完即删。非法 / 超限 SHALL 整体失败并聚合告警。

#### Scenario: 非 docx 的 ZIP 被拒

- **WHEN** 用户打开一个不含 `word/document.xml` 的 `.zip`
- **THEN** 该文件 SHALL NOT 走 docx 解析路径

#### Scenario: 临时目录不残留

- **WHEN** 用户打开一个正常 `.docx` 后关闭页签
- **THEN** 解包临时目录 SHALL 被删除，无残留

### Requirement: docx 受控文档节点

`word/document.xml` SHALL 解析为受控节点闭集：`paragraph` / `heading` / `run`（文本 + 粗体 / 斜体 / 下划线 / 删除线 / 行内代码标记）/ `table`（行 × 单元格）/ `list`（编号层级）。产物 SHALL NOT 转换为 Markdown、SHALL NOT 进入 CM6 编辑器。`w:t` 文本（含 `xml:space="preserve"`）SHALL 保留。

#### Scenario: 节点闭集不含 Markdown

- **WHEN** 检查 docx 解析产物
- **THEN** 产物 SHALL 为受控节点结构，SHALL NOT 为 Markdown 文本

#### Scenario: 文本 run 保留

- **WHEN** 打开一个含 `xml:space="preserve"` 前导 / 尾随空格的 run
- **THEN** 该 run 的空格 SHALL 保留

### Requirement: docx 只读 view 模式

docx 页签 SHALL 为只读预览类（与既有媒体类同构）：SHALL NOT 挂载 EditorView、SHALL NOT 可切编辑 / 源码模式、SHALL NOT 可保存或自动保存回写。打开对话框「文档」filter 与拖入校验 SHALL 登记 `.docx`。打开失败（损坏 / 非 docx / 超限 / 缺 `word/document.xml`）SHALL 显示可读错误态。

#### Scenario: 不挂载编辑器

- **WHEN** 用户打开一个 `.docx` 并停留在只读视图
- **THEN** 页签 SHALL NOT 挂载 EditorView，编辑 / 源码切换入口 SHALL NOT 出现

#### Scenario: 打开失败错误态

- **WHEN** 用户打开一个损坏 / 缺 `word/document.xml` 的 `.docx`
- **THEN** 打开页面 SHALL 出现可读错误态，SHALL NOT 崩溃、SHALL NOT 出现空白页签

### Requirement: docx 零执行

查看 SHALL NOT 执行包内任何脚本 / 宏 / 外链资源；SHALL NOT 加载 `word/media/*` 为可执行内容、SHALL NOT 解析为 HTML 或注入 DOM、SHALL NOT 发起网络请求。含宏（`vbaProject.bin`）的文档 SHALL 被拒绝或忽略宏部分并聚合告警。

#### Scenario: 宏不执行

- **WHEN** 用户打开一个含 `vbaProject.bin` 的 docx
- **THEN** 宏部分 SHALL NOT 被执行，SHALL 出现聚合告警

#### Scenario: 外链不发起

- **WHEN** 用户打开一个含外链图片引用的 docx
- **THEN** 网络请求 SHALL NOT 发起，解析产物 SHALL NOT 含脚本 / 可执行内容
