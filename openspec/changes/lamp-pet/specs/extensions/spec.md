## ADDED Requirements

### Requirement: X-4 灯宠消费端（asset / content 投影）

宿主 SHALL 在扩展快照（`ExtensionsSnapshot`）中投影灯宠消费端：灯宠皮肤 / 光晕素材（来自 `kind=asset` 包的 `contributes.assets`）与灯宠台词 / 典故 / 诗词 / 灯谜（来自 `kind=content` 包的 `contributes.content`）。灯宠消费端 SHALL 沿用既有 asset 层门（本地、限尺寸、无外链、无脚本）与 content 层净化展示（不渲染任意 HTML / 不执行脚本 / 不加载外链）。

灯宠状态→素材 id 与状态→台词池的映射 SHALL 是宿主行为，SHALL NOT 由 asset / content 包承载。素材 / 台词池缺失时 SHALL 回落内置默认并聚合告警。灯宠消费端 SHALL NOT 新增 `kind`、SHALL NOT 改 manifest schema。

#### Scenario: 灯宠素材投影

- **WHEN** 宿主扫描扩展包
- **THEN** `ExtensionsSnapshot` SHALL 投影灯宠素材（asset 包中标记为灯宠用途的素材项），供灯宠按状态选择

#### Scenario: 灯宠台词投影

- **WHEN** 宿主扫描扩展包
- **THEN** `ExtensionsSnapshot` SHALL 投影灯宠台词 / 典故 / 诗词 / 灯谜（content 包的对应 type），供灯宠按状态取用

#### Scenario: 灯宠素材缺失回落

- **WHEN** 当前状态对应的灯宠素材 id 在已安装 asset 包中不存在
- **THEN** 灯宠 SHALL 回落内置默认素材并聚合一条告警，SHALL NOT 崩溃或空白
