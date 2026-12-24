---
title: Excalidraw 编辑引擎真机验证清单
type: delivery
status: accepted
last_updated: 2026-12-24
source_of_truth: supporting
---

# Excalidraw 编辑引擎真机验证清单（excalidraw-editor 3.1 / #3171）

> 状态约定：`[x]` 已验证通过 ｜ `[ ]` 需真机确认（headless 无法覆盖 WKWebView / Tauri 实机行为）
> 本清单覆盖 spec #3161 输入对账 #8 的真机项与 1.1–2.4 各票累积的真机待验证项。
> 真机环境：`npm run tauri dev`（WKWebView，macOS）于 `/Users/mason/ToHighs/clairis-excalidraw-editor` worktree。

## 一、首开与冷启动

- [ ] 冷启动后打开 `.excalidraw` 文件：只读预览首帧出现时间（编辑 chunk 不加载，1.1 断言仅 headless 有效）
- [ ] 首次点「编辑」：官方引擎 chunk 动态加载完成时间（dist 增量 +8.27MB，chunk 按需；真机磁盘 IO 与 WKWebView 编译耗时待测）
- [ ] 首次编辑落笔延迟（官方引擎初始化 + 字体度量）
- [ ] 四格式冷启动连续打开（内存驻留与 keep-alive 页签回收）

## 二、字体与文本

- [ ] 7 个拉丁字族本地加载（`/excalidraw-assets/fonts/`，24 woff2 368,908 B）；DevTools Network 面板确认无远程字体请求
- [ ] Xiaolai CJK 场景：中文文本元素走系统字体回退（`local:<family>`），无缺字方块
- [ ] 文本编辑 IME：中文输入法在官方文本元素内编辑（组字 / 上屏 / 撤销）
- [ ] roughjs 手绘风在 WKWebView 的字体度量与 headless Chromium 差异（字形宽度影响换行）

## 三、编辑与保存

- [ ] ⌘S 保存（Tauri 实机全局快捷键注册；headless 走 store 桥）
- [ ] 保存后磁盘字节（merge 保真：原 source / 未知顶层字段保留）
- [ ] 冲突场景：外部改文件后 ⌘S → 可读冲突提示、磁盘不被覆盖
- [ ] 32MB 超限文件真实读入（Rust 拒绝路径；headless 是 mock 注入文案）
- [ ] `.excalidraw.md` Obsidian 真实文件（iCloud 路径、CRLF）打开 / 编辑 / 保存回写
- [ ] `.excalidraw.svg` / `.png` 官方导出产物（Excalidraw 桌面版「Embed scene」导出）打开与再编辑
- [ ] PNG 保存（canvas exportToBlob 在 WKWebView 的行为；大图内存占用）
- [ ] 未保存关闭拦截浮层（页签 × / ⌘W；WKWebView 渲染与焦点归还）
- [ ] 导出 SVG/PNG 另存对话框（rfd 宿主对话框在实机的表现；`.excalidraw.svg` 走兜底滤镜分支）

## 四、内嵌白板（Markdown）

- [ ] `![alt](x.excalidraw)` 内嵌块在 WKWebView 的滚动 / 点击（CM6 widget 事件穿透）
- [ ] 「编辑白板」打开页签 + 自动进编辑（`open-excalidraw-edit` 事件链路）
- [ ] 内嵌块在预览态（PreviewView hydrate）的渲染

## 五、剪贴板与系统交互

- [ ] 复制粘贴元素（官方引擎内部剪贴板 + 系统剪贴板）
- [ ] 从 Excalidraw 桌面版复制场景粘贴进标月编辑器
- [ ] 拖入 `.excalidraw` / `.excalidraw.md` / `.excalidraw.svg` / `.excalidraw.png` 到窗口（复合扩展名识别）
- [ ] 全屏 / 分屏下编辑画布尺寸自适应（ResizeObserver 在 WKWebView）

## 六、回归守卫（headless 已覆盖，真机不需重测）

- 只读四格式打开、编辑保存、取消、冲突拒收、关闭拦截、导出另存、内嵌零 chunk：e2e 24 条 + QG-5/QG-6 探针（Chromium headless）
- Rust 编解码与边界：cargo 89 单测（LZString 双向、PNG chunk、32MB、原子写）

---

## 执行记录

| 日期           | 环境                    | 结果                                                                |
| -------------- | ----------------------- | ------------------------------------------------------------------- |
| （待真机执行） | WKWebView / Tauri macOS | 未执行——本清单交付时所有 WKWebView 项均为「需真机确认」，无伪造结果 |
