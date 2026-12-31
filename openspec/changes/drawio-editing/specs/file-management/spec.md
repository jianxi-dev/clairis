## MODIFIED Requirements

### Requirement: C-4 新建文档

`Cmd+N` SHALL 建立一个新建编辑页，初始内容 SHALL 为最小 frontmatter（`title`/`created`/`updated`），SHALL NOT 插入正文问候语或默认正文模板；若 `new-doc` 数据面显式配置了模板，初始内容 SHALL 为模板内容。默认标题 SHALL 由 `new-doc` 面的文件名模式决定，未配置时为「未命名」。新建文档 SHALL 默认为 Markdown 类型（`.md`），页签 SHALL 显示 Markdown 类型图标（SHALL NOT 显示文本图标）。新建 SHALL 使用户进入工作区栏目页（SHALL NOT 停留在首页/门户场景）。首次保存时 SHALL 由用户选择路径与文件名；若配置中存在默认保存路径，保存对话框的初始目录 SHALL 为该路径，文件名 SHALL 预填页签标题。设置页 SHALL 提供默认保存路径的读取、选择与清除入口，该值 SHALL 持久化并在重启后保持。内置示例文件经由独立释放机制提供（见 application-shell 域 B-4），不进入新建文档流程。

#### Scenario: 新建图表文件命令入口

- **WHEN** 用户在命令面板或窗格菜单点「新建 Excalidraw 白板」/「新建 Drawio 图」
- **THEN** SHALL 开一个无标题页签（`fileKind` 分别为 excalidraw / drawio，初始内容为种子最小内容——excalidraw 为最小场景 JSON、drawio 为最小 mxfile XML）并直接进编辑态可编辑；首次保存 SHALL 走另存为落盘对应扩展名（`.excalidraw` / `.drawio`）；该命令 SHALL NOT 绑定全局快捷键，既有 `Cmd+N` 新建 Markdown 行为 SHALL 保持不变

#### Scenario: 新建为最小 frontmatter

- **WHEN** 用户按 `Cmd+N` 且未配置模板
- **THEN** 应用 SHALL 打开一个初始内容只含 title/created/updated 三项 frontmatter 的新建编辑页，SHALL NOT 含正文文案

#### Scenario: 新建为纯空白页

- **WHEN** 用户按 `Cmd+N` 且未配置模板
- **THEN** 应用 SHALL 打开一个只含 title/created/updated 三项 frontmatter 的新建编辑页，SHALL NOT 插入正文问候语或模板内容（原「纯空白页」行为已由最小 frontmatter 取代）

#### Scenario: 配置模板后套用

- **WHEN** `new-doc` 面配置了模板后再按 `Cmd+N`
- **THEN** 新文档初始内容 SHALL 为该模板内容

#### Scenario: 默认 Markdown 与图标

- **WHEN** 用户新建一个 Markdown 文件
- **THEN** 页签 SHALL 显示 Markdown 类型图标，该页签 SHALL 为 Markdown 类型

#### Scenario: 新建后进入栏目页

- **WHEN** 用户在首页/门户点击「新建文件」
- **THEN** 应用 SHALL 离开首页进入工作区栏目页并显示该新建页签

#### Scenario: 首次保存选择路径

- **WHEN** 用户对尚未落盘的新建文档首次执行保存
- **THEN** 应用 SHALL 弹出路径与文件名选择，随后才写入磁盘

#### Scenario: 默认保存路径预填

- **WHEN** 设置页已配置默认保存路径 `/Users/test/Docs`，用户对未保存的新建页签按 `Cmd+S`
- **THEN** 保存对话框 SHALL 以 `/Users/test/Docs` 作为初始目录，文件名 SHALL 预填页签标题
- **AND** 确认后文件 SHALL 落在该目录，页签 SHALL 变为已保存

#### Scenario: 默认路径持久化

- **WHEN** 用户设置默认保存路径并重启应用
- **THEN** 设置页 SHALL 仍显示该路径

#### Scenario: 未配置默认路径时行为不变

- **WHEN** 默认保存路径为空，用户首次保存新建文档
- **THEN** 保存对话框 SHALL 按系统默认目录打开，应用 SHALL NOT 报错

#### Scenario: 新建 Excalidraw 白板

- **WHEN** 用户在命令面板点「新建 Excalidraw 白板」或在窗格菜单点对应项
- **THEN** 应用 SHALL 打开一个无标题 Excalidraw 页签并直接进入可编辑画布；首次 `Cmd+S` SHALL 走另存为落盘 `.excalidraw`

#### Scenario: 新建 Drawio 图

- **WHEN** 用户在命令面板点「新建 Drawio 图」或在窗格菜单点对应项
- **THEN** 应用 SHALL 打开一个无标题 Drawio 页签并直接进入可编辑画布；首次 `Cmd+S` SHALL 走另存为落盘 `.drawio`

## ADDED Requirements

### Requirement: Visio 文档在文件面可见

文件面 SHALL 将 `.vsdx`（Visio OOXML）登记为受支持文档，使它们进入最近扫描、检索与打开过滤；打开后 SHALL 路由至 drawio 编辑器表面（见 reading 域「Visio 格式打开与导入」）。老式 `.vsd`（二进制 Visio）SHALL NOT 登记为受支持文档，打开时 SHALL 显示可读提示（离线不支持老式二进制转换）。

#### Scenario: .vsdx 进入最近与检索

- **WHEN** 工作区存在 `.vsdx` 文件且执行最近扫描或检索
- **THEN** 该文件 SHALL 出现在结果中

#### Scenario: 打开框可选中 .vsdx

- **WHEN** 用户在打开对话框按扩展名过滤
- **THEN** `.vsdx` SHALL 可被选中打开

#### Scenario: .vsd 可读提示

- **WHEN** 用户打开一个 `.vsd` 文件
- **THEN** 页面 SHALL 显示可读提示（离线不支持老式二进制 Visio 转换），SHALL NOT 静默按普通文档读取
