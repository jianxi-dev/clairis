## MODIFIED Requirements

### Requirement: 音视频静音与音频收尾

音视频的静音状态 SHALL 按文件（页签）独立控制，SHALL NOT 共用全局状态，且 SHALL 跨播放/暂停/换源/重载保持。静音与暂停 SHALL 立即生效（≤100ms 内无可听见声音残留）；静音 SHALL NOT 暂停播放。音频文件打开与重载 SHALL NOT 自动播放（与视频一致，保持暂停态）。同一播放器同一时刻 SHALL 只存在一路声音（SHALL NOT 出现双声道/叠加播放）。播放列表 SHALL 自动识别文档同级目录下的音频文件。

#### Scenario: 独立静音与收尾

- **WHEN** 文档含两个音视频页签，用户静音第一个
- **THEN** 第二个 muted 仍为 false；第一个 muted 为 true 且仍在播放（不暂停）、100ms 内无声音残留；同目录 3 个音频时列表项数为 3

#### Scenario: 音频静音不暂停

- **WHEN** 用户在音频播放中点击静音
- **THEN** muted SHALL 为 true、播放 SHALL 继续（paused 为 false）、100ms 内 SHALL 无声音；取消静音 SHALL 恢复出声且不重启播放

#### Scenario: 音频打开与重载不自动播放

- **WHEN** 用户打开一个音频文件，或切走后重新切回
- **THEN** 音频 SHALL 保持暂停态（paused 为 true），SHALL NOT 自动发声

#### Scenario: 音频暂停立即无声

- **WHEN** 用户在音频播放中点击暂停
- **THEN** paused SHALL 为 true，100ms 内 SHALL 无可听见声音残留

#### Scenario: 静音状态跨播放保持

- **WHEN** 音频静音后暂停再播放，或换源后重新播放
- **THEN** muted SHALL 仍为 true，SHALL NOT 恢复出声

#### Scenario: 同一时刻单路声音

- **WHEN** 音频暂停后再次点击播放
- **THEN** 播放器 SHALL 只存在一个出声的媒体元素（SHALL NOT 出现双声道叠加）
