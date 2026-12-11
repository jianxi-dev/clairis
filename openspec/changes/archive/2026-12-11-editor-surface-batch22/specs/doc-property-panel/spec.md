## ADDED Requirements

### Requirement: 文档属性默认折叠策略

当文档只有托管日期（`created` / `updated`）字段、或没有任何用户字段时，属性面板 SHALL 默认折叠；当文档存在至少一个用户字段时 SHALL 默认展开。用户手动展开或折叠后，该手动选择 SHALL 被记住，模式切换（预览 ↔ 编辑）与面板宿主重挂载 SHALL NOT 覆盖它。折叠态 SHALL 仍渲染折叠标题行（倒三角 + 标题），SHALL NOT 修改文档内容。本条 SHALL 取代 P-1「编辑态与预览态默认展开」在「只有托管日期 / 无用户字段」文档上的展开口径；P-1 的落位、只读、间距与 CSS 切换语义不变。

#### Scenario: 仅托管日期默认折叠

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠（只显示折叠标题行），SHALL NOT 展开字段区

#### Scenario: 无字段默认折叠

- **WHEN** 文档 frontmatter 为空或不含任何用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠

#### Scenario: 有用户字段默认展开

- **WHEN** 文档含至少一个用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认展开

#### Scenario: 手动展开不被覆盖

- **WHEN** 面板默认折叠，用户手动点倒三角展开，随后切换预览 / 编辑模式或触发面板重挂载
- **THEN** 面板 SHALL 保持展开，SHALL NOT 回到折叠
