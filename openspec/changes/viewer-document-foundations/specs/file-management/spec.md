## ADDED Requirements

### Requirement: Office 文档在文件面可见

文件面 SHALL 将 `.docx` / `.xlsx` / `.pptx` 登记为受支持文档，使它们进入最近扫描、检索与打开过滤；「文档扩展名」集合 SHALL 与「二进制扩展名」口径一致（Office 二进制品 SHALL NOT 以纯文本方式读取）。

#### Scenario: xlsx/pptx 进入最近与检索

- **WHEN** 工作区存在 `.xlsx` 或 `.pptx` 文件且执行最近扫描或检索
- **THEN** 该文件 SHALL 出现在结果中（此前被排除）

#### Scenario: 打开框可选中 Office

- **WHEN** 用户在打开对话框按扩展名过滤
- **THEN** `.docx` / `.xlsx` / `.pptx` SHALL 可被选中打开
