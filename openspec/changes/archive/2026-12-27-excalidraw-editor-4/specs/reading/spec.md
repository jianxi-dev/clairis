## MODIFIED Requirements

### Requirement: excalidraw 导出

excalidraw 导出 SHALL 使用官方编辑器自带的菜单导出入口（SHALL NOT 在编辑态工具栏额外提供「导出 SVG」「导出 PNG」按钮）；**编辑态与只读预览态**官方菜单中「保存到...」项 SHALL 被隐藏（避免打开无可用项的空弹窗），「导出图片」（saveAsImage）SHALL 保持可用；导出产物 SHALL 带内嵌 scene（可再编辑），导出 SHALL NOT 修改原文件字节。

#### Scenario: 导出 SVG / PNG 不改原文件

- **WHEN** 用户从官方引擎菜单导出 SVG 或 PNG
- **THEN** SHALL 写出带内嵌 scene 的副本；原文件 sha256 SHALL 保持不变；导出的副本重开 SHALL 可再编辑；编辑态工具栏「导出 SVG」「导出 PNG」按钮数量 SHALL 为 0

#### Scenario: 预览态菜单无「保存到...」空弹窗

- **WHEN** 用户在只读预览态打开官方引擎菜单
- **THEN** 「保存到...」项数量 SHALL 为 0；「导出图片」项 SHALL 可用；与编辑态一致

### Requirement: excalidraw 编辑菜单与素材库

excalidraw 编辑态官方菜单 SHALL NOT 出现打开后无可用项的「保存到...」空弹窗（官方 `saveAsImage` 导出图片保持可用）；素材库侧栏「浏览素材库」SHALL 经应用内浏览器页签打开官方素材库 https 链接（限官方素材库域名），SHALL NOT 无响应；素材库页「Add to Excalidraw」/ `#addLibrary=` 深链 SHALL 被拦截并导入当前编辑器（SHALL NOT 在浏览器页签加载本应用页面）；「浏览素材库」右侧「...」菜单的打开 / 导入 SHALL 弹出系统本地文件选择窗口并导入所选 `.excalidrawlib`；编辑会话（dirty / 编辑器状态）SHALL 跨应用内浏览器页签切换保持。

#### Scenario: 菜单无「保存到...」空弹窗

- **WHEN** 用户在编辑态打开官方引擎菜单
- **THEN** 「保存到...」项数量 SHALL 为 0；「导出图片」项 SHALL 可用；应用自身保存按钮 / ⌘S SHALL 不变

#### Scenario: 浏览素材库应用内浏览器打开

- **WHEN** 用户点击素材库侧栏「浏览素材库」
- **THEN** SHALL 应用内新建 / 切换浏览器页签打开官方素材库 https 链接（`plus.excalidraw.com` / `excalidraw.com`），SHALL NOT 无响应；非 https / 非官方域名链接 SHALL 被拒绝

#### Scenario: 编辑会话跨页签保持

- **WHEN** 用户在编辑态点「浏览素材库」打开应用内浏览器页签后切回白板页签
- **THEN** 白板 SHALL 仍处于编辑态（编辑工具条在，非预览只读）；dirty / 编辑器状态 SHALL 不丢

#### Scenario: addLibrary 深链拦截导入

- **WHEN** 素材库页「Add to Excalidraw」/ `#addLibrary=` 深链在应用内浏览器触发
- **THEN** 该导航 SHALL 被拦截，素材库条目 SHALL 经官方库导入通路安装进当前 Excalidraw 编辑器；SHALL NOT 在浏览器页签加载本应用页面

#### Scenario: 「...」菜单本地文件选择导入

- **WHEN** 用户点「浏览素材库」右侧「...」菜单的打开 / 导入
- **THEN** SHALL 弹出系统本地文件选择窗口；选择 `.excalidrawlib` 后 SHALL 导入到当前编辑器（库条目数 +≥1）；SHALL NOT 出现「错误 / 无法加载素材库」

### Requirement: excalidraw 字体与本地字体

excalidraw 编辑态字体选择器 SHALL 把中文名 / 本地化名字体排在英文字族之前；SHALL 列出并可选本机已安装的本地字体，选中后画布中文本 SHALL 按所选字族真实渲染（预览与编辑）且保存往返回显；官方「手绘」字体 SHALL 离线打包并真实渲染中文手写字形（零远程），SHALL NOT 出现独立「小赖字体 / Xiaolai」选择器项；字体分类按钮（手绘 / 正常 / 代码）提示 SHALL 为中文（无英文残留）；字体加载 SHALL 离线可用（零远程请求）。

#### Scenario: 系统本地字体可选

- **WHEN** 用户在编辑态字体选择器查看本地字体并选择本机已安装字族
- **THEN** SHALL 列出本机字体（本地字体分组）；选中后文本 SHALL 按所选字族渲染；离线可用

#### Scenario: 字体选择器中文名优先排序

- **WHEN** 用户在编辑态打开字体选择器
- **THEN** 中文名 / 本地化名字体（小赖 / 本地中文字体如苹方-简、宋体-简）条目 SHALL 排在英文字体（Excalifont / Nunito / Cascadia 等）之前

#### Scenario: 本地中文字体真实渲染并回显

- **WHEN** 用户在字体选择器选择本机已安装中文字族
- **THEN** 画布中文本 computed / canvas `font-family` SHALL 包含对应中文字族名（非回退字体）；保存重开 SHALL 回显同一字族；远程字体请求 SHALL 为 0

#### Scenario: 手绘字体生效

- **WHEN** 用户选文字并点「手绘」按钮
- **THEN** 中文字形 SHALL 由系统无衬线切为手绘（Xiaolai / 小赖）笔迹；本地字体资源 SHALL 加载成功（远程请求 = 0）；与正常 / 代码字体渲染不同

#### Scenario: 小赖字体可选并渲染

- **WHEN** 用户打开字体选择器
- **THEN** 独立「小赖字体 / Xiaolai」选择器项数量 SHALL 为 0（合并进官方「手绘」字体，不再出现独立重复项）；官方「手绘」字体本身 SHALL 可选并正确渲染中文手写字形（无缺字方块 / 加载失败，零远程请求）

#### Scenario: 字体分类按钮中文提示

- **WHEN** 用户查看文字属性面板的字体分类按钮（手绘 / 正常 / 代码）
- **THEN** 按钮提示 / 标签 SHALL 为中文；英文残留（Hand-drawn / Normal / Code）SHALL 为 0；按钮数量 SHALL 不变

### Requirement: excalidraw 编辑会话与保存

excalidraw SHALL 支持 opt-in 编辑态：只读视图的「编辑」入口 SHALL 进入可编辑画布（官方编辑器）；进入编辑时 SHALL 忽略文件自带的 scroll / zoom，按内容适配并居中。编辑态画布背景 SHALL 跟随应用当前主题背景色（亮 / 暗 / 暖），暖色主题下官方 UI SHALL 跟随应用暖色 surface token（不再纯白）。编辑态 SHALL 只手动保存（⌘S / 按钮），SHALL NOT 自动保存；保存按钮盒宽在保存 / 保存中状态下 SHALL 稳定（≤1px），SHALL NOT 为防抖动加宽按钮（保持原宽），文案 SHALL 恒定为「保存」并以不改宽的方式表达保存中状态。保存 SHALL 原子写回原文件（temp + rename），保存前 SHALL 校验 `base_sha256`，冲突时拒收不覆盖。保存成功 SHALL 留在编辑态继续可编辑（dirty 清零、`base_sha256` 更新），SHALL NOT 自动退出回只读预览。保存 SHALL 把编辑后场景字段 merge 回原始顶层 JSON，保留原 `source` 与未知顶层键。编辑态有未保存改动时关闭 SHALL 被拦截。撤销 / 重做由官方编辑器处理。

#### Scenario: 进入编辑态

- **WHEN** 用户在只读视图点击「编辑」
- **THEN** SHALL 进入可编辑画布（官方编辑器工具条出现）；界面 SHALL 跟随应用亮 / 暗主题

#### Scenario: 编辑态进入定位与主题

- **WHEN** 用户从预览进入编辑态（文件含偏移元素 / 旧 scroll / zoom）
- **THEN** 内容 SHALL 按内容适配并居中于可视区（元素中心 ≈ 画布中心），SHALL NOT 沿用旧 scroll / zoom；编辑态画布背景 SHALL 为当前主题背景色（亮 / 暗 / 暖），暖色主题下官方 UI SHALL 跟随应用暖色 token

#### Scenario: 绑定文字编辑不变形

- **WHEN** 用户双击椭圆 / 菱形容器中央进入绑定文字编辑（文字原本单行放得下）
- **THEN** 文字 SHALL 保持单行，容器 width / height SHALL 不变；矩形 / 已有多行文本 SHALL 行为不变；保存往返后场景字段 SHALL 保真

#### Scenario: 绑定文字垂直居中

- **WHEN** 用户双击椭圆 / 菱形容器中央进入绑定文字编辑
- **THEN** 文字中心 y SHALL ≈ 容器中心 y（偏移 ≤2px，与预览位置一致，不下移）；保存往返后位置 / 尺寸 SHALL 保持

#### Scenario: 保存按钮宽度稳定

- **WHEN** 用户在编辑态点击「保存」进入保存中状态
- **THEN** 保存按钮盒宽变化 SHALL ≤1px，SHALL NOT 向左拉长回弹；按钮宽度 SHALL 等于 1.8 加宽前原宽（不含 `min-width` 撑宽）；文案 SHALL 保持「保存」；保存中指示（spinner / disabled / aria-busy）SHALL 存在

#### Scenario: 手动保存原子写

- **WHEN** 用户在编辑态按 ⌘S 或点「保存」
- **THEN** 改动 SHALL 原子写回原文件（temp + rename）；保存成功后 SHALL 留在编辑态（编辑工具条仍在、dirty 清零、可继续编辑），后续保存使用更新后的 `base_sha256`

#### Scenario: 冲突拒收不覆盖

- **WHEN** 文件被外部程序改动后用户保存（磁盘 hash ≠ `base_sha256`）
- **THEN** 保存 SHALL 被拒收，磁盘字节 SHALL 保持不变，编辑态 SHALL 保持脏并给出可读冲突提示

#### Scenario: 保存保真 merge

- **WHEN** 原文件含 `source` / 未知顶层字段 / `appState` / `files` 时用户保存
- **THEN** 保存后原 `source` 与未知顶层键 SHALL 保留，`appState` / `files` / 元素 id SHALL 更新为编辑产物

#### Scenario: 脏状态关闭守卫

- **WHEN** 编辑态有未保存改动时用户关闭页签 / 离开
- **THEN** SHALL 弹出拦截提示，确认放弃后才关闭

#### Scenario: 超限整体失败

- **WHEN** 编辑源超过 32MB
- **THEN** 打开 / 进入编辑 SHALL 整体失败并聚合一条告警，SHALL NOT 产生部分结果

#### Scenario: 撤销重做快捷键

- **WHEN** 编辑态内按 Ctrl+Z / Cmd+Z（或 Shift+Z）
- **THEN** 撤销 / 重做 SHALL 由编辑器生效（画布元素回退 / 恢复），App 全局撤销 SHALL NOT 劫持焦点或作用于其他编辑器；macOS 下 md 编辑器 Cmd+Z / Cmd+Shift+Z 撤销 / 重做 SHALL 同样生效（Ctrl 变体保留）
