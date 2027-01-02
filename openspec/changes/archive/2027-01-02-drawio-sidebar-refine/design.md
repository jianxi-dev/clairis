# Design — drawio 左侧栏二轮反馈

## 决策

### D1 三操作图标尺寸、形态与颜色

- 三个图标按钮由 26px/16px 调整为 **22px 点击区 / 14px SVG 图形**，间距 1px，保持右下角可点击。
- 折叠所有：使用向内对角线箭头（minimize-2，路径 `M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7`），表达「收拢」；展开所有：向外箭头（maximize-2，路径 `M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7`）；更多图形保持加号。
- 默认颜色使用次文本灰色（`--secondary-text-color` / `--dark-secondary-text-color`），hover 变主文本色并加高亮底；不默认使用主色/深色强调。

### D2 便笺本默认第一位与磁贴拖拽排序

- 无已保存 `mxSettings.getLibraryOrder()` 时，安装导航后将 `L.scratchpad` 的标题与内容节点移动到所有 palette 之前，确保磁贴与瀑布默认第一项都是便笺本。
- 磁贴顺序改为读取 DOM 中 palette 的当前顺序（`Sidebar.getCurrentPaletteOrder()`），不再依赖 `Object.keys(palettes)` 插入顺序；瀑布展开顺序自动一致。
- 磁贴拖拽使用 pointer/mouse 事件：按下记录起点，移动超过 5px 才进入拖拽（避免误伤点击）；拖动中给拖动磁贴降低透明度、给悬停目标加高亮线；释放时按目标磁贴中点决定前后插入。
- 拖拽重排通过移动原 palette 的标题+内容节点（`title` + `wrapper`）实现，再调用 `sidebar.savePaletteOrder()` 保存原生 `libraryOrder`；包装 `savePaletteOrder` 在原生瀑布标题拖拽结束后也重建磁贴顺序，双向同步并持久化。

### D3 搜索图标原位与清除修复

- 移除上一轮 `pointer-events:none` 与左侧绝对定位；原生 `geSearchSidebar` 图标（搜索/清除共用 img）回到输入框内部右侧，位于三个操作图标之前。
- 输入框右侧留 24px 内边距给原生图标；图标绝对定位 `right` 基于操作区宽度 + 间距计算（或等价 flex 原位布局），保持 14px 显示尺寸与可点击。
- 点击原生清除后，补一个延迟同步监听：若输入框为空，移除 `biaoyue-searching` 并调用展开状态同步，恢复磁贴与之前已展开的多分类；由输入事件与清除事件两条路径都能退出搜索态。

### D4 磁贴常驻 + 多分类瀑布展开（对称）

- 取消独占单分类视图与「‹ 全部分类」返回条；磁贴网格始终显示在搜索栏下方，作为分类总览与快速操作入口。
- 磁贴点击 = 切换该分类展开/收起：展开时调用原生标题 click（按需懒加载）并保留磁贴可见；按 5px 阈值不将拖拽当点击。展开/收起可同时作用于多个分类。
- 展开的分类在原瀑布节点位置显示（标题 + 内容），在磁贴网格下方按当前分类顺序堆叠；折叠的分类隐藏标题与内容；展开时自动将新出现分类滚动到视口（留出吸顶搜索高度）。
- 折叠所有：收起所有可见分类并回到磁贴顶部；展开所有：展开所有可见分类（磁贴保留在顶部）；两者在磁贴页（未进入任何分类）即可点击生效。
- 磁贴 `aria-expanded` 与瀑布标题/内容的折叠状态双向同步：原生标题 click、折叠所有/展开所有、磁贴 click、搜索清空恢复都更新状态；各分类展开状态独立保留。
- 搜索态只显示结果：隐藏磁贴与所有 palette；清空/清除后按之前展开集合恢复。

### D5 回退与边界

- 导航初始化异常继续调用 `fallbackSidebarView()` 还原原瀑布视图、移除注入 UI 与恢复底栏；拖拽期间不触发折叠/点击。
- 不物理删除 palette 或旧版资产；不改品牌顺序与内容；保持 `mxSettings.libraryOrder` 为唯一排序持久化介质。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | design:D2/D3/D4 | — | 排序/清除/多分类展开行为以 D2–D4 为准 |
| 存储 | public/viewers/drawio/editor/biaoyue.html | sidebar.savePaletteOrder | 复用 drawio 原生 libraryOrder 持久化分类顺序，无新增数据文件 |
| 校验 | public/viewers/drawio/editor/biaoyue.html | collectPalettes | 排除 search/旧版/停用并按 DOM 顺序收集可见分类 |
| 桥接 | public/viewers/drawio/editor/biaoyue.html | installSidebarNavigation | 安装磁贴、拖拽、搜索清除同步与展开状态联动 |
| 消费 | public/viewers/drawio/editor/biaoyue.html | syncExpansionState | 磁贴 aria-expanded 与瀑布内容显隐双向同步 |
| 回滚 | public/viewers/drawio/editor/biaoyue.html | fallbackSidebarView | 初始化异常缺省回落原瀑布视图：移除注入 UI、还原原瀑布与底栏；git revert 可回滚 |
