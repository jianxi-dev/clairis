//! 证据包（Context Capsule）与证据单元（票 2.4 / design §D4）。
//!
//! 证据单元是「发给模型的证据块」与「用户存的证据卡」的共同形状：
//! 键集严格为 `evidenceId` / `sourceRef` / `unitKind` / `text` / `score` / `gaps`
//! 六项（camelCase），`unitKind` 是闭集。证据包受单证据 8KB / 整包 40KB 预算
//! 约束，超限只在 `text` 加截断标识、并在 `gaps` 记说明，不新增键。

use serde::{Deserialize, Serialize};

use crate::document_service::SourceRef;

/// 单证据文本上限（UTF-8 字节）。
pub const MAX_EVIDENCE_UNIT_BYTES: usize = 8192;
/// 整包序列化上限（UTF-8 字节）。
pub const MAX_EVIDENCE_PACK_BYTES: usize = 40960;
/// 截断标识后缀。
pub const TRUNCATION_MARKER: &str = "…[truncated]";

/// 证据单元种类（闭集，kebab-case）。未知值反序列化失败。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum UnitKind {
    Heading,
    Paragraph,
    Table,
    List,
    SheetRange,
    Page,
    Selection,
}

impl UnitKind {
    pub fn as_str(self) -> &'static str {
        match self {
            UnitKind::Heading => "heading",
            UnitKind::Paragraph => "paragraph",
            UnitKind::Table => "table",
            UnitKind::List => "list",
            UnitKind::SheetRange => "sheet-range",
            UnitKind::Page => "page",
            UnitKind::Selection => "selection",
        }
    }

    /// 解析闭集取值；越界返回 `None`。
    pub fn parse_str(value: &str) -> Option<Self> {
        match value {
            "heading" => Some(UnitKind::Heading),
            "paragraph" => Some(UnitKind::Paragraph),
            "table" => Some(UnitKind::Table),
            "list" => Some(UnitKind::List),
            "sheet-range" => Some(UnitKind::SheetRange),
            "page" => Some(UnitKind::Page),
            "selection" => Some(UnitKind::Selection),
            _ => None,
        }
    }
}

/// 证据单元：键集固定六项，与前端 `EvidenceUnit` 逐字段对齐（camelCase）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceUnit {
    pub evidence_id: String,
    pub source_ref: SourceRef,
    pub unit_kind: UnitKind,
    pub text: String,
    pub score: f64,
    pub gaps: Vec<String>,
}

/// 证据包：单元数组 + 总字节 + 截断标记 + 缺口说明。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidencePack {
    pub units: Vec<EvidenceUnit>,
    pub total_bytes: usize,
    pub truncated: bool,
    pub gaps: Vec<String>,
}

/// 进程级证据 id 发号器：`ev-<n>`，每次调用单调递增（从 1 起）。
/// 当前文档结构读（`doc_outline` / `doc_read_units`）用它给证据单元分配
/// 回合内唯一 id；同回合多次调用不会重复。
pub fn next_evidence_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    format!("ev-{n}")
}

/// `evidenceId` 合法形如 `ev-<n>`：`ev-` 前缀 + `[A-Za-z0-9._-]+`。
pub fn is_valid_evidence_id(id: &str) -> bool {
    let Some(rest) = id.strip_prefix("ev-") else {
        return false;
    };
    !rest.is_empty()
        && rest
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

/// 用户状态文件名 slug（`evidenceId` / `sessionId` 共用口径）。
pub fn is_safe_slug(id: &str) -> bool {
    !id.is_empty()
        && id != "."
        && id != ".."
        && !id.contains('/')
        && !id.contains('\\')
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

fn utf8_prefix(text: &str, max_bytes: usize) -> String {
    let mut end = max_bytes.min(text.len());
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_string()
}

/// 按 UTF-8 边界截断到 `max_bytes`，超限追加标识后缀。
/// 标识后缀计入 `max_bytes` 预算，返回文本严格 ≤ `max_bytes` 字节。
pub fn truncate_utf8(text: &str, max_bytes: usize) -> (String, bool) {
    if text.len() <= max_bytes {
        return (text.to_string(), false);
    }
    if max_bytes < TRUNCATION_MARKER.len() {
        return (utf8_prefix(TRUNCATION_MARKER, max_bytes), true);
    }
    let mut out = utf8_prefix(text, max_bytes - TRUNCATION_MARKER.len());
    out.push_str(TRUNCATION_MARKER);
    (out, true)
}

fn clamp_score(score: f64) -> f64 {
    if score.is_nan() {
        0.0
    } else {
        score.clamp(0.0, 1.0)
    }
}

/// 规范化证据包：校验 id、去重、钳制 score、单证据 8KB 截断、整包 40KB 截断。
pub fn normalize_evidence_pack(units: Vec<EvidenceUnit>) -> EvidencePack {
    let mut gaps: Vec<String> = Vec::new();
    let mut truncated = false;

    let mut seen: Vec<String> = Vec::new();
    let mut normalized: Vec<EvidenceUnit> = Vec::new();
    for mut unit in units {
        if !is_valid_evidence_id(&unit.evidence_id) {
            gaps.push(format!("invalid-evidence-id: {}", unit.evidence_id));
            truncated = true;
            continue;
        }
        if seen.contains(&unit.evidence_id) {
            gaps.push(format!("duplicate-evidence-id: {}", unit.evidence_id));
            truncated = true;
            continue;
        }
        seen.push(unit.evidence_id.clone());

        unit.score = clamp_score(unit.score);
        if unit.text.len() > MAX_EVIDENCE_UNIT_BYTES {
            let (text, _) = truncate_utf8(&unit.text, MAX_EVIDENCE_UNIT_BYTES);
            unit.text = text;
            unit.gaps.push(format!(
                "truncated: text 超过 {} 字节，已按 UTF-8 边界截断",
                MAX_EVIDENCE_UNIT_BYTES
            ));
            truncated = true;
        }
        normalized.push(unit);
    }

    // 整包预算：完整 `EvidencePack` 序列化结果（含 units 信封与截断说明）≤ 40KB。
    let mut kept = normalized;
    let mut dropped = 0usize;
    let base_gaps = gaps.clone();
    let base_truncated = truncated;
    let build_pack = move |units: &Vec<EvidenceUnit>, dropped_count: usize| -> EvidencePack {
        let total_bytes = serde_json::to_string(units)
            .map(|s| s.len())
            .unwrap_or(0);
        let mut all_gaps = base_gaps.clone();
        if dropped_count > 0 {
            all_gaps.push(format!(
                "truncated: 证据包超过 {} 字节，已丢弃 {} 个末尾单元",
                MAX_EVIDENCE_PACK_BYTES, dropped_count
            ));
        }
        EvidencePack {
            units: units.clone(),
            total_bytes,
            truncated: base_truncated || dropped_count > 0,
            gaps: all_gaps,
        }
    };
    while !kept.is_empty() {
        let candidate = build_pack(&kept, dropped);
        let size = serde_json::to_string(&candidate)
            .map(|s| s.len())
            .unwrap_or(usize::MAX);
        if size <= MAX_EVIDENCE_PACK_BYTES {
            break;
        }
        kept.pop();
        dropped += 1;
    }
    if dropped > 0 {
        truncated = true;
    }
    let mut pack = build_pack(&kept, dropped);
    pack.truncated = truncated;
    // 兜底：极端情况下空包（仅 gaps 说明）仍超限时收缩 gaps。
    if serde_json::to_string(&pack)
        .map(|s| s.len())
        .unwrap_or(usize::MAX)
        > MAX_EVIDENCE_PACK_BYTES
    {
        pack.gaps.clear();
        pack.gaps.push(format!(
            "truncated: 证据包超过 {} 字节",
            MAX_EVIDENCE_PACK_BYTES
        ));
        pack.truncated = true;
    }
    pack
}

/// 常驻「引用规范」段：**无条件**拼进系统上下文，不依赖证据包是否为空。
///
/// 真机缺陷 #3026 的根因：引用格式说明原先只在 `format_evidence_context` 里，
/// 用户未开文档 / 证据包为空时系统上下文完全没有引用规范，模型会照文档原稿的
/// `[237]` 这类内部编号编造 `[[ev:237]]`，全部被 `invalid-citation` 剥离。
pub const CITATION_RULE_CONTEXT: &str = "## 引用规范（必须遵守）\n\n\
引用任何资料（证据包单元、`workspace_search` 命中、`doc_outline` / `doc_read_units` / `table_query` 返回的单元）时，正文必须用 `[[ev:<evidenceId>]]` 标注；`evidenceId` 必须**逐字复制**自工具结果或证据包中的 `evidenceId` 字段（形如 `ev-12`），**禁止**根据文档原文里的 `[数字]` 编号自行编造——例如工具结果给出 `evidenceId: ev-12` 时，标注必须写全 `[[ev:ev-12]]`，**不要省略 `ev-` 前缀**写成 `[[ev:12]]`。文档原稿中的 `[237]`、`[308]` 等是原文自身编号，不是引用标记。没有可引用证据时不要输出任何引用标记。";

/// 把证据包格式化成给模型看的上下文块（含引用标注说明）。
pub fn format_evidence_context(pack: &EvidencePack) -> String {
    let mut out = String::new();
    out.push_str("## 证据包（Context Capsule）\n\n");
    out.push_str("以下是与本次问题相关的证据单元。回答时如引用某条证据，请用 `[[ev:<evidenceId>]]` 标注。\n\n");
    for unit in &pack.units {
        out.push_str(&format!(
            "### {}（{}，score={:.2}）\n",
            unit.evidence_id,
            unit.unit_kind.as_str(),
            unit.score
        ));
        out.push_str(&format!(
            "- 来源：{}（{}）\n",
            unit.source_ref.title, unit.source_ref.kind
        ));
        if !unit.source_ref.quote.is_empty() {
            out.push_str(&format!("- 摘录：{}\n", unit.source_ref.quote));
        }
        out.push_str(&format!("```\n{}\n```\n", unit.text));
        if !unit.gaps.is_empty() {
            out.push_str(&format!("- 缺口：{}\n", unit.gaps.join("；")));
        }
        out.push('\n');
    }
    if pack.truncated {
        out.push_str(&format!(
            "> 证据包已截断（总字节 {}）：{}\n",
            pack.total_bytes,
            pack.gaps.join("；")
        ));
    }
    out
}

/// 组装系统上下文：既有系统上下文 + 证据包（若有）。
/// 引用规范由 `build_system_context` 常驻提供（#3026），此处不重复注入。
pub fn compose_system_context(base: &str, pack: Option<&EvidencePack>) -> String {
    let mut out = base.to_string();
    if let Some(pack) = pack {
        if !pack.units.is_empty() {
            out.push_str("\n\n");
            out.push_str(&format_evidence_context(pack));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document_service::SourceLocator;
    use serde_json::json;

    fn source_ref() -> SourceRef {
        SourceRef {
            source_id: "local-doc".into(),
            doc_key: "doc:/tmp/a.md".into(),
            kind: "markdown".into(),
            title: "甲笔记".into(),
            locator: SourceLocator::default(),
            quote: "摘录".into(),
            revision: "r1".into(),
            captured_at: "2026-01-01T00:00:00.000Z".into(),
        }
    }

    fn unit(id: &str, text: &str) -> EvidenceUnit {
        EvidenceUnit {
            evidence_id: id.into(),
            source_ref: source_ref(),
            unit_kind: UnitKind::Paragraph,
            text: text.into(),
            score: 1.0,
            gaps: vec![],
        }
    }

    #[test]
    fn 键集严格六项且_camel_case() {
        let value = serde_json::to_value(unit("ev-1", "正文")).unwrap();
        let obj = value.as_object().unwrap();
        let mut keys: Vec<&str> = obj.keys().map(|s| s.as_str()).collect();
        keys.sort();
        assert_eq!(
            keys,
            vec!["evidenceId", "gaps", "score", "sourceRef", "text", "unitKind"]
        );
        assert!(value.get("truncated").is_none());
    }

    #[test]
    fn 闭集拒绝未知_kind() {
        let bad = json!({
            "evidenceId": "ev-1",
            "sourceRef": source_ref(),
            "unitKind": "video",
            "text": "x",
            "score": 1.0,
            "gaps": []
        });
        let err = serde_json::from_value::<EvidenceUnit>(bad).unwrap_err();
        assert!(err.to_string().contains("unknown variant") || err.to_string().contains("video"));
    }

    #[test]
    fn 单证据超_8192_截断带标识() {
        let big = "字".repeat(5000); // 15000 字节
        let pack = normalize_evidence_pack(vec![unit("ev-1", &big)]);
        let text = &pack.units[0].text;
        assert!(
            text.len() <= MAX_EVIDENCE_UNIT_BYTES,
            "截断文本连同标识必须 ≤ 8192 字节，实际 {}",
            text.len()
        );
        assert!(text.ends_with(TRUNCATION_MARKER));
        assert!(pack.truncated);
        assert!(pack.units[0].gaps.iter().any(|g| g.contains("truncated")));
    }

    #[test]
    fn 整包超_40960_截断并标记() {
        let big = "字".repeat(5000);
        let units: Vec<EvidenceUnit> = (1..=12)
            .map(|n| unit(&format!("ev-{n}"), &big))
            .collect();
        let pack = normalize_evidence_pack(units);
        assert!(pack.truncated);
        assert!(pack.total_bytes <= MAX_EVIDENCE_PACK_BYTES);
        let serialized = serde_json::to_string(&pack).unwrap();
        assert!(
            serialized.len() <= MAX_EVIDENCE_PACK_BYTES,
            "整包序列化必须 ≤ 40960 字节，实际 {}",
            serialized.len()
        );
        assert!(pack.gaps.iter().any(|g| g.contains("truncated")));
        assert!(pack.units.len() < 12);
    }

    #[test]
    fn unit_kind_parse_str_闭集() {
        for kind in [
            "heading",
            "paragraph",
            "table",
            "list",
            "sheet-range",
            "page",
            "selection",
        ] {
            let parsed = UnitKind::parse_str(kind).expect("闭集内取值应可解析");
            assert_eq!(parsed.as_str(), kind);
        }
        assert!(UnitKind::parse_str("video").is_none());
        assert!(UnitKind::parse_str("sheet_range").is_none());
    }

    #[test]
    fn score_钳制_去重_非法_id() {
        let mut a = unit("ev-1", "甲");
        a.score = 2.5;
        let mut b = unit("ev-1", "乙");
        b.score = -1.0;
        let pack = normalize_evidence_pack(vec![a, b, unit("bad", "丙")]);
        assert_eq!(pack.units.len(), 1);
        assert_eq!(pack.units[0].score, 1.0);
        assert!(pack.truncated);
        assert!(pack.gaps.iter().any(|g| g.contains("invalid-evidence-id")));
    }

    #[test]
    fn next_evidence_id_单调递增且合法() {
        let a = next_evidence_id();
        let b = next_evidence_id();
        assert!(is_valid_evidence_id(&a), "got {a}");
        assert!(is_valid_evidence_id(&b), "got {b}");
        assert_ne!(a, b, "两次发号不应重复");
        let na: u64 = a.strip_prefix("ev-").unwrap().parse().unwrap();
        let nb: u64 = b.strip_prefix("ev-").unwrap().parse().unwrap();
        assert!(nb > na, "应单调递增：{a} -> {b}");
    }

    #[test]
    fn 合法_id_口径() {
        assert!(is_valid_evidence_id("ev-1"));
        assert!(is_valid_evidence_id("ev-1.2_3-4"));
        assert!(!is_valid_evidence_id("ev-"));
        assert!(!is_valid_evidence_id("ev-a/b"));
        assert!(!is_valid_evidence_id("ev-../x"));
        assert!(!is_valid_evidence_id("ev-有"));
        assert!(!is_valid_evidence_id("EV-1"));
    }

    #[test]
    fn 提示上下文含证据与引用说明且以系统上下文开头() {
        let pack = normalize_evidence_pack(vec![unit("ev-1", "证据正文")]);
        let base = "系统指令".to_string();
        let composed = compose_system_context(&base, Some(&pack));
        assert!(composed.starts_with("系统指令"));
        assert!(composed.contains("ev-1"));
        assert!(composed.contains("证据正文"));
        assert!(composed.contains("[[ev:"));
    }

    #[test]
    fn 空包不注入证据块() {
        let pack = normalize_evidence_pack(vec![]);
        let composed = compose_system_context("系统指令", Some(&pack));
        assert_eq!(composed, "系统指令");
    }

    #[test]
    fn 引用规范常量含格式与禁止编造语义() {
        // #3026：规范由 build_system_context 常驻注入，此处守护文案本身。
        assert!(CITATION_RULE_CONTEXT.contains("[[ev:"));
        assert!(CITATION_RULE_CONTEXT.contains("evidenceId"));
        assert!(CITATION_RULE_CONTEXT.contains("禁止"));
        assert!(CITATION_RULE_CONTEXT.contains("引用规范"));
    }
}
