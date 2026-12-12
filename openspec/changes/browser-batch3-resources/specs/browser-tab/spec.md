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

子 webview 触发文件下载时，应用 SHALL 弹出保存位置对话框；用户确认后 SHALL 将下载落盘到所选位置（改写 `on_download` 的 destination），完成后 SHALL 给出成功/失败提示；用户取消对话框 SHALL 取消该下载。下载 SHALL 不影响当前页导航状态。

#### Scenario: 下载到所选位置

- **WHEN** 用户点击页内下载链接并在保存对话框中选择位置
- **THEN** 文件 SHALL 落盘到所选位置，完成后应用 SHALL 提示下载结果

#### Scenario: 取消下载

- **WHEN** 用户在保存对话框中点取消
- **THEN** 该下载 SHALL 被取消，当前页保持不变且无失败提示
