# FTS5 10 万页 benchmark 门槛（ticket 1.1）

- change: `data-sources-local-index`
- 票: #2926 `[change=data-sources-local-index/1.1]`
- 设计依据: `openspec/changes/data-sources-local-index/design.md` D9（CJK 单字预分词 + FTS5 phrase）、D7（索引核心）；总方案 §5.2 / §9.4
- 日期: 2026-12-21
- 结论: **四项阈值全部通过**；3.1 采用**独立 FTS5 表（standalone，非外部内容表）**，CJK 单字预分词方案。

## 1. 环境

| 项 | 值 |
|---|---|
| 机器 | macOS (Apple M3 Pro, arm64) |
| rustc | 1.94.1 (e408947bf 2026-03-25) |
| cargo | 1.94.1 (29ea6fb6a 2026-03-24) |
| crates 源 | tuna sparse mirror（`~/.cargo/config.toml`） |
| 系统 sqlite3 | 3.51.0（仅对照，benchmark 用 bundled） |
| bundled SQLite | **3.46.0** |
| rusqlite | **0.32.1**（`features = ["bundled"]`） |
| libsqlite3-sys | 0.30.1 |

## 2. rusqlite + FTS5 可用性验证（独立探针，未触仓库 Cargo.toml）

探针工程：`/private/tmp/opencode/rusqlite-probe`（`rusqlite = { version = "0.32", features = ["bundled"] }`），源码见 `fts5-bench/src/probe.rs`。

命令与原始输出：

```
$ cd /private/tmp/opencode/rusqlite-probe && cargo build --release
    Finished `release` profile [optimized] target(s) in 2m 29s
$ ./target/release/rusqlite-probe
sqlite_version: 3.46.0
fts5_match_hits: 1
fts_modules: fts4aux,fts3,fts4,fts3tokenize,fts5vocab,fts5
PROBE_OK
```

结论：`bundled` feature 编译产物**自带 FTS5**（`pragma_module_list()` 含 `fts5` / `fts5vocab`），`CREATE VIRTUAL TABLE ... USING fts5` 与 2 字中文 phrase 查询（`"隐 患"`）均工作。无需 `bundled-full` 或额外 feature。

## 3. 方法

### 3.1 语料

- 100,000 页合成中文文档（`pages = 100000`，FTS 行数 `rows_in_fts = 100000`）。
- 每页定义：一段标题（6–15 汉字）+ 正文 400–800 个 CJK 字符，穿插 Latin 词（`safety`/`production`/...）与数字、标点。
- 确定性生成：xorshift64*，`SEED = 20261221`；同 seed 复跑语料一致。
- 每页按 `idx` 轮换注入 1 字 / 2 字 / 3 字 / 中英混合查询词，保证各类查询必中。
- 源文本字节：`source_bytes = 269,535,720`（约 257 MiB，含 UTF-8 三字节 CJK）。

### 3.2 规范化（design D9，纯 Rust）

索引前与查询前同一函数：
- CJK 字符逐字空格分隔；
- Latin / 数字词小写；
- 标点 → 空格；
- 查询转 FTS5 phrase（如 `"隐 患"`）。

### 3.3 索引

- `CREATE VIRTUAL TABLE pages USING fts5(title, body, tokenize='unicode61');`
- `PRAGMA journal_mode=WAL; synchronous=NORMAL; busy_timeout=5000;`
- 单事务批量插入 100,000 行。
- **测量口径**：插入后 `PRAGMA wal_checkpoint(TRUNCATE)` 落盘，再量 DB 文件字节 = 稳态索引大小（WAL 为瞬时写入缓冲，不计入稳态占用）。

### 3.4 查询

- 每类 20 个不同查询：1 字中文 ×20、2 字中文 ×20、3 字中文 ×20、中英混合 ×20。
- 每个查询执行 `SELECT count(*) FROM pages WHERE pages MATCH '"<规范化 phrase>"'`，记录单次墙钟耗时（ms）。
- 先做一次预热查询，再正式计时。

## 4. 原始数字（run3，最终版）

```
$ cd /private/tmp/opencode/fts5-bench && ./target/release/fts5-bench bench3.db
{
  "sqlite_version": "3.46.0",
  "rusqlite_version": "0.32.1",
  "pages": 100000,
  "rows_in_fts": 100000,
  "source_bytes": 269535720,
  "db_bytes": 693747712,
  "wal_bytes": 0,
  "index_bytes": 693747712,
  "ratio": 2.5739,
  "gen_seconds": 1.376,
  "build_seconds": 9.993,
  "q1": {"n": 20, "hits": 1716778, "p50_ms": 6.021, "p95_ms": 10.944, "max_ms": 12.227},
  "q2": {"n": 20, "hits": 283159, "p50_ms": 9.199, "p95_ms": 17.515, "max_ms": 22.123},
  "q3": {"n": 20, "hits": 100001, "p50_ms": 12.577, "p95_ms": 25.693, "max_ms": 30.489},
  "qmix": {"n": 20, "hits": 100012, "p50_ms": 7.571, "p95_ms": 12.023, "max_ms": 15.496}
}
```

| 指标 | 值 |
|---|---|
| 源文本字节 | 269,535,720 |
| 索引字节（稳态，checkpoint 后） | 693,747,712 |
| 索引/源 比 | **2.5739×** |
| 构建时长（插入 10 万行） | **9.993 s** |
| 1 字查询 p50 / p95 / max | 6.021 / 10.944 / 12.227 ms |
| 2 字查询 p50 / p95 / max | 9.199 / 17.515 / 22.123 ms |
| 3 字查询 p50 / p95 / max | 12.577 / 25.693 / 30.489 ms |
| 混合查询 p50 / p95 / max | 7.571 / 12.023 / 15.496 ms |
| 命中数（1/2/3/混合，20 查询累计） | 1,716,778 / 283,159 / 100,001 / 100,012 |

> 首跑（未 checkpoint）曾测得 `index_bytes = 1,391,580,984`、`ratio = 5.1629`——该值含未落盘的 WAL（`wal_bytes = 697,833,272`），是瞬时写入缓冲，非稳态索引占用。checkpoint 后 WAL 归零，稳态比 2.5739×。**阈值判定以稳态口径为准**；若以含 WAL 瞬时口径则 5.16× 超 3×，故 3.1 实现须避免长期累积 WAL（见 §6 风险）。

## 5. 阈值判定

| 阈值 | 要求 | 实测 | 判定 |
|---|---|---|---|
| 索引大小 | ≤ 3× 源文本 | 2.5739× | ✅ 通过 |
| 1 字查询命中 | ≥ 1 | 20/20 命中（累计 1,716,778） | ✅ 通过 |
| 2 字查询命中 | ≥ 1 | 20/20 命中（累计 283,159） | ✅ 通过 |
| 3 字查询命中 | ≥ 1 | 20/20 命中（累计 100,001） | ✅ 通过 |
| p95 查询延迟 | ≤ 200 ms | 最大 p95 = 25.693 ms（3 字） | ✅ 通过 |
| 构建时长 | ≤ 10 min | 9.993 s | ✅ 通过 |

**全部通过，无需触发 bigram / 分层重测作为主路径。** bigram 对照仍已跑（见 §6），结论为不采用。

## 6. bigram / 分层对照（备选路径记录）

按 D9 要求，阈值若不达标须改 bigram / 分层并重测。本次主方案已达标，仍记录对照以支撑选型：

| 方案 | 索引字节 | 比 | 2 字查询 p50 / p95 |
|---|---|---|---|
| 主方案：CJK 单字预分词（standalone FTS5） | 693,747,712 | 2.5739× | 9.199 / 17.515 ms |
| bigram 对照（CJK 二字组切分，独立表） | 1,380,450,304 | **5.1216×** | 0.034 / 2.487 ms |

bigram 索引体积翻倍（5.12× > 3×），虽 2 字查询更快，但体积超标且需额外查询构造，**不采用**。分层（单字独立小表 + 多字主表）未单独建表测量：主方案已达标，且分层会引入跨表合并与排序复杂度，无收益。

## 7. 3.1 实现路径结论

**采用独立 FTS5 表（standalone FTS5 table），非外部内容表（external-content FTS5）。**

理由：
1. **体积**：standalone 已 2.57× 达标；外部内容表需额外维护 `chunks` 内容表 + FTS 索引，总占用不低于 standalone，且本 benchmark 未显示 standalone 有体积劣势。
2. **实现复杂度**：外部内容表需 `content='chunks'` + `content_rowid` 映射 + 手动 `INSERT` 同步，删除/更新易产生孤儿索引；standalone 单表自洽，与 D7 schema 的 `chunks` 表解耦（`chunks` 存原文，FTS 存预分词文本，二者独立）。
3. **查询延迟**：standalone p95 ≤ 25.7ms，远低于 200ms 阈值，无性能动机上外部内容表。
4. **CJK 方案**：维持 D9 的纯 Rust 单字预分词 + phrase 查询，不写自定义 C tokenizer。

落地要点（交 3.1）：
- `CREATE VIRTUAL TABLE pages_fts USING fts5(title, body, tokenize='unicode61');`（standalone）。
- 索引前对 `title`/`body` 跑 D9 规范化；查询前对 query 跑同一规范化并包成 phrase。
- 定期 `PRAGMA wal_checkpoint` 或依赖 SQLite 自动 checkpoint，避免 WAL 长期累积（见 §6 首跑 5.16× 的教训）。
- 3.1 的 `chunks` 表存原文与定位信息，FTS 表只做检索；二者通过 `doc_key`/`unit_id` 关联。

## 8. 风险与限制

- **WAL 口径**：含未 checkpoint WAL 的瞬时索引大小为 5.16×（超 3×）。稳态 2.57× 达标。3.1 须确保 WAL 不长期累积（自动 checkpoint / 定期 TRUNCATE）。
- **tokenizer**：`unicode61` 对连续 CJK 不分词，故必须预分词；单字切分使 1 字查询命中量极大（累计 171 万），实际产品需靠 `limit` + BM25 排序收敛，不影响阈值判定。
- **查询构造**：FTS5 phrase 需用双引号包裹规范化结果（如 `"隐 患"`）；查询词含 `"` 等 FTS5 特殊字符需转义，3.1 实现须处理。
- **语料代表性**：合成语料汉字池约 1200 常用字，真实文档的字频分布、文档长度分布可能不同；体积比与延迟量级预计一致，但 3.1 上线后应以真实源数据复测。
- **平台**：benchmark 在 macOS arm64 + bundled SQLite 3.46.0 测得；Windows/Linux 构建体积与延迟可能不同，CI/发布前建议在目标平台复跑。

## 9. 复现

```
bash .artifacts/data-sources-local-index/fts5-bench/run.sh
```

- 源码：`.artifacts/data-sources-local-index/fts5-bench/src/main.rs`（benchmark）、`src/probe.rs`（FTS5 可用性探针）。
- 依赖：`rusqlite 0.32` + `features = ["bundled"]`（见 `Cargo.toml`）。
- 语料运行时生成，不入库；输出 DB 运行后删除。
