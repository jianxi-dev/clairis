//! CJK 预分词规范化 + FTS5 phrase 构造（design D9，纯 Rust，不写自定义 C tokenizer）。

/// 判断字符是否为 CJK 表意文字（含扩展 A / B / 兼容区）。
fn is_cjk(c: char) -> bool {
    matches!(c as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0xF900..=0xFAFF | 0x20000..=0x2FA1F)
}

/// 规范化：CJK 字符逐字空格分隔；Latin / 数字小写成词；标点 → 空格。
pub fn normalize(text: &str) -> String {
    let mut out = String::with_capacity(text.len() * 2);
    let mut word = String::new();
    let mut flush = |word: &mut String, out: &mut String| {
        if !word.is_empty() {
            if !out.is_empty() {
                out.push(' ');
            }
            out.push_str(word);
            word.clear();
        }
    };
    for c in text.chars() {
        if is_cjk(c) {
            flush(&mut word, &mut out);
            if !out.is_empty() {
                out.push(' ');
            }
            out.push(c);
        } else if c.is_alphanumeric() {
            word.extend(c.to_lowercase());
        } else {
            flush(&mut word, &mut out);
        }
    }
    flush(&mut word, &mut out);
    out
}

/// 把规范化结果包成 FTS5 phrase（双引号转义）。
pub fn to_fts_phrase(query: &str) -> String {
    let normalized = normalize(query);
    format!("\"{}\"", normalized.replace('"', "\"\""))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_char_chinese() {
        assert_eq!(normalize("隐"), "隐");
        assert_eq!(normalize("患"), "患");
    }

    #[test]
    fn two_and_three_char_chinese_are_separated() {
        assert_eq!(normalize("隐患"), "隐 患");
        assert_eq!(normalize("安全生产"), "安 全 生 产");
    }

    #[test]
    fn mixed_chinese_and_english() {
        assert_eq!(normalize("安全safety生产"), "安 全 safety 生 产");
    }

    #[test]
    fn punctuation_becomes_space() {
        assert_eq!(normalize("隐患,排查;治理."), "隐 患 排 查 治 理");
    }

    #[test]
    fn traditional_and_variant_chars() {
        assert_eq!(normalize("隱患"), "隱 患");
        assert_eq!(normalize("體检"), "體 检");
    }

    #[test]
    fn phrase_escapes_quotes() {
        assert_eq!(to_fts_phrase("隐患"), "\"隐 患\"");
        assert_eq!(to_fts_phrase("a\"b"), "\"a b\"");
    }

    #[test]
    fn fts_index_hits_all_cases() {
        let dir = tempfile::Builder::new()
            .prefix("biaoyue_cjk_fts_")
            .tempdir()
            .unwrap();
        let conn = rusqlite::Connection::open(dir.path().join("cjk.db")).unwrap();
        conn.execute_batch(
            "CREATE VIRTUAL TABLE t USING fts5(body, tokenize='unicode61');",
        )
        .unwrap();
        let docs = [
            "隐患排查治理制度",
            "安全生产责任体系",
            "安全safety生产手册",
            "隐患,排查;治理.",
            "隱患整改通知",
            "設備體檢報告",
        ];
        for doc in docs {
            conn.execute(
                "INSERT INTO t(body) VALUES (?1)",
                [normalize(doc)],
            )
            .unwrap();
        }
        let cases = [
            ("隐", "隐患排查治理制度"),
            ("隐患", "隐患排查治理制度"),
            ("排查治理", "隐患排查治理制度"),
            ("安全safety生产", "安全safety生产手册"),
            ("排查", "隐患,排查;治理."),
            ("隱患", "隱患整改通知"),
            ("體檢", "設備體檢報告"),
        ];
        for (query, expected) in cases {
            let phrase = to_fts_phrase(query);
            let mut stmt = conn
                .prepare("SELECT body FROM t WHERE t MATCH ?1")
                .unwrap();
            let hits: Vec<String> = stmt
                .query_map([phrase], |r| r.get(0))
                .unwrap()
                .flatten()
                .collect();
            assert!(
                hits.iter().any(|h| h.contains(&normalize(expected))),
                "查询 {query:?} 未命中 {expected:?}（命中 {hits:?}）"
            );
        }
    }
}
