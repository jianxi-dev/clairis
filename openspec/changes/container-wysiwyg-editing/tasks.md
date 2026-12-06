## 1. 嵌套编辑器原语

- [ ] 1.1 `container-editor.ts`：新增 `openContainerEditor` 原语，创建/复用/销毁嵌套 CM6 `EditorView`，`StateField + EditorView.decorations.from`，`eq` 冻结
  - 用户可见：无直接变化（原语内部）
  - 单测：`src/__tests__/editor/container-editor.test.ts` — 创建、dispatch 后 doc 正确、`findFromDOM` 找回、destroy 无异常
  - **数据面**: 无

- [ ] 1.2 `editorDecorations` 增加 `disable?: ReadonlySet<...>` 开关，`buildDecorationSet` 按集合跳过模块（至少 `columns`/`frontmatterHide`）；`fullDecorations` 支持裁剪选项
  - 用户可见：无直接变化
  - 单测：关闭 `columns` 时装饰集合不含分栏 replace 范围
  - **数据面**: 无

## 2. 分栏接入

- [ ] 2.1 分栏 `openColumnEditor` 改用 `openContainerEditor`（嵌套 CM6，排除 columns 装饰、注入图片/mermaid 解析器），替换 `.cm-column-editor` textarea
  - 用户可见：点入某栏后可在栏内所见即所得编辑（标题/列表/任务续行/图片/代码）
  - 单测改写：`src/__tests__/editor/columns.test.ts` — 点栏开内嵌编辑器、任务续行、写回源码
  - **数据面**: 无

- [ ] 2.2 分栏写回与防双活：内容指纹定位 + 单事务写回 `rebuildColumns`；打开期间 `columnsRebuildFrozen` 冻结；同一时刻仅一个编辑器
  - 用户可见：位移后提交不丢字；同时只一个编辑窗口
  - 单测：位移后提交落对栏、`.cm-container-editor` 唯一
  - **数据面**: 无

## 3. 高亮/标注接入

- [ ] 3.1 callout 正文 `openCalloutEditor` 改用 `openContainerEditor`（嵌套 CM6），替换 `.cm-callout-editor` textarea；标题编辑保留 input 或同源富文本
  - 用户可见：点入高亮/标注正文后所见即所得编辑（任务续行、图片、块级格式），显示态不变
  - 单测改写：`src/__tests__/editor/callout-decorations.test.ts`、`callout-title-edit.test.ts`
  - **数据面**: 无

- [ ] 3.2 callout 写回沿用 dirty map + `flushCalloutEdits`；防双活与冻结对齐分栏
  - 用户可见：提交后源码正确、其余字节不变
  - 单测：写回正确、多行/块级内容保留
  - **数据面**: 无

## 4. 样式与 e2e

- [ ] 4.1 `src/styles/editor.css` 新增 `.cm-container-editor` 样式（无边框、透明底、高度自适应、与正文排版一致）；确保所有新 `cm-*` 类有对应 CSS（manifest）
  - 用户可见：内嵌编辑器融入容器，无明显双边框/错位
  - 验证：`bash scripts/css-manifest-check.sh`（或 verify.sh 内对应步骤）通过
  - **数据面**: 无

- [ ] 4.2 e2e 改写 + 新增：分栏/高亮块焦点进入、任务续行、图片渲染、块级格式、IME、斜杠菜单锚定、提交源码正确；引用块富文本编辑回归
  - 用户可见：真实浏览器中容器内编辑体验与正文一致
  - e2e：`e2e/columns-editor.spec.ts`、`e2e/callout-editor.spec.ts` 改写；新增 `e2e/container-wysiwyg.spec.ts`
  - **数据面**: 无

- [ ] 4.3 真机验证：`npm run tauri dev` 手动点分栏/高亮块编辑，确认 WKWebView 焦点/滚动锚定/IME；交付说明标注「需真机确认」
  - 用户可见：桌面应用内编辑正常
  - 证据：真机截图/`crop-debug.log` 或手测记录
  - **数据面**: 无
