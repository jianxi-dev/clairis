## ADDED Requirements

### Requirement: 播放列表交互与添加文件（反馈修正批）

播放列表项 SHALL 支持选中态：单击列表项 SHALL 仅置该行为选中（高亮），SHALL NOT 触发播放；双击列表项 SHALL 立即播放该项。「− 移除」SHALL 以选中行为目标；无选中项时 SHALL 回退移除当前播放项，且移除后当前播放 SHALL NOT 中断。播放列表头部「+」SHALL 语义为「添加文件」：点击 SHALL 弹出系统文件选择框（支持多选，过滤视频与音频扩展名），选中文件的绝对路径 SHALL 追加到当前播放列表并按目录键控持久化；已在列表中的路径 SHALL 跳过重复添加。SHALL NOT 保留「添加当前视频」的静默语义。头部 +/− 按钮 SHALL 以裸符号呈现（无边框、无背景填充），并保留点击热区与无障碍标签。

#### Scenario: 单击仅选中不播放

- **WHEN** 用户单击播放列表中未在播放的某一项
- **THEN** 该项 SHALL 呈现选中高亮，`video.paused` 状态 SHALL 保持不变

#### Scenario: 双击立即播放

- **WHEN** 用户双击播放列表中某一项
- **THEN** 该项 SHALL 立即开始播放且成为当前项

#### Scenario: 加号弹出文件选择并追加

- **WHEN** 用户点击播放列表头部「+」并在文件选择框选中 2 个视频文件确认
- **THEN** 播放列表 SHALL 追加这 2 个文件（已存在的路径 SHALL NOT 重复出现），列表持久化 SHALL 包含新路径

#### Scenario: 减号移除选中项

- **WHEN** 用户单击选中一项后点击「−」
- **THEN** 该项 SHALL 从列表移除；若该项不是当前播放项，当前播放 SHALL NOT 中断

#### Scenario: 头部按钮裸符号

- **WHEN** 用户查看播放列表头部 +/− 按钮
- **THEN** 按钮 SHALL NOT 有边框与背景填充，符号 SHALL 为裸 +/−，且均带无障碍标签

### Requirement: 随机播放切换一致性与提示视觉（反馈修正批）

循环模式处于随机播放时，上一集/下一集控制条按钮与 N/P 快捷键 SHALL 从「本轮未播」池随机选取下一项（排除当前项，SHALL NOT 固定落在顺序下一项），一轮播完后 SHALL 重开一轮且 SHALL NOT 连续播放同一项；手动点击列表某一项 SHALL 保持直达该项（手动指定不受随机影响）。随机播放态图标 SHALL 为通用交叉箭头 shuffle 形，与其他循环态图标同线宽同盒。亮度提示浮层 SHALL 只显示百分比文本（SHALL NOT 显示图标），其字体与内边距 SHALL 与音量提示一致。

#### Scenario: 随机模式下按 N 不落在顺序下一项

- **WHEN** 循环模式为随机播放且列表含 ≥3 项，用户按 N 切换下一集多次
- **THEN** 切换目标 SHALL 来自未播池且 SHALL NOT 恒为顺序下一项；一轮内 SHALL NOT 重复

#### Scenario: 上一集在随机模式下随机选取

- **WHEN** 循环模式为随机播放，用户点击上一集按钮
- **THEN** 切换目标 SHALL 来自未播池，SHALL NOT 恒为顺序上一项

#### Scenario: 手动点击列表项不受随机影响

- **WHEN** 循环模式为随机播放，用户双击列表中任一项
- **THEN** 播放器 SHALL 播放被双击的那一项

#### Scenario: 随机图标为通用 shuffle 形

- **WHEN** 用户查看循环模式按钮的随机态
- **THEN** 图标 SHALL 为交叉箭头 shuffle 形并注册于图标表（SHALL NOT 为内联临时形状）

#### Scenario: 亮度提示与音量提示同构

- **WHEN** 用户在视频左半屏滑动调整亮度
- **THEN** 提示浮层 SHALL 只含百分比文本且 SHALL NOT 含图标元素，样式 SHALL 与音量提示一致
