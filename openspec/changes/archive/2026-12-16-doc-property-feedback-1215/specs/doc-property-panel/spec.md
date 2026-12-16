## MODIFIED Requirements

### Requirement: 文档属性默认折叠策略

当文档只有托管日期（`created` / `updated`）字段、或没有任何用户字段时，属性面板 SHALL **默认折叠并自动隐藏**（SHALL NOT 渲染折叠标题行，SHALL NOT 渲染任何面板节点，只留与面板同位的透明滑入哨兵）；当文档存在至少一个用户字段时 SHALL 默认展开且 SHALL NOT 自动隐藏。**自动隐藏态 SHALL 在鼠标滑入面板区域时显示面板**（显现时为折叠标题行 + 倒三角），移出后恢复隐藏；该显隐 SHALL NOT 修改文档内容。用户手动展开或折叠后，该手动选择 SHALL 被记住，模式切换（预览 ↔ 编辑）与面板宿主重挂载 SHALL NOT 覆盖它。**折叠 / 显隐状态 SHALL 按文档记忆**：手动选择以文档标识（docKey）隔离，切换文档 SHALL 按新文档的字段数重新判定，其他文档的手动选择 SHALL NOT 影响本文档（修复「在任意文档点过倒三角后新建文档不再默认折叠」）。新建（未命名）文档挂载后，光标 SHALL 默认落在属性面板下一行行首（frontmatter 闭合后的正文起点），仅新建场景设默认。**本条取代 #2360 的「折叠标题行」口径**：#2360 引入的「折叠态仍渲染折叠标题行（倒三角 + 标题）」自本 change 起 superseded，仅日期 / 无用户字段文档不再显示折叠标题行；P-1 的落位、只读、间距与 CSS 切换语义不变。

#### Scenario: 仅托管日期默认折叠

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠，SHALL NOT 展开字段区

#### Scenario: 仅托管日期自动隐藏与滑入滑出

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 自动隐藏（不渲染折叠标题行、不渲染任何面板节点），SHALL NOT 展开字段区；鼠标滑入面板所在区域时 SHALL 显示折叠标题行，移出后 SHALL 恢复隐藏

#### Scenario: 仅托管日期完全隐藏

- **WHEN** 文档 frontmatter 只有 `created` / `updated`，用户打开该文档
- **THEN** 属性面板 SHALL 完全隐藏（不渲染折叠标题行、不渲染任何面板节点），只留透明滑入哨兵，SHALL NOT 展开字段区

#### Scenario: 仅托管日期 hover 显示

- **WHEN** 文档只有托管日期且面板自动隐藏，用户把鼠标滑入面板所在区域
- **THEN** 面板 SHALL 显示折叠标题行 + 倒三角；鼠标移出后 SHALL 恢复自动隐藏

#### Scenario: 无字段默认折叠

- **WHEN** 文档 frontmatter 为空或不含任何用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠、不展开字段区

#### Scenario: 无字段完全隐藏

- **WHEN** 文档 frontmatter 为空或不含任何用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 完全隐藏（不渲染折叠标题行、不渲染任何面板节点）

#### Scenario: 无字段默认折叠并自动隐藏

- **WHEN** 文档 frontmatter 为空或不含任何用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认折叠并自动隐藏

#### Scenario: 有用户字段默认展开

- **WHEN** 文档含至少一个用户字段，用户打开该文档
- **THEN** 属性面板 SHALL 默认展开且 SHALL NOT 自动隐藏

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

## ADDED Requirements

### Requirement: 双击标题行切换折叠

双击「文档属性」标题行 SHALL 切换面板折叠 / 展开。双击目标 SHALL 为标题行整行（含标题文字与行内空白区）；双击落在倒三角、「更多」菜单、添加字段等控件上 SHALL NOT 触发标题行切换（控件自身单击行为不变）。单击标题行空白区 SHALL NOT 触发折叠 / 展开（仅双击触发）。该切换 SHALL 复用既有折叠语义：手动切换写既有折叠标记，模式切换与面板宿主重挂载 SHALL NOT 覆盖；自动隐藏态（仅托管日期）下滑入显现后双击标题行 SHALL 能展开。

#### Scenario: 双击标题行折叠与展开

- **WHEN** 面板展开，用户双击「文档属性」标题行文字
- **THEN** 面板折叠；再次双击标题行 SHALL 展开

#### Scenario: 双击标题行空白区

- **WHEN** 面板展开，用户双击标题行内非控件的空白区
- **THEN** 面板折叠；再次双击 SHALL 展开

#### Scenario: 单击空白区不误触发

- **WHEN** 面板展开，用户单击标题行空白区
- **THEN** 面板 SHALL 保持展开，SHALL NOT 折叠

#### Scenario: 双击控件不触发标题行切换

- **WHEN** 用户双击倒三角或「更多」按钮
- **THEN** 仅控件自身行为生效（倒三角切换折叠 / 更多打开菜单），标题行切换 SHALL NOT 额外触发

### Requirement: footer 托管日期顺序

footer 的两个托管日期 SHALL 按「修改日期（`updated`，下角标 M）在前、创建日期（`created`，下角标 C）在后」的顺序从左到右展示。下角标标记 SHALL 随各自日期移动（M 跟随修改日期、C 跟随创建日期），标记样式与对齐 SHALL 保持不变。仅托管日期文档与含托管日期的文档 footer 均适用。

#### Scenario: 修改日期在前

- **WHEN** 文档含 `created` 与 `updated`，用户查看 footer
- **THEN** 从左到右 SHALL 依次为修改日期（M）、创建日期（C）

#### Scenario: 标记随日期移动

- **WHEN** footer 两日期顺序为修改在前、创建在后
- **THEN** 修改日期的下角标 SHALL 为 M，创建日期的下角标 SHALL 为 C，样式与对齐不变
