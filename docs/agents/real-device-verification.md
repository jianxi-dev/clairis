# 真机验证手册（交付批次 2026-12-13/14）

> 适用范围：夜间批次 12 个已归档 change（优先级 1–11、13）的真机可用性验证；面向维护者本人。
> 生效日期：2026-12-16
> 配套：`openspec/specs/`（可验收行为）、`docs/delivery/requirements-status.md`（需求台账）、`docs/agents/evidence-capture.md`（证据规范）、`docs/agents/ui-test-matrix.md`（UI 状态矩阵）

本手册只讲**真机怎么点、看什么算通过**；自动化覆盖情况见 §四。

---

## 零、启动与就绪

```bash
cd /Users/mason/ToHighs/clairis-auto-8   # 含本轮变更的 worktree（d5b167ce 或更新）
git log --oneline -1                      # 确认在最新 main 上
npm run tauri dev                         # 完整桌面应用（Rust 后端 + 真实 Tauri IPC）
```

- `npm run dev` 只是浏览器 Vite 层，**不能**替代真机验证。
- 首次启动编译 Rust 需几分钟；窗口出现即就绪。Vite 端口固定 1420（`VITE_DEV_PORT` 可覆盖）。
- 应用数据目录（下称 `$DATA`）：`~/Library/Application Support/dev.biaoyue.app/`
  - `user/settings.json`（用户设置）、`user/*.json`（数据面覆盖）
  - `extensions/<id>/`（扩展包）、`snapshots/`（备份/迁移/回滚快照）、`state/state.json`（派生状态）
- 就绪自检：打开 **设置** → 可见「**灯宠**」分区，以及「扩展」「外观」「数据与备份」。

---

## 一、准备测试物料（一次性，可直接粘贴）

### 1.1 操作步骤

1. 打开「终端」（⌘Space → 输入 `终端` → 回车）。
2. 进入任意工作目录：`cd ~`。
3. **整段复制**下面 `1.2` 的代码块（从第一行到最后一行），在终端按 `⌘V` 粘贴，按 **回车**。
4. 看到末尾 `== 生成完成 ==` 和文件树即成功。若 macOS 弹「允许终端访问…」选允许。
5. 自检生成物：`find ~/verify -maxdepth 2 | sort`，应与 §1.4 的预期一致。

> 重复执行是安全的：脚本开头会 `rm -rf ~/verify` 清空后重建。

### 1.2 脚本（整段粘贴到终端）

```bash
V=~/verify
rm -rf "$V"; mkdir -p "$V"

# 1) Markdown 演示样例（3 页）
printf '# 第一页\n\n正文一\n\n---\n\n# 第二页\n\n正文二\n\n---\n\n# 第三页\n' > "$V/demo.md"

# 2) effect 扩展包（合法）
mkdir -p "$V/pkg-effect"
cat > "$V/pkg-effect/manifest.json" <<'EOF'
{"id":"verify-effect","name":"验证光晕","version":"1.0.0","description":"verify effect","source":"user","schemaVersion":3,"kind":"effect","permissions":["effect:apply"],"contributes":{"effects":[{"id":"verify-glow","primitive":"glow","params":{"color":"#c2410c"}}]}}
EOF
printf '# verify-effect\n\n验证用。\n' > "$V/pkg-effect/SKILL.md"

# 3) asset 扩展包（合法，含 1x1 PNG）
mkdir -p "$V/pkg-asset/assets"
printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=' | base64 -d > "$V/pkg-asset/assets/bg.png"
cat > "$V/pkg-asset/manifest.json" <<'EOF'
{"id":"verify-asset","name":"验证素材","version":"1.0.0","description":"verify asset","source":"user","schemaVersion":3,"kind":"asset","permissions":["asset:read"],"contributes":{"assets":[{"id":"verify-bg","path":"assets/bg.png","kind":"image"}]}}
EOF
printf '# verify-asset\n\n验证用。\n' > "$V/pkg-asset/SKILL.md"

# 4) content 扩展包（合法：灯谜 + 台词）
mkdir -p "$V/pkg-content"
cat > "$V/pkg-content/manifest.json" <<'EOF'
{"id":"verify-content","name":"验证内容","version":"1.0.0","description":"verify content","source":"user","schemaVersion":3,"kind":"content","permissions":["content:read"],"contributes":{"content":[{"id":"verify-riddle","type":"riddle","payload":{"question":"一口咬掉牛尾巴（打一字）","answer":"告"}},{"id":"verify-line","type":"line","payload":{"text":"灯下夜读，山高水长。"}}]}}
EOF
printf '# verify-content\n\n验证用。\n' > "$V/pkg-content/SKILL.md"

# 5) 主题扩展包（供节日联动）
mkdir -p "$V/pkg-theme"
cat > "$V/pkg-theme/manifest.json" <<'EOF'
{"id":"verify-theme","name":"验证主题","version":"1.0.0","description":"verify theme","source":"user","schemaVersion":3,"kind":"theme","permissions":["theme:write"],"contributes":{"theme":{"--app-bg":"#101820","--app-text":"#e6eef7"}}}
EOF
printf '# verify-theme\n\n验证用。\n' > "$V/pkg-theme/SKILL.md"

# 6) 负例 A：含禁入 css 字段的 effect 包（效果项被拒 + 告警）
mkdir -p "$V/pkg-effect-bad"
cat > "$V/pkg-effect-bad/manifest.json" <<'EOF'
{"id":"verify-effect-bad","name":"坏光晕","version":"1.0.0","description":"bad effect","source":"user","schemaVersion":3,"kind":"effect","permissions":["effect:apply"],"contributes":{"effects":[{"id":"bad-glow","primitive":"glow","params":{},"css":"body{display:none}"}]}}
EOF
printf '# verify-effect-bad\n\n验证用。\n' > "$V/pkg-effect-bad/SKILL.md"

# 7) 负例 B：缺 effect:apply 权限（整包导入被拒）
mkdir -p "$V/pkg-effect-noperm"
cat > "$V/pkg-effect-noperm/manifest.json" <<'EOF'
{"id":"verify-effect-noperm","name":"无权限光晕","version":"1.0.0","description":"no perm","source":"user","schemaVersion":3,"kind":"effect","permissions":[],"contributes":{"effects":[{"id":"noperm-glow","primitive":"glow","params":{"color":"#c2410c"}}]}}
EOF
printf '# verify-effect-noperm\n\n验证用。\n' > "$V/pkg-effect-noperm/SKILL.md"

# 8) docx 样例（macOS 自带 textutil）
printf '真机验证 docx\n\n第二段\n' > "$V/text.txt"
textutil -convert docx -output "$V/sample.docx" "$V/text.txt"

# 9) 打 zip 备用（导入 .zip 与文件夹均可）
( cd "$V" && zip -qr pkg-effect.zip pkg-effect && zip -qr pkg-content.zip pkg-content )

echo "== 生成完成 =="; find "$V" -maxdepth 2 | sort
```

### 1.3 脚本逐段说明

| 段 | 生成物 | 说明 |
|---|---|---|
| 1 | `~/verify/demo.md` | 含两个顶层 `---` 的 3 页 Markdown，供「Markdown 演示」验证 |
| 2 | `~/verify/pkg-effect/`（`manifest.json` + `SKILL.md`） | `kind=effect`，`permissions:["effect:apply"]`，`contributes.effects` 含 `glow` 原语与合法颜色 |
| 3 | `~/verify/pkg-asset/`（外加 `assets/bg.png`） | `kind=asset`，`asset:read`；PNG 由 base64 解出（合法 1×1 PNG，避免依赖系统图片） |
| 4 | `~/verify/pkg-content/` | `kind=content`，`content:read`；一个 `riddle`（谜底「告」）+ 一条 `line` 台词 |
| 5 | `~/verify/pkg-theme/` | `kind=theme`，`theme:write`；深底浅字主题，供节日联动 `themeId` 指向 |
| 6 | `~/verify/pkg-effect-bad/` | 负例：effect 项含禁入 `css` 字段 → 导入后**包可列出、该项被拒并聚合告警**（不是整包失败） |
| 7 | `~/verify/pkg-effect-noperm/` | 负例：effects 贡献缺 `effect:apply` scope → manifest 校验失败 → **整包导入被拒**（界面提示「导入失败」） |
| 8 | `~/verify/sample.docx` | 用 `textutil -convert docx` 从文本生成的真 `.docx`（Microsoft Word 2007+） |
| 9 | `~/verify/pkg-effect.zip`、`pkg-content.zip` | 两种导入方式（文件夹 / zip）都可用 |

**关键约定（写 manifest 时别踩坑）**：

- 包目录（或 zip 根）必须同时有 `manifest.json` 与 `SKILL.md`，否则导入报「zip 内缺少 manifest.json 与 SKILL.md」。
- `permissions` 必须是**精确字符串**：`effects` 段需 `effect:apply`、`assets` 段需 `asset:read`、`content` 段需 `content:read`、`theme` 段需 `theme:write`；缺 scope → manifest 校验失败、整包被拒。
- `schemaVersion: 3` 才正式解析 `effects`/`assets`/`content`；写 1 或 2 会把这些当未知字段告警并忽略。
- `source` 只能是 `builtin`/`ai`/`user`；用户导入包写 `builtin` 会被拒（内置身份不可自报）。
- `id` 只允许 `[a-z0-9-]+`；`kind` 闭集：`config|registry|skill|theme|effect|asset|content`。
- zip 若多套了一层目录（Finder「压缩」的产物）导入会自动下钻一层，不影响。

### 1.4 自检预期输出

`find ~/verify -maxdepth 2 | sort` 大致应为：

```
/Users/<你>/verify
.../demo.md
.../pkg-asset
.../pkg-asset/assets
.../pkg-asset/manifest.json
.../pkg-asset/SKILL.md
.../pkg-content/{manifest.json,SKILL.md}
.../pkg-effect/{manifest.json,SKILL.md}
.../pkg-effect-bad/{manifest.json,SKILL.md}
.../pkg-effect-noperm/{manifest.json,SKILL.md}
.../pkg-theme/{manifest.json,SKILL.md}
.../pkg-content.zip
.../pkg-effect.zip
.../sample.docx
.../text.txt
```

### 1.5 非文本样例（xlsx / pptx / xmind / drawio / excalidraw）怎么造

本仓不内置这些二进制样例；用本机 App 造最快（本机已装 Numbers / Keynote / Excel / PowerPoint / draw.io）：

- **xlsx**：Numbers 新建 → 填几格 → 文件 → 导出为 → **Excel（.xlsx）**；或 Excel「另存为 .xlsx」。存到 `~/verify/sample.xlsx`。
- **pptx**：Keynote 新建 → 写一页字 → 文件 → 导出为 → **PowerPoint（.pptx）**；或 PowerPoint 另存。存到 `~/verify/sample.pptx`。
- **xmind**：XMind 新建大纲（中心主题 + 两子主题）→ 保存 `~/verify/sample.xmind`；或直接用现成 `.xmind`。
- **drawio**：打开 `draw.io.app` 新建图保存 `~/verify/sample.drawio`；或直接存文本：

  ```xml
  <mxfile host="app.diagrams.net"><diagram id="v" name="验证"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" value="验证节点" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="120" y="120" width="140" height="60" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>
  ```

- **excalidraw**：直接用编辑器保存 `.excalidraw`（JSON），或写：

  ```json
  {"type":"excalidraw","version":2,"elements":[{"id":"v1","type":"rectangle","x":100,"y":100,"width":160,"height":80,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"transparent","seed":1,"version":1,"versionNonce":1,"isDeleted":false}],"appState":{},"files":{}}
  ```

### 1.6 重来 / 清状态 / 备份

```bash
# 重建物料
bash -c '...重新执行 §1.2...'   # 或再次粘贴

# 备份真机数据（先退出应用）
cp -R "$HOME/Library/Application Support/dev.biaoyue.app" ~/biaoyue-data-backup

# 清干净重测（先退出应用）
rm -rf "$HOME/Library/Application Support/dev.biaoyue.app"/{extensions,user,state,snapshots}
```

> 清 `user/` 会同时清掉设置与数据面覆盖；只清 `extensions/` 则保留设置。

---

## 二、逐优先级验证（操作 → 通过判据）

### P1 管理面诚实（设置 → 扩展）

| 步骤 | 操作 | 通过判据 |
|---|---|---|
| 导入扩展 | 拖入 `~/verify/pkg-effect`（或 `pkg-effect.zip` / 点「选择文件夹」） | 列表出现 `verify-effect`、启用成功 |
| 卸载确认+备份 | 点它「卸载」→ 确认卡（包名+贡献类别）→ 确认 | `$DATA/snapshots/extensions/verify-effect-<时间>/` 出现；列表移除 |
| watcher | `$DATA/extensions/verify-effect/manifest.json` 改一处保存 | 1 秒内界面刷新 |
| 内置身份拒收 | 把某包 `source` 改 `"builtin"` 后导入 | 被拒（「内置身份不可由用户包自报」） |
| SKILL 注入清单 | 设置 → 扩展 → 注入清单 | `kind=effect/asset/content` 包显示未注入原因（默认不注入） |

### P2 迁移（设置 → 数据与备份）

| 步骤 | 操作 | 通过判据 |
|---|---|---|
| 导出迁移包 | 点「导出」 | `$DATA/exports/migration-<时间戳>.zip` 生成 |
| 导入 diff | 点「选择迁移导入」选该 zip | 出现新增/覆盖/冲突 diff 区；点取消 → 不落盘 |
| 确认落盘 | 点确认 | 生效；提示导入成功 |
| 快照回滚 | 快照列表有迁移前快照 → 点恢复 | 回到迁移前状态 |

### P3 profile + 下划线（设置 → 外观）

| 步骤 | 操作 | 通过判据 |
|---|---|---|
| profile 切换 | 「profile」区点「默认」/自定义档案 | 整套数据面覆盖随之切换生效 |
| 下划线预设 | 「下划线预设」区增/改预设；编辑器选中文字应用下划线 | 结果与预设一致 |

### P4 主题包（设置 → 外观）

| 步骤 | 操作 | 通过判据 |
|---|---|---|
| 主题切换 | 导入 `pkg-theme` → 主题列表选「验证主题」 | 背景/文字色立即变化 |
| 非法主题 | 导入含非法色（如 `--app-bg:"not-a-color"`）的主题包 | 被拒/告警、不落盘 |

### P5 竞品主题导入（设置 → 外观 →「导入竞品主题：」）

| 步骤 | 操作 | 通过判据 |
|---|---|---|
| 三格式解析 | 选 Obsidian/Typora/VSCode 并选对应主题文件 | 预览 diff → 确认 → 生成标月主题包并激活 |
| 非法值 | 导入带非法 token 值的竞品主题 | 机检仍生效，给出告警/拒绝 |

> 手头没有竞品文件时最小样例：Obsidian `theme.css` 写 `:root{--background-primary:#ffffff;--text-normal:#111111}` 即可。

### P6–P8 格式只读

| 文件 | 操作 | 通过判据 |
|---|---|---|
| `~/verify/sample.docx` | 打开/拖入 | 只读渲染标题/段落等；无编辑/保存入口；损坏文件有错误提示 |
| `~/verify/sample.xlsx` | 打开 | 只读表格渲染，多 sheet 可切 |
| `~/verify/sample.pptx` | 打开 | 只读幻灯片，可翻页 |
| `~/verify/sample.xmind` | 打开 | 只读大纲树 |
| `~/verify/sample.excalidraw` | 打开 | 静态渲染 |
| `~/verify/sample.drawio` | 打开 | 静态渲染 |

### P9 Markdown 演示

| 步骤 | 操作 | 通过判据 |
|---|---|---|
| 进入演示 | 打开 `~/verify/demo.md` → 按 **F5**（或面板头 ⋯ →「演示」） | 全屏只读、右下角 `1 / 3`；无编辑/保存入口 |
| 翻页 | `→`/空格/PageDown；`←`/PageUp；`Home`/`End`；末页再 `→` | 页码正确切换；末页/首页停住不越界 |
| 退出 | `Esc` | 回阅读态、原页签/滚动不变 |
| 不可进入 | 空文档或非 Markdown 页签 | 入口不可用/提示「无内容可演示」 |
| 演讲者视图 | 演示态按 `s` | 当前页/下一页+备注；末页显示「末页」 |

### P10 内容包 + 节日主题

| 步骤 | 操作 | 通过判据 |
|---|---|---|
| 合法内容包 | 导入 `pkg-content`、`pkg-asset`、`pkg-theme` | 列表可见、启用无报错 |
| 非法效果项 | 导入 `pkg-effect-bad` | 包可列出，但带告警「effects 贡献有 1 项被拒…」；该项不入生效集合 |
| 缺权限整包拒 | 导入 `pkg-effect-noperm` | 导入失败、列表不新增 |
| 灯谜 | 灯谜入口出题，答「告」 | 出题成功、判对计分（宿主判分） |
| 节日联动 | 写 `user/festival-calendar.json`：把 §1.2 的主题包 `verify-theme` 配成**今天**的公历规则（见下方命令）→ 重启应用 | 主题自动切到「验证主题」；设置 → 外观「节日自动切换主题」关掉 → 回原主题；「节日手动主题」选了别的 → 手动优先 |
| 回滚 | 迁移/快照恢复覆盖该面 | 规则复原 |

```bash
printf '{"id":"festival-calendar","items":[{"id":"verify-today","label":"验证节","calendar":"solar","month":%d,"day":%d,"themeId":"verify-theme","activity":"riddle"}]}' "$(date +%-m)" "$(date +%-d)" \
  > "$HOME/Library/Application Support/dev.biaoyue.app/user/festival-calendar.json"
```

### P11 灯宠（设置 → 灯宠）

| 步骤 | 操作 | 通过判据 |
|---|---|---|
| 开关 | 开/关「灯宠」开关 | 开→出现小浮层（非模态、不抢焦点、不遮挡正文）；关→消失 |
| 动画/音效/皮肤 | 关动画 → 静态显示；改皮肤 | 素材仍可见；皮肤生效 |
| 交互 | 点击 / 长按 / 灯谜入口 | 点击随机台词气泡；长按唤起 AI「点灯问智」；灯谜出题判分 |
| 素材/内容投影 | 装 `pkg-content` 后点击灯宠 | 台词池含「灯下夜读，山高水长。」；删包后回落内置默认并告警 |
| 成长值 | 阅读/写作/AI/浏览活动后看 `$DATA/state/state.json` | `lampPetGrowth` 增长；`user/settings.json` 不含成长值 |
| 节日联动 | 节日命中时（见 P10） | 灯宠切 `festival` 状态+节日素材；**不改 `activeThemeId`**；失效回活动态 |

### P13 沙箱原型（默认关闭，原型非生产）

| 步骤 | 操作 | 通过判据 |
|---|---|---|
| 开启 | `$DATA/user/settings.json` 加 `"pluginSandboxEnabled": true` 后重启 | 出现独立 webview 窗口 `plugin-sandbox`；主窗口行为不变 |
| 权限隔离 | 在独立窗口里访问主窗口才能做的事 | 不可达（默认拒）；`file.*.grant` 只精确路径、`network.fetch` 只精确 origin |
| 永不开放 | 尝试 keyring / 原始 IPC / 任意 FS / shell | 硬拒、无授予入口 |
| 关闭/回滚 | 开关设回 `false` 或删除 `src-tauri/capabilities/plugin-sandbox.json` | 无该窗口、无残留引用；主窗口 capability 不变 |

> 四项验证（隔离 / CSP / 默认拒 / 永不开放不可达）的原始证据见
> `openspec/changes/archive/2026-12-14-plugin-sandbox-prototype/verification-report.md`；
> 真机上主要确认「开关生效、窗口出现、关闭即回」。

---

## 三、判定与记录

- 每项按 **通过 / 不通过 / 需真机复核** 记录；不通过写清文件、操作步骤与截图/日志路径。
- 复查命令（可选）：

  ```bash
  npx tsc --noEmit && npm test && cargo test --manifest-path src-tauri/Cargo.toml && node scripts/check-px.mjs
  ```

- 真机行为以 WKWebView 实际为准（滚动/光标/字体度量与 headless 有差异）；发现真机问题按 `docs/agents/defect-workflow.md` 开票。

---

## 四、自动化覆盖与限制

- 12 个 change 均已带单测/组件测试/对账测试并通过 CI（`verify` / `rust-tests` / `e2e-smoke`）；`openspec validate --all` 29 passed。
- 沙箱原型（P13）的验证以自动化为主（`verification-report.md` 所载四项），真机只做开关/窗口级确认。
- 优先级 12（声明式动作配方）**未开工**：三处裁定均要求「有真实用户样本才做」；本手册不含其验证步骤。
- 已知 flaky：`DocPropertyBar.test.tsx` 全量并行偶发（单跑稳定），与上述功能无关。
