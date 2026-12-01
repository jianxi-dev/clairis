## MODIFIED Requirements

### Requirement: C-6 视频预览播放器（画中画子句修订）

应用 SHALL 以自绘置顶迷你窗提供画中画：点击画中画控件 SHALL 打开一个 Tauri 置顶 WebviewWindow（`always_on_top`，主窗口失焦时 SHALL 保持最前），窗内 SHALL 渲染视频精简视图（画面 + 可拖进度条 + 播放/暂停 + 关闭）。迷你窗打开期间，主窗口对应画面 SHALL 隐藏且主播放实例 SHALL 暂停（SHALL NOT 出现双音轨）；迷你窗内的播放/暂停与进度拖动 SHALL 与主窗口状态双向同步；关闭迷你窗 SHALL 把画面恢复到主窗口原位并保持迷你窗关闭时的播放进度。SHALL NOT 调用浏览器原生画中画（`togglePictureInPicture` 调用数 SHALL 严格等于 0）。单文档单例语义保持：同一时刻 SHALL 只存在一个迷你窗；对另一个视频发起画中画 SHALL 替换当前迷你窗内容（先关闭旧源再加载新源）。

#### Scenario: 点击画中画打开置顶迷你窗

- **WHEN** 用户点击播放器画中画控件
- **THEN** 应用 SHALL 创建/复用置顶迷你窗并在窗内播放当前视频，主窗口画面 SHALL 隐藏且无声双播

#### Scenario: 迷你窗内拖动进度生效

- **WHEN** 用户在迷你窗内拖动进度条
- **THEN** 播放位置 SHALL 立即跳转（`currentTime` 变化）且主窗口记录的进度 SHALL 同步更新

#### Scenario: 迷你窗内播放暂停同步

- **WHEN** 用户在迷你窗内点击播放/暂停
- **THEN** 迷你窗与主窗口的播放状态 SHALL 一致

#### Scenario: 关闭迷你窗恢复主窗口

- **WHEN** 用户关闭迷你窗
- **THEN** 主窗口画面 SHALL 恢复显示，播放进度 SHALL 等于迷你窗关闭时刻的进度

#### Scenario: 原生画中画调用归零

- **WHEN** 用户以任意路径触发画中画
- **THEN** `requestPictureInPicture`/`togglePictureInPicture` 的调用数 SHALL 严格等于 0

#### Scenario: 单例替换

- **WHEN** 迷你窗播放视频 A 期间，用户对视频 B 发起画中画
- **THEN** SHALL 只存在一个迷你窗且其内容 SHALL 替换为视频 B
