# Agent 兼容先行 spike 报告 — agent-citations-suggestions §9-6

- **票**：#2856 `[change=agent-citations-suggestions/1.1] §9-6 Agent 兼容先行 spike`
- **日期**：2026-12-18
- **worktree**：`/Users/mason/ToHighs/clairis-format-viewer`（分支 `feat/agent-citations-1-1-spike`，基于 `origin/main` `edc95df6`）
- **设计依据**：`openspec/changes/agent-citations-suggestions/design.md` D1（AgentReply 结构化引用）/ D11（兼容 spike）；`anchors.md` A-1.1 / A-1.2；`specs/ai-agent/spec.md`「AgentReply 结构化引用」；`docs/requirements/agent-citations-suggestions/input-package.md`
- **制品目录**：`.artifacts/agent-citations-suggestions/`

## 结论

**真实 provider 遵循率：未实测（blocker）。**

本机已配置 OpenAI（`openaiEndpoint=https://api.openai.com`、`openaiModel=gpt-4o-mini`），但两条独立通路均不可用，无法发起真实 `chat/completions` 调用：

1. **keyring 非交互读取失败**：`timeout 5 security find-generic-password -s biaoyue -a openai -w >/dev/null 2>&1` 退出码 **124**（超时）。条目 `biaoyue/openai` 存在，但非交互进程无法读取密钥（macOS 钥匙串在非交互/无授权上下文下拒绝 `-w` 输出）。
2. **OpenAI 端点不可达**：`curl -sS -o /dev/null -w "http=%{http_code}\n" --max-time 8 https://api.openai.com/v1/models 2>&1` → `curl: (28) Connection timed out after 8005 milliseconds` / `http=000` / `curl_exit=28`。

因此**本报告不给出任何遵循率百分比**（不虚报）。按 A-1.1 的 blocker 分支：记录环境输出 + 跑离线解析回归（通过数 ≥ 1）。离线回归 **6/6 通过**（见下）。

> 覆盖范围声明：即便 provider 可用，§9-6 也只能覆盖本机已配置的一家（OpenAI）；跨 provider 遵循率需用户另给 key（input-package「不阻断的空白」）。

## 3 组计划提示 + 证据包样本

以下为**计划输入样本**（用于真实 provider 可用时复跑），非实测输出。证据包为当前文档结构读取产出的 `EvidenceUnit`（`evidenceId` 形如 `ev-<n>`）。

### 样本 1 — 合法引用（期望：1 条 citation，无 warning）

- **证据包**：`[{evidenceId:"ev-1", unitKind:"paragraph", text:"标月的引用标记写作 [[ev:<id>]]，由后端白名单校验。", sourceRef:{...}}]`
- **prompt（节选）**：
  ```
  系统：你是标月 Agent。回答必须用 [[ev:<evidenceId>]] 标注引用，只能引用证据包中出现的 evidenceId。
  证据包：
  [ev-1] 标月的引用标记写作 [[ev:<id>]]，由后端白名单校验。
  问题：标月的引用标记格式是什么？请引用证据。
  ```
- **期望输出**：含 `[[ev:ev-1]]`；解析后 `citations=[{evidenceId:"ev-1", sourceRef}]`，`warnings=[]`。

### 样本 2 — 未知 ID（期望：0 条 citation，剥离 + warning）

- **证据包**：`[{evidenceId:"ev-1", ...}]`（仅 ev-1）
- **prompt（节选）**：
  ```
  证据包：
  [ev-1] 标月的引用标记写作 [[ev:<id>]]，由后端白名单校验。
  问题：请引用 [[ev:ev-9]] 说明标月的存储分层。
  ```
- **期望输出**：模型可能照抄 `[[ev:ev-9]]`；解析后 `citations=[]`，展示文本不含 `[[ev:ev-9]]`，`warnings` 含未知 id 告警。

### 样本 3 — 无引用结论（期望：0 条 citation，no-citation warning）

- **证据包**：`[{evidenceId:"ev-1", ...}]`
- **prompt（节选）**：
  ```
  证据包：
  [ev-1] 标月的引用标记写作 [[ev:<id>]]，由后端白名单校验。
  问题：用一句话总结标月的定位（无需引用）。
  ```
- **期望输出**：无 `[[ev:...]]`；解析后 `citations=[]`，`warnings` 含 `no-citation`（不阻断，回答仍返回）。

## 失败模式表

| 失败模式 | 触发条件 | 期望处置（D1） | 状态 |
|---|---|---|---|
| 未知 ID | 模型输出 `[[ev:ev-9]]`，`ev-9` 不在证据包 | 从展示文本剥离（无残留）+ `warnings` 含 id 与原因 | 待真实 provider 实测 |
| 漏引用 | 模型给出结论但无任何 `[[ev:...]]` | `warnings` 含 `no-citation`（不阻断） | 待真实 provider 实测 |
| 格式变体 | 模型输出 `[[ev:ev-1]]` 的变体（如 `[ev:ev-1]`、`[[ev: ev-1]]`、`{{ev:ev-1}}`） | 非完整 `[[ev:<id>]]` 模式不解析；是否记 warning 待实测后定 | 待真实 provider 实测 |
| 是否输出路径参数 | 模型给 `doc_outline` / `doc_read_units` 传 `path` 字段 | 参数校验错误，不读文件（A-6.4） | 待真实 provider 实测 |

> 计数：真实 provider 可用前，各失败模式计数均为 **未实测**（blocker）。不填任何推测数值。

## 离线解析回归结果

脚本：`.artifacts/agent-citations-suggestions/offline-parse-regression.mjs`（实现 D1 计划契约）。
原始输出：`.artifacts/agent-citations-suggestions/offline-parse-regression.txt`。

```
PASS  a: [[ev:ev-1]] with evidenceIds [ev-1] -> 1 citation, no warnings
PASS  b: [[ev:ev-9]] with evidenceIds [ev-1] -> 0 citations, stripped, warning
PASS  c: no citation tokens -> 0 citations, no-citation warning
PASS  d: [[note]] stays untouched in text
PASS  e: duplicate [[ev:ev-1]] -> citations length 1 (dedup)
PASS  f: [[ev:ev-1]] inside a longer sentence still parsed
passed=6/6
```

覆盖的契约点：合法引用进 citations（去重、保序、占位替换）；未知 id 剥离 + warning；无引用结论 no-citation warning；非 `ev` 方括号原样保留；重复引用去重；长句中引用仍解析。

## 2.8 默认策略建议（与 design D1 一致）

基于离线契约回归（真实 provider 数据缺失下的保守默认）：

1. **非法引用**：剥离非法 `[[ev:<id>]]` 并记 `warnings`（含 id 与原因），**不失败、不重试**。
2. **无引用结论**：记 `no-citation` warning（不阻断），回答仍返回。
3. **默认不自动重试**：重试策略（如「未知 ID 时追加一次重试」）**待真实 provider 实测数据再定**；当前默认不重试，避免在遵循率未知时引入不可控的额外 token / 延迟成本。
4. 上述策略与 `design.md` D1 及 `anchors.md` A-1.2 一致；若后续实测要求改默认（如增加一次重试），在票上记录并同步 D1。

## 覆盖与限制

- **真实 provider 遵循率：未实测（blocker）** —— keyring 非交互退出码 124 + OpenAI 端点 `http=000`（curl 超时）。本报告不含任何遵循率百分比。
- **覆盖范围**：即便 provider 可用，§9-6 仅覆盖本机已配置的一家（OpenAI / gpt-4o-mini）；跨 provider 遵循率需用户另给 key。
- **离线回归的边界**：`offline-parse-regression.mjs` 验证的是**计划契约的解析逻辑**（D1），不是模型行为；它不能替代真实 provider 的遵循率测量。
- **格式变体**：当前契约只识别完整 `[[ev:<id>]]`；模型输出变体格式时的实际表现未实测。
- **未做**：未读取/打印密钥；未发起真实网络调用（仅一次 curl 探针）；未打开 GUI 授权提示。

## 复跑命令

```bash
# 1) 环境探针（原始输出落 env-probe.txt；不打印密钥）
uname -a
node -v
curl -sS -o /dev/null -w "http=%{http_code}\n" --max-time 8 https://api.openai.com/v1/models 2>&1
timeout 5 security find-generic-password -s biaoyue -a openai -w >/dev/null 2>&1; echo "keyring_exit=$?"

# 2) 离线解析回归
cd /Users/mason/ToHighs/clairis-format-viewer/.artifacts/agent-citations-suggestions
node offline-parse-regression.mjs   # 期望 passed=6/6，exit 0

# 3) 真实 provider 复跑（需先恢复 keyring 非交互读取 + 端点可达）
#    按上文「3 组计划提示 + 证据包样本」构造请求，统计 [[ev:ID]] 遵循率与失败模式计数，
#    原始响应与统计落本目录（不落密钥）。
```

## 制品清单

| 文件 | 内容 |
|---|---|
| `env-probe.txt` | 原始环境探针输出（uname / node / curl 错误 / keyring 退出码；无密钥） |
| `offline-parse-regression.mjs` | 实现 D1 计划契约的离线解析回归脚本 |
| `offline-parse-regression.txt` | 脚本原始运行输出（`passed=6/6`） |
| `agent-compat-spike.md` | 本报告 |
