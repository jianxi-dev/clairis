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

### Requirement: 文档属性关爱缩放范围

属性面板的操作控件（「添加字段」、「模板」、「全选」）与属性浮层菜单 SHALL 随关爱缩放档位缩放；面板字段文字 SHALL NOT 因关爱缩放而比正文更大（保持 `doc-property-panel` 域既有的正文字号一致性）。托管日期 footer SHALL NOT 随关爱缩放。

#### Scenario: 操作控件随关爱缩放

- **WHEN** 用户在关爱模式小 / 中 / 大档间切换后查看属性面板
- **THEN** 「添加字段」「模板」「全选」控件与属性浮层菜单的计算尺寸 SHALL 随档位倍率变化

#### Scenario: 字段文字不放大

- **WHEN** 关爱缩放因子 ≠ 1 时查看属性面板字段行
- **THEN** 字段名字号 SHALL 与正文字号保持一致，SHALL NOT 随关爱档位放大

#### Scenario: 托管日期不缩放

- **WHEN** 关爱缩放因子 ≠ 1 时查看 footer 托管日期
- **THEN** 托管日期的渲染尺寸 SHALL 不变

### Requirement: 托管日期样式统一

footer 的托管日期字号 SHALL 与「添加字段」控件一致（不再使用更小的 footer 专用字号）；托管日期块在 footer 内 SHALL 靠底对齐，SHALL NOT 贴上边线；托管日期仍 SHALL 只读、带锁图标、不纳入关爱缩放。本条 SHALL 取代「托管日期只读展示」中 footer「垂直居中」的排布口径（改为靠底对齐）；只读、锁图标、排除字段行、缺失日期不渲染空壳等其余语义不变。

#### Scenario: 字号一致

- **WHEN** 用户测量 footer 托管日期文字与「添加字段」控件文字
- **THEN** 两者字号 SHALL 一致

#### Scenario: 靠底对齐

- **WHEN** 用户查看 footer 托管日期块
- **THEN** 日期块 SHALL 在 footer 行内靠底对齐，SHALL NOT 贴上边线
