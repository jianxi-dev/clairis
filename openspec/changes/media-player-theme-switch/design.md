# media-player-theme-switch 设计

## 背景

#1946 已把 ArtPlayer 的内部变量（`--art-background-color` / `--art-font-color` / `--art-widget-background` / `--art-theme` 等）接到 `--app-*` 语义 token，播放器表面因此跟随应用明暗主题。本次不改这套映射，只增加「媒体表面档位」：默认把播放器放在暗色 token 作用域里，另给一个「跟随应用」档恢复原行为。

## D1 配置形状与归一化

- Rust `AppConfig` 增 `media_theme: Option<String>`，serde camelCase → `mediaTheme`，`default` + `skip_serializing_if = "Option::is_none"`。
- 缺省 `None` 的语义 = `dark`（不是 `follow`）。前端归一化 `raw.mediaTheme === "follow" ? "follow" : "dark"`，未知值一律回落 `dark`。
- 因为字段缺省为 `None` 且隐藏序列化，补丁写边界的 `nested_defaults()` 必须登记 `"mediaTheme": null`，否则 `patch_config` 会把合法键误判为未知键（与 `bodyFont` 同一处理）。
- `validate_config` 用 `check_enum("mediaTheme", ..., &["dark", "follow"])`；非法值拒绝写入、不落盘。

## D2 媒体主题作用域（复用暗色词表，不复制色值）

`tokens.css` 的暗色块选择器由 `.dark` 扩为 `.dark, [data-media-theme="dark"]`，同一份暗色变量定义同时服务「应用暗色」与「媒体固定暗色」两个作用域——不新增颜色字面量，不产生第二套暗色真相源。

- 播放器容器与 `MediaPlayerHost` 外壳：固定暗色时挂 `data-media-theme="dark"`；跟随档不挂，继承应用主题。
- 应用本身处于深色时，跟随档从 `html.dark` 继承暗色；两档结果一致。

## D3 `body` 浮层同源取色

播放器的倍速、播放列表、快捷键说明、画面、字幕等自绘浮层会 `createPortal` 到 `document.body`，脱离播放器 DOM，无法继承容器的媒体作用域。处理：`VideoPlayer` 读取媒体档位，在 portal 外层包一个带同一 `data-media-theme="dark"` 的透明容器；浮层内部既有的 `var(--app-*)` 内联样式在该作用域内解析为暗色。

## D4 设置开关

- 位置：设置 → 外观 → 主题 区块，紧随主题按钮与「跟随系统外观」。
- 形态：复选开关「音视频固定暗色背景」，默认勾选。
- 映射：勾选 → `mediaTheme = "dark"`；取消 → `"follow"`。改动即时热应用并 `saveAppConfig()` 落盘。

## D5 测试与验证

- 单测：配置归一化（缺省/未知 → `dark`，`follow` 保留）；播放器在两种档位下是否挂媒体作用域；portal 浮层是否同源。
- 浏览器：浅色应用主题 + 缺省 → 播放器底色为暗色、控制条文字为暗色前景；设置关闭开关 → 立即变浅；深色应用主题下两档一致；重启（配置持久化）后开关状态与效果保持。
- 改写：既有 `player-theme` 用例中「浅色主题下播放器=浅色」的断言改为「默认暗色；跟随档浅色」。

## 数据面

| 落点 | 位置 | 载体/符号 | 判据 |
|---|---|---|---|
| 规格 | docs/design/system/spec.md | — | 只消费既有 `--app-*` 语义色，不新增色值；暗色词表复用同一份定义 |
| 存储 | src-tauri/src/config.rs | media_theme | `Option<String>`，camelCase 序列化为 `mediaTheme`，缺省 None 语义为 dark |
| 校验 | src-tauri/src/config.rs | validate_config | `check_enum` 仅接受 `dark|follow`，非法值拒绝且不落盘 |
| 桥接 | src/hooks/useConfig.ts | saveAppConfig | 读 store 的 `mediaTheme` 写盘；加载时未知值回落 `dark` |
| 消费 | src/components/Content/VideoPlayer.tsx | data-media-theme | 固定暗色时容器与 body 浮层同挂 `data-media-theme="dark"`；跟随档不挂 |
| 回滚 | snapshots/ | restore_config_snapshot | 写前快照，可一步恢复 `mediaTheme` |

## 风险与迁移

- 旧配置无 `mediaTheme`：归一化为 `dark`，即新默认；用户可显式改回 `follow`。
- `tokens.css` 选择器扩展只增加新作用域，`.dark` 原有行为不变；需回归应用三主题。
- 播放器主题 e2e 的旧断言会失败，属于预期改写，不是回归。

## 不做什么

- 不改文件卡片缩略图、网格与阅读空间缩略图。
- 不在播放器内新增快捷开关。
- 不新增第三套配色、不改图标库。
