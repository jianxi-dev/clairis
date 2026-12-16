# browser-tab Specification — Delta（browser-batch3-resources）

## ADDED Requirements

### Requirement: BR-12 页签休眠（两级降级）

browser 页签进入隐藏态（切换走 / 全屏遮挡）时应用 SHALL 记录隐藏起始时间，并按两个阈值降级：① 隐藏超过阈值 A（默认 30 分钟）SHALL 注入 JS 暂停页内媒体与动画；② 隐藏超过阈值 B（默认 24 小时）SHALL 销毁子 webview，页签保留 URL、标题与自建导航栈，用户切回时 SHALL 以当前 URL 重建子 webview 并重放导航栈到当前页。阈值 A/B SHALL 为可配置项并给出默认值；休眠状态 SHALL 不影响页签数据（保存/序列化跳过 browser 页签的既有语义不变）。

#### Scenario: 长时间隐藏后暂停媒体

- **WHEN** browser 页签隐藏超过阈值 A
- **THEN** 该页签的页内视频/动画 SHALL 被暂停，页签与子 webview 保持存活

#### Scenario: 超长隐藏后销毁重建

- **WHEN** browser 页签隐藏超过阈值 B 后用户切回
- **THEN** 子 webview SHALL 被重建并加载休眠时的当前 URL，后退/前进按钮态与休眠前一致（栈重放）

#### Scenario: 阈值可配置

- **WHEN** 用户在配置文件中把阈值 B 调小
- **THEN** 休眠销毁 SHALL 按新阈值生效，非法阈值 SHALL 被校验拒绝并回落默认值

### Requirement: BR-13 下载处理

子 webview 触发文件下载时，应用 SHALL 将下载落盘到系统下载目录（默认保留站点建议的文件名），完成后 SHALL 给出成功/失败提示。下载 SHALL 不影响当前页导航状态。「保存位置对话框」列为后续增强（spike 结论：阻塞式对话框不可在主线程调用，异步方案待研究，见 design D3）。

#### Scenario: 下载到下载目录

- **WHEN** 用户点击页内下载链接
- **THEN** 文件 SHALL 落盘到系统下载目录，完成后应用 SHALL 提示下载结果

#### Scenario: 下载失败提示

- **WHEN** 下载过程失败
- **THEN** 应用 SHALL 给出失败提示，当前页保持不变
