## ADDED Requirements

### Requirement: 标题栏面板切换图标

应用 SHALL 在 macOS 原生红绿灯右侧的窗口控件避让区内提供「左边栏」切换图标，并在窗格最右侧提供全局唯一「右边栏」切换图标；两图标 SHALL 在所有场景可见、位置稳定，SHALL NOT 压住红绿灯或页签。

#### Scenario: 图标不与红绿灯重叠

- **WHEN** 窗口以 Overlay 标题栏渲染且阅读空间栏为隐藏态
- **THEN** 「左边栏」图标 SHALL 位于红绿灯右侧避让区内、「右边栏」图标 SHALL 位于窗格最右，二者均 SHALL NOT 与红绿灯或页签重叠
