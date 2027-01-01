# drawio 编辑态离线探针（drawio-editing 4.1 / QG-6）

- 探针时间：2027-01-01T05:17:36.514Z
- 应用：http://localhost:1424（dev server 1424）
- 夹具：`/Users/test/offline-probe.drawio`（mock 磁盘模型）
- 路径：打开只读 → 编辑 → 拖形状输字 → ⌘S 保存 → 退出编辑

## 结论

- **编辑态 + 保存态远程请求总数：0**（严格等于 0 为通过）
- console error：0
- CSP 违规：0

## 分相计数

| 阶段 | 远程请求数 |
|---|---|
| boot | 0 |
| open-readonly | 0 |
| enter-edit | 0 |
| edit-shape | 0 |
| save | 0 |
| exit-edit | 0 |

## 远程请求清单

（无）

## console error 清单

（无）

## CSP 违规清单

（无）
