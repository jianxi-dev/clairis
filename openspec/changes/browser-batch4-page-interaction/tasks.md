# browser-batch4-page-interaction — Tasks

> 垂直切片：3 张功能票（1.1/2.1/3.1，1 task = 1 ticket）+ 收口段（不拆票）。
> 票 2.1/3.1 依赖票 1.1（注入桥）。QG-3 接线归属见各票步骤末行。
> QG-7：票 1.1 为 no-ui-impact 基建票（expand/prefactor 单独成条），票 2.1/3.1 用户可见。

## 1. 票 1.1 · JS 注入桥基建（no-ui-impact）

- [ ] 1.1 注入桥基建：guest→宿主单向消息通道 + 事件分发表 + e2e mock 桩
  - Rust：`biaoyue-bridge://` scheme 常量；decode_bridge_payload 纯函数（合法/非法/超长/非白名单 scheme 放行）+ 单测；BRIDGE_JS 常量（幂等哨兵 + `window.__biaoyueBridge.post`）挂 `initialization_script`；`on_navigation` 拦截该 scheme（return false 取消 + 解码 + `app.emit("browser://bridge")`）；业务导航不误伤单测
  - 前端：BrowserView.tsx 监听 `browser://bridge` 分发表（type=find/context 路由，未消费类型静默忽略）+ dev-only 探针日志
  - e2e：`e2e/tauri/browser-bridge.spec.ts`（tauri mock 套件——mock 桩依赖 playwright.tauri.config.ts 注入 __mock_emit__；tasks 初稿误写顶层路径，此处为有理由的修正）
  - 接线归属：桥 emit 与分发表在本票接线（browser_cmd.rs builder + BrowserView.tsx）；票 2.1/3.1 仅消费既有通道

## 2. 票 2.1 · BR-14 页内查找（blocked by 票 1.1）

- [ ] 2.1 ⌘F 分流打开页内查找条：高亮 + 计数 + 跳转 + 清除
  - guest find 脚本（经桥注入）：文本节点包 mark（渲染上限 500 虚拟化）+ 计数回传 + goto/clear；高亮/计数纯逻辑抽可单测模块
  - 键位分流：⌘F 按 `fileKind === 'browser'` 打开查找条（编辑器搜索浮窗不动、不新增注册）；核实键位版本机制是否需 bump 并记录结论
  - 查找条 UI：输入/计数「当前/总数」/Enter·Shift+Enter 跳转/Esc·关闭清除；unwrap 恢复原 DOM；页面语义不动
  - 测试：vitest 分流单测 + `e2e/browser-find.spec.ts`（mock 桥消息：出现/计数/清除无残留）
  - 真机验收项：bilibili 长页高亮性能（dev 探针回贴日志）
  - 接线归属：查找条挂 BrowserView.tsx；guest 脚本经票 1.1 通道注入，无新通道

## 3. 票 3.1 · BR-15 右键菜单（blocked by 票 1.1）

- [ ] 3.1 context 采集 + 自绘菜单 + 固定动作集
  - guest context 采集：`contextmenu` capture + linkUrl/imgSrc/选区（截断 2KB）+ preventDefault；采集逻辑抽纯函数单测
  - 自绘菜单：主 webview 鼠标位置渲染（复用菜单组件 + createPortal）+ 点击外部/滚动/切页签关闭；动作集固定（链接：新页签打开/复制链接地址；图片：复制图片地址；选区：复制选区；空白：后退/前进/刷新按栈态置灰）
  - 动作执行：新页签走 `newBrowserTab`；复制地址走前端剪贴板；复制选区经桥回传文本；后退/前进/刷新走既有命令；执行后菜单关闭页面状态不破坏
  - 测试：vitest 菜单状态机 + `e2e/browser-context-menu.spec.ts`（mock context 消息：出现/动作/置灰）
  - 真机验收项：preventDefault 后拼写/输入法影响评估（design D3 降级预案）
  - 接线归属：菜单渲染挂 BrowserView.tsx；动作复用既有命令与票 1.1 通道，无新通道

## 4. 收口（不拆票）

- 4.1 `bash scripts/verify.sh` 全绿（独立 PW_DEV_PORT；Bash 一律绝对路径防 cwd 漂移）
- 4.2 真机验收：桥消息到达 + 查找高亮/跳转/清除 + 右键菜单全动作集 + 输入法影响评估（dev 探针回贴日志，headless 绿灯不作验收）
- 4.3 `/opsx-archive` 归档 + requirements-status.md BR-14/15 回填
