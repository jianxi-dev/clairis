## MODIFIED Requirements

### Requirement: 文档属性默认折叠策略

当文档只有托管日期（`created` / `updated`）字段、或没有任何用户字段时，属性面板 SHALL **默认折叠并自动隐藏**（SHALL NOT 渲染折叠标题行，SHALL NOT 渲染任何面板节点，只留与面板同位的透明滑入哨兵）；当文档存在至少一个用户字段时 SHALL 默认展开且 SHALL NOT 自动隐藏。**自动隐藏态 SHALL 在鼠标滑入面板区域时显示面板**（显现时为折叠标题行 + 倒三角），移出后恢复隐藏；该显隐 SHALL NOT 修改文档内容。用户手动展开或折叠后，该手动选择 SHALL 被记住，模式切换（预览 ↔ 编辑）与面板宿主重挂载 SHALL NOT 覆盖它。**折叠 / 显隐状态 SHALL 按文档记忆**：手动选择以文档标识（docKey）隔离，切换文档 SHALL 按新文档的字段数重新判定，其他文档的手动选择 SHALL NOT 影响本文档（修复「在任意文档点过倒三角后新建文档不再默认折叠」）。新建（未命名）文档挂载后，光标 SHALL 默认落在属性面板下一行行首（frontmatter 闭合后的正文起点），仅新建场景设默认。**本条取代 #2360 的「折叠标题行」口径**：#2360 引入的「折叠态仍渲染折叠标题行（倒三角 + 标题）」自本 change 起 superseded，仅日期 / 无用户字段文档不再显示折叠标题行；P-1 的落位、只读、间距与 CSS 切换语义不变。

#### Scenario: 仅托管日期默认折叠

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠，SHALL NOT 展开字段区

#### Scenario: 仅托管日期自动隐藏与滑入滑出

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 自动隐藏（不渲染折叠标题行、不渲染任何面板节点），SHALL NOT 展开字段区；鼠标滑入面板所在区域时 SHALL 显示折叠标题行，移出后 SHALL 恢复隐藏

#### Scenario: 无字段默认折叠并自动隐藏

- **WHEN** 文档 frontmatter 为空或不含任何用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠并自动隐藏

#### Scenario: 有用户字段默认展开且不隐藏

- **WHEN** 文档含至少一个用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认展开，SHALL NOT 自动隐藏

#### Scenario: 手动展开不被覆盖

- **WHEN** 面板默认自动隐藏，用户手动展开（滑入显示后点击展开），随后切换预览 / 编辑模式或触发面板重挂载
- **THEN** 面板 SHALL 保持展开，SHALL NOT 回到自动隐藏

#### Scenario: 折叠显隐按文档记忆

- **WHEN** 用户在文档 A（有用户字段）手动折叠面板，随后新建 / 切换到仅托管日期的文档 B
- **THEN** 文档 B SHALL 按其字段数默认折叠并自动隐藏，SHALL NOT 因文档 A 的手动选择而保持展开；文档 A 的手动选择 SHALL 仍被记住

#### Scenario: 新建文档光标默认位

- **WHEN** 用户新建未命名文档（仅托管创建 / 修改日期）
- **THEN** 光标 SHALL 默认落在属性面板下一行行首（frontmatter 闭合后的正文起点），SHALL NOT 停在 frontmatter 内
