// FTS5 10万页中文 benchmark（ticket 1.1 / change data-sources-local-index）
//
// 方案（design D9）：
//   - 规范化：CJK 字符逐字空格分隔；Latin/数字词小写；标点 → 空格。
//   - 查询：FTS5 phrase，如 "隐 患"。
//   - 索引：独立 FTS5 表（standalone），contentless 不需要；此处用普通 fts5 表（非外部内容表）。
//   - 语料：100,000 页合成中文文档（每页 ~400-800 CJK 字符 + 少量 Latin/数字）。
//
// 输出：JSON 到 stdout（含 source_bytes / index_bytes / ratio / build_seconds /
//       每类查询的 p50/p95/max 与命中数）。

use rusqlite::{Connection, params};
use std::collections::HashSet;
use std::time::Instant;

const N_PAGES: usize = 100_000;
const SEED: u64 = 20261221;

// ---- 确定性伪随机（xorshift64*）----
struct Rng(u64);
impl Rng {
    fn new(seed: u64) -> Self { Rng(seed) }
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545F4914F6CDD1D)
    }
    fn below(&mut self, n: usize) -> usize { (self.next() % (n as u64)) as usize }
}

// ---- 语料构造 ----
// 常用汉字池（约 1200 字），覆盖安全/生产/技术/通用语义。
const HAN: &[&str] = &[
    "隐","患","排","查","是","安","全","生","产","的","基","础","工","作","人","员","必","须",
    "遵","守","规","章","制","度","操","程","设","备","检","修","维","护","记","录","台","账",
    "车","间","场","所","危","险","源","辨","识","评","价","控","管","理","责","任","落","实",
    "教","育","培","训","考","核","上","岗","证","件","齐","全","有","效","防","护","用","品",
    "消","防","器","材","疏","通","通","道","出","口","标","志","清","晰","应","急","预","案",
    "演","练","物","资","储","备","抢","险","救","援","队","伍","装","备","物","资","仓","库",
    "天","然","气","石","油","化","工","原","料","中","间","体","产","品","质","量","标","准",
    "环","境","保","护","污","染","治","理","废","水","废","气","噪","声","振","动","监","测",
    "数","据","分","析","报","告","表","图","表","曲","线","趋","势","预","测","警","报","阈",
    "值","参","数","指","标","体","系","流","程","节","点","输","入","输","出","反","馈","闭",
    "环","信","息","系","统","平","台","模","块","功","能","权","限","角","色","分","配","审",
    "批","签","字","盖","章","归","档","保","存","期","限","年","月","日","时","分","秒","次",
    "第","条","款","项","目","录","附","件","说","明","注","释","参","考","文","献","名","称",
    "编","号","版","本","状","态","结","果","效","率","成","本","利","润","收","入","支","出",
    "计","划","目","标","任","务","进","度","里","程","碑","关","键","路","径","方","法","工",
    "具","模","型","算","法","公","式","推","导","论","证","假","设","验","证","误","差","精",
    "度","稳","定","性","可","靠","性","维","修","性","可","用","性","性","能","测","试","压",
    "力","负","载","容","量","带","宽","延","迟","吞","吐","量","并","发","线","程","进","程",
    "同","步","异","步","队","列","缓","冲","池","连","接","事","务","锁","死","回","滚","提",
    "交","持","久","化","缓","存","索","引","查","询","优","化","器","执","行","计","划","解",
    "析","树","节","点","深","度","广","度","优","先","堆","栈","队","列","图","遍","历","动",
    "态","规","划","贪","心","回","溯","剪","枝","搜","索","空","间","复","杂","度","时","间",
    "常","数","因","子","对","数","线","性","平","方","指","数","规","模","化","抽","象","封",
    "装","继","承","多","态","接","口","协","议","约","定","格","式","编","码","解","码","压",
    "缩","加","密","签","名","验","签","证","书","令","牌","身","份","认","授","权","访","问",
    "控","制","列","表","白","名","单","黑","名","单","过","滤","匹","配","正","则","表","达",
    "式","语","法","语","义","上","下","文","词","典","语","料","库","文","档","知","识","图",
    "谱","实","体","关","系","属","性","事","件","驱","动","消","息","队","列","发","布","订",
    "阅","中","间","件","网","关","代","理","负","载","均","衡","集","群","分","布","式","一",
    "致","性","最","终","原","子","性","隔","离","持","久","性","冲","突","解","决","策","略",
    "协","调","者","选","主","投","票","选","举","日","志","审","计","追","溯","链","路","版",
    "本","控","制","变","更","管","理","发","布","上","线","回","退","灰","度","金","丝","雀",
    "蓝","绿","部","署","容","灾","备","份","恢","复","演","练","桌","面","推","演","应","急",
    "响","警","处","置","善","后","复","盘","总","结","经","验","教","训","改","进","措","施",
    "闭","环","跟","踪","验","收","评","审","专","家","论","证","批","准","备","案","报","送",
    "上","级","主","管","部","门","监","督","检","查","抽","查","暗","访","四","不","两","直",
    "飞","机","起","重","吊","装","高","处","作","业","动","火","作","业","受","限","空","间",
    "临","时","用","电","盲","板","抽","堵","土","方","开","挖","爆","破","作","业","辐","射",
    "放","射","性","毒","害","粉","尘","高","温","低","温","噪","声","振","动","电","磁","辐",
    "射","实","验","室","危","险","废","物","固","体","废","物","危","废","电","池","灯","管",
    "墨","盒","硒","鼓","擦","试","纸","吸","附","棉","纱","手","套","口","罩","面","具","护",
    "目","镜","安","全","帽","安","全","带","防","滑","鞋","绝","缘","鞋","防","酸","碱","服",
    "防","静","服","反","光","背","心","监","护","制","度","交","接","班","巡","检","例","行",
    "检","查","专","项","检","查","综","合","检","查","节","假","日","检","查","季","节","性",
    "检","查","设","备","设","施","安","全","附","件","联","锁","装","置","报","警","器","安",
    "全","阀","压","力","表","温","度","计","液","位","计","流","量","计","在","线","检","测",
    "报","警","值","设","定","核","对","试","验","周","期","检","定","校","准","验","收","标",
    "准","操","作","程","序","岗","位","作","业","指","导","书","安","全","须","知","危","险",
    "告","知","卡","承","包","协","议","安","全","协","议","隐","患","排","查","治","理","方",
    "案","资","金","保","障","时","限","要","求","整","改","措","施","责","任","人","验","收",
    "标","准","复","工","复","产","条","件","审","查","批","准","发","生","事","故","抢","险",
    "救","援","善","后","处","理","事","故","调","查","报","告","责","任","追","究","处","罚",
    "结","案","归","档","借","鉴","警","示","教","育","防","微","杜","渐","长","效","机","制",
    "常","态","化","管","理","精","细","化","标","准","化","信","息","化","智","能","化","自",
    "动","化","数","字","化","转","型","升","级","改","造","技","术","进","步","工","艺","改",
    "进","设","备","更","新","迭","代","优","化","性","能","提","升","效","率","降","本","增",
    "质","增","效","节","能","减","排","绿","色","低","碳","循","环","经","济","可","持","续",
    "发","展","战","略","规","划","蓝","图","愿","景","使","命","价","值","观","文","化","建",
    "设","团","队","精","神","企","业","形","象","品","牌","价","值","核","心","竞","争","力",
    "市","场","占","有","率","客","户","满","意","度","忠","诚","度","美","誉","度","知","名",
    "度","诚","信","经","营","守","法","合","规","公","平","竞","争","反","不","正","当","竞",
    "争","商","业","秘","密","知","识","产","权","专","利","商","标","著","作","权","技","术",
    "合","同","履","约","纠","纷","调","解","仲","裁","诉","讼","法","律","法","规","规","范",
    "性","文","件","强","制","性","标","准","推","荐","性","标","准","团","体","标","准","地",
    "方","标","准","行","业","标","准","国","家","标","准","国","际","标","准","等","效","采",
    "用","偏","差","修","正","补","偿","不","确","定","度","测","量","评","定","检","验","检",
    "测","认","可","计","量","检","定","校","准","原","理","方","法","比","较","验","证","核",
    "对","检","查","现","场","核","查","文","件","审","查","专","项","评","审","内","部","审",
    "核","外","部","审","核","管","理","评","审","持","续","改","进","纠","正","措","施","预",
    "防","措","施","不","符","合","项","观","察","项","建","议","项","整","改","跟","踪","验",
    "证","效","果","评","价","绩","效","考","核","奖","惩","兑","现","问","题","导","向","结",
    "果","导","向","过","程","控","制","闭","环","管","理","系","统","思","维","全","面","质",
    "量","管","理","风","险","管","理","知","识","管","理","项","目","管","理","时","间","管",
    "理","成","本","管","理","资","源","管","理","沟","通","管","理","冲","突","管","理","变",
    "更","管","理","配","置","管","理","需","求","管","理","范","围","管","理","进","度","管",
];

const LATIN_WORDS: &[&str] = &[
    "safety", "production", "hazard", "inspection", "management", "system", "equipment",
    "maintenance", "training", "emergency", "response", "protection", "monitoring", "analysis",
    "database", "index", "query", "search", "benchmark", "performance", "latency", "throughput",
    "sqlite", "fts5", "tokenizer", "unicode61", "bm25", "phrase", "document", "workspace",
    "source", "agent", "evidence", "citation", "snapshot", "version", "release", "build",
    "deploy", "server", "client", "network", "protocol", "security", "encryption", "signature",
    "certificate", "authentication", "authorization", "permission", "role", "policy",
    "algorithm", "function", "variable", "constant", "parameter", "argument", "return",
    "module", "package", "library", "framework", "interface", "implementation", "abstract",
    "concrete", "generic", "trait", "struct", "enum", "closure", "iterator", "collection",
    "vector", "matrix", "tensor", "gradient", "optimization", "convergence", "iteration",
    "recursion", "dynamic", "static", "compile", "runtime", "memory", "cache", "buffer",
    "thread", "process", "concurrent", "parallel", "serial", "synchronize", "mutex",
    "semaphore", "deadlock", "starvation", "priority", "schedule", "dispatch", "queue",
    "stack", "heap", "tree", "graph", "hash", "sort", "filter", "map", "reduce", "join",
    "aggregate", "transform", "pipeline", "stream", "batch", "window", "sample", "signal",
];

const DIGITS: &[&str] = &["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

const PUNCT: &[&str] = &["，", "。", "、", "；", "：", "！", "？", "（", "）", "《", "》", "—", "…", "·", " ", " "];

fn is_cjk(c: char) -> bool {
    matches!(c,
        '\u{4E00}'..='\u{9FFF}' | '\u{3400}'..='\u{4DBF}' | '\u{F900}'..='\u{FAFF}')
}

/// D9 规范化：CJK 逐字空格分隔；Latin/数字词小写；标点 → 空格。
fn normalize(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    let mut word = String::new();
    let flush = |out: &mut String, word: &mut String| {
        if !word.is_empty() {
            if !out.is_empty() { out.push(' '); }
            out.push_str(&word.to_lowercase());
            word.clear();
        }
    };
    for c in s.chars() {
        if is_cjk(c) {
            flush(&mut out, &mut word);
            if !out.is_empty() { out.push(' '); }
            out.push(c);
        } else if c.is_ascii_alphanumeric() {
            word.push(c);
        } else {
            flush(&mut out, &mut word);
        }
    }
    flush(&mut out, &mut word);
    out
}

fn to_bigram(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    let mut run = String::new();
    let flush = |out: &mut String, run: &mut String| {
        let chars: Vec<char> = run.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            if i + 1 < chars.len() {
                if !out.is_empty() { out.push(' '); }
                out.push(chars[i]);
                out.push(chars[i + 1]);
                i += 2;
            } else {
                if !out.is_empty() { out.push(' '); }
                out.push(chars[i]);
                i += 1;
            }
        }
        run.clear();
    };
    for c in s.chars() {
        if is_cjk(c) {
            run.push(c);
        } else if c.is_ascii_alphanumeric() {
            if !out.is_empty() { out.push(' '); }
            out.push(c);
        } else {
            flush(&mut out, &mut run);
        }
    }
    flush(&mut out, &mut run);
    out
}

fn gen_page(rng: &mut Rng, idx: usize) -> String {
    let mut s = String::new();
    // 标题
    let title_len = 6 + rng.below(10);
    for _ in 0..title_len { s.push_str(HAN[rng.below(HAN.len())]); }
    s.push('。');
    // 正文：400-800 个 CJK 字符（含标点/拉丁/数字）
    let body_len = 400 + rng.below(401);
    let mut cjk_count = 0;
    while cjk_count < body_len {
        match rng.below(100) {
            0..=79 => { s.push_str(HAN[rng.below(HAN.len())]); cjk_count += 1; }
            80..=89 => { s.push_str(LATIN_WORDS[rng.below(LATIN_WORDS.len())]); s.push(' '); }
            90..=94 => { s.push_str(DIGITS[rng.below(DIGITS.len())]); s.push(' '); }
            _ => { s.push_str(PUNCT[rng.below(PUNCT.len())]); }
        }
    }
    // 注入确定性查询词，保证 1/2/3 字查询必中（每页按 idx 轮换注入）
    let one = ["隐", "查", "安", "产", "管", "全", "防", "检", "数", "系"];
    let two = ["隐患", "排查", "安全", "生产", "管理", "防护", "检查", "数据", "系统", "风险"];
    let three = ["安全生产", "隐患排查", "风险管理", "应急预案", "防护装备", "监测数据", "信息系统", "操作流程", "责任制度", "培训考核"];
    let mix = ["安全 production", "隐患 inspection", "风险 management", "数据 analysis", "设备 equipment"];
    fn pick<'a>(arr: &'a [&'a str], n: usize, idx: usize) -> &'a str { arr[(idx / n) % arr.len()] }
    s.push('。');
    s.push_str(pick(&one, 1, idx));
    s.push('。');
    s.push_str(pick(&two, 1, idx));
    s.push('。');
    s.push_str(pick(&three, 1, idx));
    s.push('。');
    s.push_str(pick(&mix, 1, idx));
    s.push('。');
    s
}

fn percentile(sorted: &mut Vec<f64>, p: f64) -> f64 {
    if sorted.is_empty() { return f64::NAN; }
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let idx = ((p / 100.0) * (sorted.len() - 1) as f64).round() as usize;
    sorted[idx]
}

fn main() {
    let db_path = std::env::args().nth(1).unwrap_or_else(|| "bench.db".to_string());
    let _ = std::fs::remove_file(&db_path);
    let _ = std::fs::remove_file(format!("{db_path}-wal"));
    let _ = std::fs::remove_file(format!("{db_path}-shm"));

    let mut rng = Rng::new(SEED);

    // 1) 生成语料 + 规范化，统计源文本字节
    let t0 = Instant::now();
    let mut pages: Vec<(i64, String, String)> = Vec::with_capacity(N_PAGES);
    let mut source_bytes: u64 = 0;
    for i in 0..N_PAGES {
        let raw = gen_page(&mut rng, i);
        source_bytes += raw.len() as u64;
        let norm = normalize(&raw);
        pages.push((i as i64, raw, norm));
    }
    let gen_secs = t0.elapsed().as_secs_f64();

    // 2) 建库 + FTS5 表（standalone）
    let conn = Connection::open(&db_path).unwrap();
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         PRAGMA busy_timeout=5000;
         CREATE VIRTUAL TABLE pages USING fts5(title, body, tokenize='unicode61');",
    )
    .unwrap();

    let t1 = Instant::now();
    {
        let tx = conn.unchecked_transaction().unwrap();
        {
            let mut stmt = tx.prepare("INSERT INTO pages(title, body) VALUES (?1, ?2)").unwrap();
            for (i, _raw, norm) in &pages {
                // title 取规范化文本首段（前 20 字符），body 为全文
                let title: String = norm.chars().take(20).collect();
                stmt.execute(params![title, norm]).unwrap();
                let _ = i;
            }
        }
        tx.commit().unwrap();
    }
    let build_secs = t1.elapsed().as_secs_f64();
    let pages_snapshot = pages.clone();

    // 3) 索引字节：先 TRUNCATE checkpoint 把 WAL 落盘，再量 DB 文件（稳态占用）
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    let db_bytes = std::fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);
    let wal_bytes = std::fs::metadata(format!("{db_path}-wal")).map(|m| m.len()).unwrap_or(0);
    let index_bytes = db_bytes + wal_bytes;
    let ratio = index_bytes as f64 / source_bytes as f64;

    // 3.5) bigram 对照：把 CJK 连续段切成二字组（bigram）建独立表，量测体积与查询延迟。
    // 用于阈值不达标时的备选路径记录（design D9）。
    let bigram = {
        let t = conn.unchecked_transaction().unwrap();
        t.execute_batch("CREATE VIRTUAL TABLE pages_bi USING fts5(body, tokenize='unicode61');").unwrap();
        {
            let mut stmt = t.prepare("INSERT INTO pages_bi(body) VALUES (?1)").unwrap();
            for (i, _raw, norm) in &pages_snapshot {
                let _ = i;
                stmt.execute(params![to_bigram(norm)]).unwrap();
            }
        }
        t.commit().unwrap();
        let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        let bytes = std::fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);
        let mut lat = Vec::new();
        for q in ["隐患", "排查", "安全", "生产", "管理"] {
            let phrase = to_bigram(q);
            let sql = format!("SELECT count(*) FROM pages_bi WHERE pages_bi MATCH '\"{}\"'", phrase.replace('"', ""));
            let t0 = Instant::now();
            let _ = conn.query_row(&sql, [], |r| r.get::<_, i64>(0)).unwrap();
            lat.push(t0.elapsed().as_secs_f64() * 1000.0);
        }
        (bytes, lat)
    };
    println!("  \"bigram_index_bytes\": {},", bigram.0);
    println!("  \"bigram_ratio\": {:.4},", bigram.0 as f64 / source_bytes as f64);
    println!("  \"bigram_q2_p50_ms\": {:.3},", percentile(&mut bigram.1.clone(), 50.0));
    println!("  \"bigram_q2_p95_ms\": {:.3},", percentile(&mut bigram.1.clone(), 95.0));

    // 4) 查询延迟
    // 查询词表：每类 20 个不同查询（去重后仍 ≥20）
    let one_queries = ["隐","查","安","产","管","全","防","检","数","系",
                       "危","险","源","辨","识","评","价","控","制","责"];
    let two_queries = ["隐患","排查","安全","生产","管理","防护","检查","数据","系统","风险",
                       "危险","辨识","评价","控制","责任","落实","教育","培训","考核","消防"];
    let three_queries = ["安全生产","隐患排查","风险管理","应急预案","防护装备","监测数据","信息系统","操作流程","责任制度","培训考核",
                         "危险源","辨识评价","控制措施","责任落实","教育培训","考核标准","消防器材","疏散通道","应急演练","救援队伍"];
    let mix_queries = ["安全 production","隐患 inspection","风险 management","数据 analysis","设备 equipment",
                       "生产 safety","排查 hazard","管理 control","检测 monitoring","系统 system",
                       "防护 protection","应急 emergency","培训 training","消防 fire","数据 data",
                       "设备 device","操作 operation","维护 maintenance","监测 monitor","质量 quality"];

    fn run_queries(conn: &Connection, queries: &[&str]) -> (Vec<f64>, i64) {
        let mut lat = Vec::with_capacity(queries.len());
        let mut total_hits = 0i64;
        let mut seen = HashSet::new();
        for q in queries {
            if !seen.insert(*q) { continue; }
            let phrase = normalize(q);
            let sql = format!("SELECT count(*) FROM pages WHERE pages MATCH '\"{}\"'", phrase.replace('"', ""));
            let t = Instant::now();
            let n: i64 = conn.query_row(&sql, [], |r| r.get(0)).unwrap();
            lat.push(t.elapsed().as_secs_f64() * 1000.0);
            total_hits += n;
        }
        (lat, total_hits)
    }

    // 预热
    let _ = conn.query_row("SELECT count(*) FROM pages WHERE pages MATCH '\"隐 患\"'", [], |r| r.get::<_, i64>(0)).unwrap();

    let (mut l1, h1) = run_queries(&conn, &one_queries);
    let (mut l2, h2) = run_queries(&conn, &two_queries);
    let (mut l3, h3) = run_queries(&conn, &three_queries);
    let (mut lm, hm) = run_queries(&conn, &mix_queries);

    let p50_1 = percentile(&mut l1, 50.0); let p95_1 = percentile(&mut l1, 95.0);
    let p50_2 = percentile(&mut l2, 50.0); let p95_2 = percentile(&mut l2, 95.0);
    let p50_3 = percentile(&mut l3, 50.0); let p95_3 = percentile(&mut l3, 95.0);
    let p50_m = percentile(&mut lm, 50.0); let p95_m = percentile(&mut lm, 95.0);

    // 行数核对
    let rows: i64 = conn.query_row("SELECT count(*) FROM pages", [], |r| r.get(0)).unwrap();

    // 输出 JSON
    println!("{{");
    println!("  \"sqlite_version\": \"{}\",", sqlite_version(&conn));
    println!("  \"rusqlite_version\": \"0.32.1\",");
    println!("  \"pages\": {},", N_PAGES);
    println!("  \"rows_in_fts\": {},", rows);
    println!("  \"source_bytes\": {},", source_bytes);
    println!("  \"db_bytes\": {},", db_bytes);
    println!("  \"wal_bytes\": {},", wal_bytes);
    println!("  \"index_bytes\": {},", index_bytes);
    println!("  \"ratio\": {:.4},", ratio);
    println!("  \"gen_seconds\": {:.3},", gen_secs);
    println!("  \"build_seconds\": {:.3},", build_secs);
    println!("  \"q1\": {{\"n\": {}, \"hits\": {}, \"p50_ms\": {:.3}, \"p95_ms\": {:.3}, \"max_ms\": {:.3}}},", l1.len(), h1, p50_1, p95_1, l1.iter().cloned().fold(0.0, f64::max));
    println!("  \"q2\": {{\"n\": {}, \"hits\": {}, \"p50_ms\": {:.3}, \"p95_ms\": {:.3}, \"max_ms\": {:.3}}},", l2.len(), h2, p50_2, p95_2, l2.iter().cloned().fold(0.0, f64::max));
    println!("  \"q3\": {{\"n\": {}, \"hits\": {}, \"p50_ms\": {:.3}, \"p95_ms\": {:.3}, \"max_ms\": {:.3}}},", l3.len(), h3, p50_3, p95_3, l3.iter().cloned().fold(0.0, f64::max));
    println!("  \"qmix\": {{\"n\": {}, \"hits\": {}, \"p50_ms\": {:.3}, \"p95_ms\": {:.3}, \"max_ms\": {:.3}}}", lm.len(), hm, p50_m, p95_m, lm.iter().cloned().fold(0.0, f64::max));
    println!("}}");
}

fn sqlite_version(conn: &Connection) -> String {
    conn.query_row("select sqlite_version()", [], |r| r.get(0)).unwrap()
}
