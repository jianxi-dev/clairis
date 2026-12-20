use rusqlite::{Connection, params};

fn main() {
    let conn = Connection::open_in_memory().unwrap();
    let sqlite_v: String = conn.query_row("select sqlite_version()", [], |r| r.get(0)).unwrap();
    println!("sqlite_version: {sqlite_v}");

    // FTS5 availability probe
    conn.execute_batch(
        "CREATE VIRTUAL TABLE IF NOT EXISTS t USING fts5(body, tokenize='unicode61');
         INSERT INTO t(body) VALUES ('隐 患 排 查 是 安 全 生 产 的 基 础');",
    )
    .unwrap();
    let n: i64 = conn
        .query_row("SELECT count(*) FROM t WHERE t MATCH ?", params!["\"隐 患\""], |r| r.get(0))
        .unwrap();
    println!("fts5_match_hits: {n}");

    // Confirm the compiled-in FTS5 module list
    let mods: String = conn
        .query_row("SELECT group_concat(name) FROM pragma_module_list() WHERE name LIKE '%fts%'", [], |r| {
            r.get(0)
        })
        .unwrap_or_default();
    println!("fts_modules: {mods}");
    println!("PROBE_OK");
}
