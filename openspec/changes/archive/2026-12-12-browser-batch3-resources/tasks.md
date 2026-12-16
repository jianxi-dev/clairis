# browser-batch3-resources 任务清单

## 1. 票 1 · BR-12 页签休眠（两级降级）

- [x] 1.1 config：`browserSleep` 字段 + validate_config（正整数/A<B 校验/缺省回落）+ 快照
- [x] 1.2 Rust 休眠状态机：BrowserTabState 加 hidden_at/suspended/dormant；hide/show 登记；tick 调度器（暂停 JS 注入 / 销毁）；dormant 重建（show 时按 nav.cur 重载）+ 纯函数单测
- [x] 1.3 阈值热读取（config watcher 联动）+ useConfig 桥接核对
- [x] 1.4 测试：sleep_action 纯函数 4 条 + browserSleep 校验 4 分支 + 下载提示 e2e；销毁重建 mock 断言不可测（Rust 内部逻辑），真机验收覆盖

## 2. 票 2 · BR-13 下载处理

- [x] 2.1 spike：on_download 阻塞对话框可行性（卡线程则走 D3 降级方案：默认 ~/Downloads + 提示）
- [x] 2.2 Rust：on_download 挂接（Requested 对话框/destination 改写/缓存路径；Finished emit browser://download）+ 单测
- [x] 2.3 前端：browser://download 监听 → notifyApp 结果提示；e2e mock 桩 + 用例（确认/取消）

## 3. 收口

- [x] 3.1 `bash scripts/verify.sh` 全绿（独立 PW_DEV_PORT，规避 #2486 存量面干扰说明）（verify 全绿（#2486 存量 4 条除外））
- [x] 3.2 真机验收：下载全链路 ✓（直链/302 重定向、开始/完成提示、落盘）；休眠两级触发与取消下载未真机复核（有单测守护），记 follow-up
- [x] 3.3 `/opsx-archive` 归档 + requirements-status.md BR-12/13 回填（归档 + 台账 BR-12/13 回填）
