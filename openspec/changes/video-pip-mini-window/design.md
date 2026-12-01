## Context

现状：画中画为 Chromium 原生 PiP（`togglePictureInPicture`），ArtPlayer `pip: false` + 自定义 pip 控制按钮（`VideoPlayer.tsx` :998/:1052）。置顶窗口先例：捕获浮层由 `WebviewWindowBuilder` 创建（`src-tauri/src/lib.rs:89`，`always_on_top(true)`），capabilities `windows: ["main", "overlay"]`。视频播放为 `media://` 协议 Range 流（Rust 侧协议处理，子窗口同样可用）。主窗口与子窗口通信走 Tauri 事件/invoke。

约束：网页全屏时播放器移入 body 的现有行为不得破坏；#1862 的画面点击模型与控制条白名单不变；播放器实例较多（每格独立），迷你窗必须与主窗口播放器共享同一份状态而非第二个播放实例。

## Goals / Non-Goals

**Goals:**

- 置顶迷你窗替换原生 PiP：失焦保持最前、窗内可拖进度/播放暂停、关闭回主窗恢复画面与进度。
- 状态单源：主窗口播放器仍是唯一播放实例；迷你窗是「带控制条的远程视图」，避免双实例双声。
- 原生 PiP 调用数归零。

**Non-Goals:**

- 文件悬浮小窗（已有悬浮预览窗）；迷你窗标题栏自动隐藏（用户明确暂缓）。
- 迷你窗内播放列表/字幕/倍速面板（保持精简）。
- 多画中画并存。

## Decisions

1. **窗口壳**：新建 label `pip-mini` 的 `WebviewWindowBuilder`，`always_on_top(true)` + `decorations(false)`，初始尺寸约 480×270，关闭走既有浮层生命周期模式；`capabilities/default.json` 的 `windows` 数组追加 `pip-mini`。
2. **远程视图而非第二实例**：迷你窗渲染精简视图（`<video>` 由主窗口媒体流桥接呈现不可行——跨窗口 `<video>` 元素不可共享；改为迷你窗内独立 `<video>` 元素挂同一 `media://` URL，主窗口播放器在迷你窗打开期间隐藏画面并 **暂停自身渲染输出**：主实例 `pause()`，迷你窗实例接管播放；关闭时主实例恢复并 seek 到迷你窗进度）。理由：跨窗共享 media 元素无标准方案；双实例 + 主侧隐藏是 WKWebView 下最稳路径，进度经状态桥对齐，用户感知为同一会话。
3. **状态桥**：主→迷你窗传（源 URL、起始进度、**播放态**——打开时保持主窗口打开前的播放态语义）；迷你窗→主窗口回传（currentTime 300ms 节流、播放/暂停、关闭事件）。事件桥以 **ownerId 过滤**实现定向：`open_pip_mini`/`close_pip_mini` 携带发起播放器实例的 ownerId，桥接事件（`pip-mini-source`/`pip-mini-progress`/`pip-mini-play-state`/`pip-mini-close`）均带 ownerId，主窗口各播放器实例只响应与自身 ownerId 匹配的事件（多格互不串扰；迷你窗全局单例，同一时刻只有一个 owner）。关闭回主窗 SHALL 恢复迷你窗关闭时刻的播放态与进度（双向同步条款的直接推论；与 C-6「打开文件不自动播放」不冲突——PiP 是已播放会话的交接而非新打开）。
4. **单例**：打开前先关闭既有 `pip-mini`（或复用同一窗口换源）；对另一视频发起画中画 = 窗内换源 + 进度重置（沿用主 spec 单例条款语义）。
5. **原生 PiP 移除**：删除 `togglePictureInPicture`/`pictureInPictureElement` 相关代码路径；pip 按钮点击 → 打开/关闭迷你窗；快捷键覆盖同步更新。
6. **进度拖动**：迷你窗内自绘进度条（input range 或现有进度组件精简版），拖动 → seek 迷你窗实例 + 节流回传主窗口。

## 数据面

> 本批命中信号：图标（pip 按钮行为变更，图标沿用不新增）。无新增配置字段与持久化变更。按 `docs/agents/data-surface.md` 六栏表登记。

| 落点 | 位置 | 载体 / 符号 | 判据 |
|---|---|---|---|
| 规格 | design-system:§2 | — | pip 图标沿用既有自绘形（尺寸/线宽不变）；迷你窗关闭按钮同 §2.1–§2.4 规则 |
| 存储 | src-tauri/capabilities/default.json | pip-mini | `windows` 数组含 `pip-mini`；无新增配置文件与字段 |
| 存储 | src-tauri/src/commands/pip_mini.rs | PIP_MINI_LABEL | 窗口 label 常量（单例键）；创建参数 always_on_top/无装饰 |
| 校验 | src-tauri/src/commands/pip_mini.rs | get_webview_window | 单例守卫：已存在则复用换源（reused=true）不新建；URL 构造纯函数 `pip_mini_url` 带单测 |
| 桥接 | src/components/PipMiniWindow.tsx | pip-mini-source | 主→迷你源注入事件（URL + 起始进度）；关闭回传 time |
| 消费 | src/components/Content/VideoPlayer.tsx | open_pip_mini | pip 按钮/热键 → open/close 命令；主窗画面隐藏/恢复；原生 PiP 调用数严格 0 |
| 回滚 | snapshots/ | restore_config_snapshot | 无配置写入；revert PR 一步回滚，回滚前经确认卡确认（窗口为会话态、无持久化，快照机制沿用缺省回落） |

## Risks / Trade-offs

- **双实例进度对齐**：迷你窗接管期间主实例暂停，关闭时 seek 回传进度——节流同步间隔内的进度可能回退 ≤300ms，可感知但可接受；真机确认项。
- **e2e 无法驱动真实 OS 窗口**：Playwright 是浏览器层，窗口创建经 tauri-mock 桩断言 invoke 调用与前端状态；真实置顶/拖动需真机确认（交付说明标注）。
- **WKWebView 多窗口差异**：置顶层级、焦点、事件路由平台差异大，全量真机走查列入交付检查清单。
- **网页全屏 + 迷你窗**：网页全屏态打开迷你窗的行为——迷你窗本就置顶，允许；主窗口画面隐藏逻辑与全屏态共存需真机确认。
