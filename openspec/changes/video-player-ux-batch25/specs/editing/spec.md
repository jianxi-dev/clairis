## MODIFIED Requirements

### Requirement: 音视频静音与音频收尾

音视频的静音状态 SHALL 按文件（页签）独立控制，SHALL NOT 共用全局状态。静音 SHALL 立即生效（≤100ms 内无可听见声音残留），音视频 SHALL 行为一致：静音 SHALL NOT 暂停播放——音频静音后 SHALL 继续播放且无声；播放列表 SHALL 自动识别文档同级目录下的音频文件。

#### Scenario: 独立静音与收尾
- **WHEN** 文档含两个音视频页签，用户静音第一个
- **THEN** 第二个 muted 仍为 false；第一个 muted 为 true 且仍在播放（不暂停）、100ms 内无声音残留；同目录 3 个音频时列表项数为 3（A-6.1–A-7.2）

#### Scenario: 音频静音不暂停

- **WHEN** 用户在音频播放中点击静音
- **THEN** muted SHALL 为 true、播放 SHALL 继续（paused 为 false）、100ms 内 SHALL 无声音；取消静音 SHALL 恢复出声且不重启播放
