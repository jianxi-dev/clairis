# 用户图形库（user-shape-library）

- 来源：用户 2027-01-02 要求图形库支持用户通过 AI 自行增补删减，并按 change 流程实现；随后补充“中国热门图标较少、Orca 图标为空、涉版权商用问题不收录、排序先暂停”。
- Spec issue：#3511
- 目标：新增用户级图形库数据面、AI 工具、drawio 合并与热刷新、设置页「图形库」入口；内置品牌补充至 226 并修复 Orca；仅收录 CC0/MIT 等明确许可来源；排序暂不调整。
- 范围：自定义品牌型 SVG 图形与内置品牌隐藏/恢复；不含任意 stencil 自定义/云端同步/物理删除内置资产。
- 验收：见 `openspec/changes/user-shape-library/specs/reading/spec.md`、`anchors.md`。
