# impl-notes — #2772 任务 5.3 规格同步

- 变更：`viewer-document-foundations`（parent #2760）
- 工作树：`/Users/mason/ToHighs/clairis-format-viewer`，分支 `feat/spec-sync`
- 票：https://github.com/jianxi-dev/clairis/issues/2772
- 性质：`no-ui-impact`（仅文档）

## 一、治理依据（先读原文，不发明规则）

`docs/design/approved/README.md` §实现落点偏离（勘误索引）：

> 已批准设计稿受治理 §2.3 保护（`accepted` 不可原地改写），实现期与设计稿不一致的落点在此登记，裁定以更高层为准。

既有行（保留不动，作为格式镜像）：

| 设计稿条目 | 设计稿写法 | 实际落点 | 裁定依据 |
| --- | --- | --- | --- |
| [layout-portal/spec.md](./layout-portal/spec.md) §13 / D11 | `$APPCONFIG/user/views/rail.json` / `grid.json` / `preview.json` + 布局树文件 | `user/settings.json` 的 `railViewSpec` / `previewSettings` / `aiViewSpec` / `paneLayout` 四字段；**三个 views 文件从未实现** | [ADR 0011](../../architecture/decisions/0011-scenario-shell-and-pane-tree.md)（第 3 层）与 [overview §7](../../architecture/overview.md) 覆盖第 4 层设计稿；勘误记录见 `docs/research/technical/data-fileization-omarchy-inventory.md`（2026-11-10） |

裁定依据的引用来源：
- change delta：`openspec/changes/viewer-document-foundations/specs/navigation/spec.md`（MODIFIED 阅读空间竖排栏 / ADDED 左右栏切换图标）、`openspec/changes/viewer-document-foundations/specs/application-shell/spec.md`（ADDED 标题栏面板切换图标）
- spec issue：#2760

## 二、改动清单（仅 1 个文件）

`docs/design/approved/README.md` 勘误索引表追加 3 行（既有 §13/D11 行原样保留）：

1. §4 阅读空间三态 → 两态
   - 设计稿写法：折叠（12px 边缘条 + 徽标 + chevron）/ 悬停浮层（240px，absolute 覆盖）/ 钉住（240px，flex 常驻）
   - 实际落点：显示 280px flex 常驻 / 隐藏不占宽度；`rail-edge` 边缘条与 hover 唤出已删
   - 裁定依据：change `viewer-document-foundations` delta `openspec/changes/viewer-document-foundations/specs/navigation/spec.md`（阅读空间竖排栏）+ spec issue #2760
2. §7 AI 双形态 → shell 层面板切换图标
   - 设计稿写法：顶栏星芒唯一常驻入口 / 小窗 285×260 / 嵌入窗格
   - 实际落点：标题栏红绿灯右侧左栏图标 `panelLeft` + 窗格最右全局唯一右栏图标 `panelRight`（小窗 / 停靠的会话模型归 `agent-citations-suggestions`）
   - 裁定依据：同 change 的 `specs/navigation/spec.md`（左右栏切换图标）+ `specs/application-shell/spec.md`（标题栏面板切换图标）
3. §11 快捷键家族迁移
   - 设计稿写法：`⌘\` 阅读空间展开/收起、`⌘⇧X` 固定隐藏、`⌘⌥\` 固定/悬停
   - 实际落点：`⌘\` 保持显示/隐藏切换；`⌘⌥\` 与 `⌘⇧X` 废弃；`⌘⇧A` 由 AI 小窗改为切换右侧 Agent 边栏
   - 裁定依据：同 change 的 `specs/navigation/spec.md` + `src/lib/shortcuts.ts`（`global-reading-rail` / `global-rail-pin` 条目）

**未改动**：`docs/design/approved/layout-portal/spec.md`（accepted 不可原地改写）、`openspec/specs/`、`openspec/changes/viewer-document-foundations/`（change 自身制品正确）。

## 三、`docs/design/system/spec.md` 核查（任务要求 VERIFY）

已存在，无需补条款。引用行号（`grep -n`）：

| 内容 | 行号 |
| --- | --- |
| §2.3 语义分组「文件类型（11）」含 docx / xlsx / pptx | `docs/design/system/spec.md:51` |
| Office 文件类型图形规范（viewer-document-foundations） | `docs/design/system/spec.md:66` |
| §6 语义色 类型色三主题不换色（含 docx `#2b579a` / xlsx `#217346` / pptx `#b7472a`） | `docs/design/system/spec.md:194` |

实现侧落点（交叉核对，确认条款非空文）：
- 图标注册表：`src/ui/icons.ts:246`（docx，label「Word 文档」:247）、`:250`（xlsx，「Excel 表格」:251）、`:254`（pptx，「PPT 演示」:255）；编辑器侧同源副本 `src/editors/icons.ts:269/274/279`
- 类型色 token：`src/styles/tokens.css:24-26`（`--type-docx` / `--type-xlsx` / `--type-pptx`）

## 四、验证命令与原始输出

### 1. `npx tsc --noEmit`

```
npm warn Unknown user config "electron_mirror". This will stop working in the next major version of npm. See `npm help npmrc` for supported config options.
TSC_EXIT=0
```

### 2. `node scripts/docs-governance-check.mjs --gate --repo . --skip-openspec`

```
tool: "docs-governance-check"
mode: "gate"
repoRoot: "/Users/mason/ToHighs/clairis-format-viewer"
generatedAt: "2026-12-17T01:50:48.894Z"
ok: true
exitCode: 0
strong:
  allowlist: { ok: true, path: ".../task-12/intentional-history-allowlist.json", entries: 13, error: null }
  fixtures: { ok: true, total: 14, failed: 0, results: [ ...14 条全部 pass... ] }
  governed:
    ok: true
    repoRoot: "/Users/mason/ToHighs/clairis-format-viewer"
    filesScanned: 191
    contentFiles: 122
    exemptFiles: 69
    governedDirs: [ docs/product, docs/delivery, docs/architecture, docs/research, docs/design/approved, docs/design/explorations, docs/design/system, openspec/specs ]
    violations: []
    legacyDowngraded: []
    byRule: {}
  openspec: { skipped: true }
needsReview:
  info: true
  affectsExitCode: false
  migrationMap: { ok: true, error: null, entries: 17, crossCheck: 17, consistent: true, currentPaths: [ ...17 条... ] }
  tracked: true
  liveDocs: { total: 290, withoutFrontmatter: 111, files: [ ... ] }
failures: []
文档治理门禁 [gate] 根: /Users/mason/ToHighs/clairis-format-viewer
结果: 通过 ✓（退出码 0）
  (c) allowlist 完整性: OK（13 条）
  (a) 夹具套件: OK（14/14 通过）
  (b) 已治理域: OK（扫描 191，内容文档 122，豁免 69，违例 0，登记表降级 legacy 0）
  (d) openspec validate: 已跳过 (--skip-openspec)
── needs-review 报告段（INFO，不影响退出码）──
  MIGRATION-MAP needs-review 条目: 17（交叉核对 17，一致: true）
  needs-review 全被跟踪: true
  docs/ 工作区 .md 无有效 frontmatter: 111/290
EXIT=0
```

### 3. `npx openspec validate viewer-document-foundations --strict`

本机未安装 openspec CLI：`node_modules/.bin/` 无 openspec，`npx --no-install openspec` 报
`could not determine executable to run`（npm 全局仅有 `openspec@0.0.0` 占位包，其 `package.json` 无 `bin` 字段，目录内只有 LICENSE / README.md / package.json，无可执行入口）。

因此该命令在本机**不可运行**，已用同 change 的既有等价校验替代：

```
$ bash scripts/cw-conformance.sh verify viewer-document-foundations
==> verify 通过: /Users/mason/ToHighs/clairis-format-viewer/openspec/changes/viewer-document-foundations
EXIT=0
```

（该脚本校验 anchors.md 重投影 ↔ conformance.json 语义一致 + `conformance.lock` 逐文件 sha256，
覆盖 change 自身的规格一致性；不代替 openspec CLI 的全库 validate。）

**未决**：openspec CLI 缺失属环境/工具链问题，非本 change 制品缺陷；若后续需要全库 validate，需先安装可用的 openspec CLI。

## 五、工作树状态

```
$ git branch --show-current
feat/spec-sync

$ git status --short
 M docs/design/approved/README.md
```

未提交、未推送、未合并（按任务约束：commit NOTHING）。
