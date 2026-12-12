# browser-batch3-resources 任务清单

## 1. 票 1 · BR-12 页签休眠（两级降级）

- [ ] 1.1 config：`browserSleep` 字段 + validate_config（正整数/A<B 校验/缺省回落）+ 快照
- [ ] 1.2 Rust 休眠状态机：BrowserTabState 加 hidden_at/suspended/dormant；hide/show 登记；tick 调度器（暂停 JS 注入 / 销毁）；dormant 重建（show 时按 nav.cur 重载）+ 纯函数单测
- [ ] 1.3 阈值热读取（config watcher 联动）+ useConfig 桥接核对
- [ ] 1.4 测试：vitest 配置桥接用例；e2e mock（browser_hide/show + 模拟超阈值断言销毁重建调用）

## 2. 票 2 · BR-13 下载处理

- [ ] 2.1 spike：on_download 阻塞对话框可行性（卡线程则走 D3 降级方案：默认 ~/Downloads + 提示）
- [ ] 2.2 Rust：on_download 挂接（Requested 对话框/destination 改写/缓存路径；Finished emit browser://download）+ 单测
- [ ] 2.3 前端：browser://download 监听 → notifyApp 结果提示；e2e mock 桩 + 用例（确认/取消）

## 3. 收口

- [ ] 3.1 `bash scripts/verify.sh` 全绿（独立 PW_DEV_PORT，规避 #2486 存量面干扰说明）
- [ ] 3.2 真机验收：休眠两级触发（临时调小阈值）、销毁重建后栈态、下载全链路、取消下载
- [ ] 3.3 `/opsx-archive` 归档 + requirements-status.md BR-12/13 回填
