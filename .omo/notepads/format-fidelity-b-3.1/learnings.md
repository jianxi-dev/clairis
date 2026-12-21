
## #2989 / 3.1 EXCALIDRAW 选定路径渲染（增强自研 SVG）

- 回退路径已定：`@excalidraw/excalidraw` 命中审计 runtime resources 门（字体 CDN esm.sh + 46.8MB 包体），增强自研 SVG 是唯一路径；勿再评估官方导出。
- Rust 解析层是过滤/校验的唯一真相源：`isDeleted` 在 `parse_excalidraw_scene` 循环开头 `continue`（不进 elements、不计 unknown 告警）；`files` 走独立 `parse_files`，只接受 `data:image/` 前缀 + 单文件 ≤2MB，超限/非图 skip + `state.warn`。前端只做防御性兜底 `filter(el => !el.isDeleted)`，不重复校验大小。
- serde 向后兼容靠 `Option` + `skip_serializing_if`：新字段缺失时 JSON 不出现，mock 旧场景（无新字段）不破。`ExcalidrawScene.files` 用 `#[serde(default, skip_serializing_if = "Vec::is_empty")]`。
- 箭头 marker 用 `<defs><marker>` + `marker-start`/`marker-end` 引用；marker id 必须唯一，用 React `useId()` 净化后加元素索引做前缀，防多元素/多实例冲突。
- 旋转 `rotate(angle cx cy)` 的 cx/cy 是元素中心（`x+width/2, y+height/2`），不是 origin；对 rect/ellipse/diamond/image/polyline 统一加 `transform`。
- 虚线值与 Excalidraw 官方近似：dashed `12 8` / dotted `2 6`；solid 不输出 `stroke-dasharray`（输出 null 让 React 省略属性）。
- 测试夹具常见坑：`fontFamily` 在 Excalidraw 是**字符串 id**（如 "Comic Shanns"），不是数字；写测试别用数字否则 `opt_str` 返回 None。
- 端口纪律：本票专用 1434；跑 playwright 前 `lsof -ti:1434 | xargs kill` 清场，跑完再清。dev server 用 `VITE_DEV_PORT=1434 npm run dev` 后台起，探针结束 kill。
- e2e 既有 3 条 `expectNoModeToggleInMenu` 失败是**预存在**（stash 后基线同样失败），与本票无关（疑似并行 change viewer-feedback-1221 影响 pane-mode）；本票新增用例通过，不回归。
- `.artifacts/` 在 `.git/info/exclude` 第 18 行被本地排除，但仓库惯例是证据文件强制跟踪（历史 1751 个 artifact 已跟踪，含 state-coverage.json）；交付证据需 `git add -f .artifacts/...`。
