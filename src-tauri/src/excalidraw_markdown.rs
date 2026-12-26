//! Obsidian Excalidraw Markdown 容器（`.excalidraw.md`）编解码（excalidraw-editor 2.1 / D4）。
//!
//! Obsidian Excalidraw 插件把画布存成 Markdown：YAML frontmatter（`excalidraw-plugin:
//! parsed` / `locked`）+ 正文段落 + `## Drawing` 段内的三反引号围栏块，围栏语言为
//! `json`（明文场景 JSON）或 `compressed-json`（LZString `compressToBase64`，
//! 按 256 字符折行，行间空行分隔）。
//!
//! 读写契约（D4 / spec「`.excalidraw.md` 读写往返」）：
//! - 读：定位 `## Drawing` 段内的围栏块，按语言解码出场景 JSON（明文或 LZString）；
//!   `locked` / 缺块 / 解码失败 → 可读错误（`AppError::Validation`）。
//! - 写：把新场景 JSON 按**原编码**重编码（`compressed-json` 重压缩 + 256 字符折行），
//!   只替换围栏块体，frontmatter / 正文 / 围栏行 / 折行宽逐字节保留。
//!
//! 实现只依赖 `lz-str`（lz-string 的 Rust 移植，API 与 JS `compressToBase64` /
//! `decompressFromBase64` 一一对应；与 JS lz-string 双向往返一致，见交付说明的
//! node 对比脚本输出）。

use std::path::Path;

use serde::Serialize;

use crate::errors::AppError;

/// `compressed-json` 折行宽（与 Obsidian Excalidraw 插件一致：每行 256 字符，
/// 行间空行分隔，末尾不留空行）。
const COMPRESSED_LINE_WIDTH: usize = 256;

/// 围栏语言标记 → 编码。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DrawingEncoding {
    /// ```` ```json ````：明文场景 JSON。
    Json,
    /// ```` ```compressed-json ````：LZString base64，256 字符折行。
    CompressedJson,
}

impl DrawingEncoding {
    fn fence_label(self) -> &'static str {
        match self {
            Self::Json => "json",
            Self::CompressedJson => "compressed-json",
        }
    }
}

/// 从 Markdown 文本解码出的场景 JSON + 原编码（保存时按原编码回写）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawingDecode {
    /// 解码后的场景 JSON 文本（明文，未改写）。
    pub scene_json: String,
    /// 原编码（保存时按它回写）。
    pub encoding: String,
    /// frontmatter 是否声明 `excalidraw-plugin: locked`（锁定只读）。
    pub locked: bool,
}

/// 可读错误辅助。
fn validation(message: impl Into<String>) -> AppError {
    AppError::Validation {
        context: "excalidraw-md".into(),
        message: message.into(),
    }
}

/// 取 YAML frontmatter 的闭合区间（字节偏移，含首尾 `---` 行）。
///
/// 只认文件开头的 `---` 行（允许前面有空行）；找不到闭合 `---` 返回 `None`。
/// 返回 `(start, end)`：`start` 为起始 `---` 行首，`end` 为闭合 `---` 行末（不含换行）。
fn frontmatter_range(text: &str) -> Option<(usize, usize)> {
    let bytes = text.as_bytes();
    let mut pos = 0usize;
    // 跳过开头空行。
    loop {
        let line_end = text[pos..].find('\n').map(|i| pos + i + 1);
        let line = match line_end {
            Some(end) => &text[pos..end],
            None => &text[pos..],
        };
        if line.trim().is_empty() {
            match line_end {
                Some(end) => pos = end,
                None => return None,
            }
        } else {
            break;
        }
    }
    if !text[pos..].starts_with("---") {
        return None;
    }
    // 起始 `---` 行末。
    let start = pos;
    let mut cursor = match text[pos..].find('\n') {
        Some(i) => pos + i + 1,
        None => return None,
    };
    while cursor < bytes.len() {
        let line_end = text[cursor..].find('\n').map(|i| cursor + i);
        let line = match line_end {
            Some(end) => &text[cursor..end],
            None => &text[cursor..],
        };
        if line.trim_end_matches('\r') == "---" {
            let end = line_end.unwrap_or(bytes.len());
            return Some((start, end));
        }
        match line_end {
            Some(end) => cursor = end + 1,
            None => return None,
        }
    }
    None
}

/// frontmatter 是否声明 `excalidraw-plugin: locked`（大小写不敏感，值 trim）。
fn frontmatter_locked(text: &str) -> bool {
    let Some((start, end)) = frontmatter_range(text) else {
        return false;
    };
    text[start..end].lines().any(|line| {
        let Some((key, value)) = line.split_once(':') else {
            return false;
        };
        key.trim().eq_ignore_ascii_case("excalidraw-plugin") && value.trim().eq_ignore_ascii_case("locked")
    })
}

/// `## Drawing` 段内第一个三反引号围栏块的位置与语言。
///
/// 返回 `(fence_open_start, body_start, body_end, fence_close_end, encoding)`：
/// - `fence_open_start`：` ```json ` 行首（含）；
/// - `body_start`：围栏体首字节（` ```json\n ` 之后）；
/// - `body_end`：围栏体末字节（闭合 ` ``` ` 行首，不含）；
/// - `fence_close_end`：闭合 ` ``` ` 行末（含换行，若存在）；
/// - `encoding`：围栏语言标记。
///
/// 只认 `## Drawing` 标题之后的块（到下一个同级 / 更高级标题为止）；围栏语言
/// 仅接受 `json` / `compressed-json`（大小写不敏感，允许尾随空格）。
fn find_drawing_fence(text: &str) -> Option<(usize, usize, usize, usize, DrawingEncoding)> {
    let bytes = text.as_bytes();
    let mut pos = 0usize;
    let mut in_drawing = false;
    while pos < bytes.len() {
        let line_end = text[pos..].find('\n').map(|i| pos + i);
        let line = match line_end {
            Some(end) => &text[pos..end],
            None => &text[pos..],
        };
        let trimmed = line.trim_end_matches('\r');
        let heading = heading_level(trimmed);
        if let Some(level) = heading {
            // `## Drawing` 之外的同级 / 更高级标题结束本段；更深层标题（###）
            // 仍属 Drawing 段，但其中若出现围栏也不应命中（Obsidian 不会这么写，
            // 保守起见只认 Drawing 段直属围栏）。
            if level <= 2 {
                if in_drawing {
                    return None;
                }
                if trimmed[2..].trim().eq_ignore_ascii_case("drawing") {
                    in_drawing = true;
                }
            }
        } else if in_drawing && trimmed.starts_with("```") {
            let lang = trimmed[3..].trim();
            let encoding = if lang.eq_ignore_ascii_case("json") {
                DrawingEncoding::Json
            } else if lang.eq_ignore_ascii_case("compressed-json") {
                DrawingEncoding::CompressedJson
            } else {
                pos = line_end.map(|e| e + 1).unwrap_or(bytes.len());
                continue;
            };
            let fence_open_start = pos;
            let body_start = line_end.map(|e| e + 1).unwrap_or(bytes.len());
            // 找闭合 ``` 行。
            let mut cursor = body_start;
            while cursor < bytes.len() {
                let close_end = text[cursor..].find('\n').map(|i| cursor + i);
                let close_line = match close_end {
                    Some(end) => &text[cursor..end],
                    None => &text[cursor..],
                };
                if close_line.trim_end_matches('\r').trim() == "```" {
                    let body_end = cursor;
                    let fence_close_end = close_end.map(|e| e + 1).unwrap_or(bytes.len());
                    return Some((
                        fence_open_start,
                        body_start,
                        body_end,
                        fence_close_end,
                        encoding,
                    ));
                }
                match close_end {
                    Some(end) => cursor = end + 1,
                    None => return None,
                }
            }
            return None;
        }
        pos = line_end.map(|e| e + 1).unwrap_or(bytes.len());
    }
    None
}

/// Markdown 标题级别（`#` 起，后随空格）；非标题返回 `None`。
fn heading_level(line: &str) -> Option<usize> {
    let hashes = line.bytes().take_while(|b| *b == b'#').count();
    if hashes == 0 || hashes > 6 {
        return None;
    }
    let rest = &line[hashes..];
    if rest.is_empty() || rest.starts_with(' ') {
        Some(hashes)
    } else {
        None
    }
}

/// 从 `.excalidraw.md` 文本解码场景 JSON + 原编码。
///
/// `locked` / 缺 `## Drawing` 段 / 缺围栏 / 解码失败 → 可读错误。
pub fn decode_drawing_markdown(text: &str) -> Result<DrawingDecode, AppError> {
    let locked = frontmatter_locked(text);
    let Some((_open, body_start, body_end, _close, encoding)) = find_drawing_fence(text) else {
        return Err(validation(
            "不是有效的 Obsidian Excalidraw 文档（缺少 ## Drawing 段的 json / compressed-json 块）",
        ));
    };
    let body = &text[body_start..body_end];
    let scene_json = match encoding {
        DrawingEncoding::Json => {
            let trimmed = body.trim();
            if trimmed.is_empty() {
                return Err(validation("Excalidraw Drawing 块为空"));
            }
            trimmed.to_string()
        }
        DrawingEncoding::CompressedJson => {
            // 折行：256 字符一行、行间空行分隔；解码前剥掉所有空白。
            let compact: String = body.chars().filter(|c| !c.is_whitespace()).collect();
            if compact.is_empty() {
                return Err(validation("Excalidraw Drawing 块为空"));
            }
            // lz-str 对非 base64 字符静默丢弃（`!!!` → 空输入 → 空串），JS
            // lz-string 则返回 null；先做字符集与 4 的倍数长度校验，把这类
            // 载荷判为损坏，与 JS 口径一致。
            let alphabet_ok = compact
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'=' | b'/' | b'+'));
            if !alphabet_ok || compact.len() % 4 != 0 {
                return Err(validation(
                    "Excalidraw Drawing 块解码失败（compressed-json 损坏或不是 LZString base64）",
                ));
            }
            let wide = lz_str::decompress_from_base64(&compact).ok_or_else(|| {
                validation("Excalidraw Drawing 块解码失败（compressed-json 损坏或不是 LZString base64）")
            })?;
            if wide.is_empty() {
                return Err(validation(
                    "Excalidraw Drawing 块解码失败（compressed-json 损坏或不是 LZString base64）",
                ));
            }
            String::from_utf16(&wide)
                .map_err(|_| validation("Excalidraw Drawing 块解码失败（非法 UTF-16）"))?
        }
    };
    Ok(DrawingDecode {
        scene_json,
        encoding: encoding.fence_label().to_string(),
        locked,
    })
}

/// LZString base64 压缩，填充到 4 的倍数（与 JS `compressToBase64` 逐字节一致）。
///
/// `lz-str` 0.2.1 的 `compress_to_base64` 填充多一个 `=`（`mod_4` 分支写成
/// `for _ in mod_4..(4 + 1)`），与 JS lz-string 的 `case 1/2/3` 填充不一致；
/// 剥掉重填到标准长度，保证 Obsidian 与 JS 侧读到的字节相同。
pub(crate) fn lz_base64(scene_json: &str) -> String {
    let raw = lz_str::compress_to_base64(scene_json);
    let stripped = raw.trim_end_matches('=');
    let pad = (4 - stripped.len() % 4) % 4;
    format!("{stripped}{}", "=".repeat(pad))
}

/// 把场景 JSON 按 `encoding` 编码成 Obsidian 折行文本（不含围栏行）。
fn encode_drawing_body(scene_json: &str, encoding: DrawingEncoding) -> String {
    match encoding {
        DrawingEncoding::Json => format!("{scene_json}\n"),
        DrawingEncoding::CompressedJson => {
            let compact = lz_base64(scene_json);
            let mut out = String::with_capacity(compact.len() + compact.len() / COMPRESSED_LINE_WIDTH * 2);
            let mut offset = 0usize;
            let bytes = compact.as_bytes();
            while offset < bytes.len() {
                let end = (offset + COMPRESSED_LINE_WIDTH).min(bytes.len());
                out.push_str(&compact[offset..end]);
                out.push('\n');
                if end < bytes.len() {
                    out.push('\n');
                }
                offset = end;
            }
            out
        }
    }
}

/// 把新场景 JSON 原位回写进 `.excalidraw.md`：只替换 `## Drawing` 围栏体，
/// frontmatter / 正文 / 围栏行 / 折行宽逐字节保留。
///
/// 缺块 / 编码无法识别 → 可读错误（与 `decode_drawing_markdown` 同口径）。
pub fn encode_drawing_markdown(text: &str, scene_json: &str) -> Result<String, AppError> {
    // locked 文档只读：拒绝写回（前端无编辑入口，这里是最后一道守卫）。
    if frontmatter_locked(text) {
        return Err(validation(
            "该 Excalidraw 文档已锁定（excalidraw-plugin: locked），不可编辑",
        ));
    }
    let (_, body_start, body_end, _, encoding) = find_drawing_fence(text).ok_or_else(|| {
        validation("不是有效的 Obsidian Excalidraw 文档（缺少 ## Drawing 段的 json / compressed-json 块）")
    })?;
    let mut out = String::with_capacity(text.len() + scene_json.len());
    out.push_str(&text[..body_start]);
    out.push_str(&encode_drawing_body(scene_json, encoding));
    out.push_str(&text[body_end..]);
    Ok(out)
}

/// 内容嗅探：裸 `.md` 的 Obsidian Excalidraw 白板（1.3 / D4）。
///
/// 判据与 `frontmatter_locked` / `find_drawing_fence` 同口径：frontmatter 含
/// `excalidraw-plugin:` 键，且正文存在 `## Drawing` 标题。不要求围栏可解码——
/// 缺块 / 损坏由查看器给可读错误态，不是「不是白板」。
pub fn is_excalidraw_markdown_content(text: &str) -> bool {
    frontmatter_has_plugin(text) && has_drawing_heading(text)
}

/// frontmatter 是否含 `excalidraw-plugin:` 键（大小写不敏感，允许尾随值）。
fn frontmatter_has_plugin(text: &str) -> bool {
    let Some((start, end)) = frontmatter_range(text) else {
        return false;
    };
    text[start..end].lines().any(|line| {
        let Some((key, _)) = line.split_once(':') else {
            return false;
        };
        key.trim().eq_ignore_ascii_case("excalidraw-plugin")
    })
}

/// 正文是否含 `## Drawing` 标题（大小写不敏感，允许尾随空格；整行匹配，
/// 与 TS `hasDrawingSection`、`find_drawing_fence` 的 `heading_level` 同口径——
/// 缩进的 `  ## Drawing` 不算标题）。
fn has_drawing_heading(text: &str) -> bool {
    text.lines()
        .any(|line| line.trim_end().eq_ignore_ascii_case("## drawing"))
}

/// 校验路径为 `.excalidraw.md`（大小写不敏感，复合扩展名整体匹配）。
pub fn ensure_excalidraw_markdown_ext(path: &Path) -> Result<(), AppError> {
    let ok = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.to_ascii_lowercase().ends_with(".excalidraw.md"))
        .unwrap_or(false);
    if !ok {
        return Err(validation(
            "不是有效的 Obsidian Excalidraw 文档（扩展名须为 .excalidraw.md）",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 最小场景 JSON（明文）。
    const SCENE: &str = r#"{"type":"excalidraw","version":2,"source":"obsidian","elements":[{"id":"r1","type":"rectangle","x":1,"y":2,"width":3,"height":4}],"appState":{},"files":{}}"#;

    fn sample_md(compressed: &str) -> String {
        format!(
            "---\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n---\n# Excalidraw Data\n\n## Text Elements\n你好 ^abc\n\n%%\n## Drawing\n```compressed-json\n{compressed}\n```\n%%\n"
        )
    }

    fn compress_256(scene: &str) -> String {
        let compact = lz_str::compress_to_base64(scene);
        let mut out = String::new();
        let mut offset = 0usize;
        while offset < compact.len() {
            let end = (offset + COMPRESSED_LINE_WIDTH).min(compact.len());
            out.push_str(&compact[offset..end]);
            out.push('\n');
            if end < compact.len() {
                out.push('\n');
            }
            offset = end;
        }
        out
    }

    #[test]
    fn decode_plain_json_block() {
        let md = format!(
            "---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n\n## Drawing\n```json\n{SCENE}\n```\n"
        );
        let decoded = decode_drawing_markdown(&md).expect("应解码");
        assert_eq!(decoded.scene_json, SCENE);
        assert_eq!(decoded.encoding, "json");
        assert!(!decoded.locked);
    }

    #[test]
    fn decode_compressed_json_block_with_wrapping() {
        let md = sample_md(&compress_256(SCENE));
        let decoded = decode_drawing_markdown(&md).expect("应解码");
        assert_eq!(decoded.scene_json, SCENE, "折行压缩块应还原同一场景");
        assert_eq!(decoded.encoding, "compressed-json");
    }

    #[test]
    fn decode_reports_locked_from_frontmatter() {
        let md = format!(
            "---\nexcalidraw-plugin: locked\n---\n## Drawing\n```json\n{SCENE}\n```\n"
        );
        let decoded = decode_drawing_markdown(&md).expect("应解码");
        assert!(decoded.locked);
        assert_eq!(decoded.encoding, "json");
    }

    #[test]
    fn decode_missing_drawing_section_is_error() {
        let md = "---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n\n无 Drawing 段\n";
        let err = decode_drawing_markdown(md).expect_err("缺块应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("Drawing"), "got {err}");
    }

    #[test]
    fn decode_corrupt_compressed_block_is_error() {
        let md = sample_md("!!!不是-base64!!!");
        let err = decode_drawing_markdown(&md).expect_err("损坏压缩块应拒");
        assert!(matches!(err, AppError::Validation { .. }), "got {err:?}");
        assert!(err.to_string().contains("解码失败"), "got {err}");
    }

    #[test]
    fn roundtrip_compressed_preserves_other_bytes() {
        let md = sample_md(&compress_256(SCENE));
        let decoded = decode_drawing_markdown(&md).expect("应解码");
        // 改一个元素尺寸后回写。
        let mutated = decoded
            .scene_json
            .replace("\"width\":3", "\"width\":300")
            .replace("\"height\":4", "\"height\":400");
        let next = encode_drawing_markdown(&md, &mutated).expect("应回写");
        // 除 Drawing 块外逐字节不变。
        let (_, body_start, body_end, _, _) = find_drawing_fence(&md).unwrap();
        assert_eq!(&next[..body_start], &md[..body_start], "块前字节不变");
        assert_eq!(&next[body_start + encode_drawing_body(&mutated, DrawingEncoding::CompressedJson).len()..], &md[body_end..], "块后字节不变");
        // 新块仍能被解码回 mutated。
        let again = decode_drawing_markdown(&next).expect("应再解码");
        assert_eq!(again.scene_json, mutated);
        assert_eq!(again.encoding, "compressed-json");
    }

    #[test]
    fn roundtrip_json_preserves_other_bytes() {
        let md = format!(
            "---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n\n## Drawing\n```json\n{SCENE}\n```\n%%\n"
        );
        let decoded = decode_drawing_markdown(&md).expect("应解码");
        let mutated = decoded.scene_json.replace("\"width\":3", "\"width\":9");
        let next = encode_drawing_markdown(&md, &mutated).expect("应回写");
        let (_, body_start, body_end, _, _) = find_drawing_fence(&md).unwrap();
        assert_eq!(&next[..body_start], &md[..body_start]);
        assert_eq!(&next[body_start + encode_drawing_body(&mutated, DrawingEncoding::Json).len()..], &md[body_end..]);
        assert_eq!(decode_drawing_markdown(&next).unwrap().scene_json, mutated);
    }

    #[test]
    fn compressed_rewrite_uses_256_wrapping() {
        let body = encode_drawing_body(SCENE, DrawingEncoding::CompressedJson);
        let lines: Vec<&str> = body.split('\n').collect();
        // 首行 256 字符；行间空行；末行无尾随空行。
        assert!(lines[0].len() <= COMPRESSED_LINE_WIDTH, "首行 {} 字符", lines[0].len());
        assert_eq!(lines[1], "", "行间空行");
        assert!(!body.ends_with("\n\n"), "末尾不留空行");
        // 与 JS lz-string 折行一致：剥空白后等于标准 base64 压缩（4 的倍数填充）。
        let compact: String = body.chars().filter(|c| !c.is_whitespace()).collect();
        assert_eq!(compact, lz_base64(SCENE));
        assert_eq!(compact.len() % 4, 0, "压缩串长度须为 4 的倍数");
    }

    /// 真实 Obsidian 导出样本（2026-12-07，2 元素 + 1 文本元素）：解码后元素数
    /// 与结构稳定，作为格式漂移的回归锚点。
    #[test]
    fn decode_real_obsidian_sample_shape() {
        let md = concat!(
            "---\n\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n\n---\n",
            "==\u{26a0}  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. \u{26a0}==\n\n\n",
            "# Excalidraw Data\n\n## Text Elements\n\u{7d22}\u{62c9}\u{5361}\u{5230}\u{4ed8}\u{4ef6}\u{65af}\u{6d1b}\u{4f10}\u{514b} ^xoh6iBJN\n\n%%\n## Drawing\n```compressed-json\n",
            r##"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="##,
            "\n```\n%%\n",
        );
        let decoded = decode_drawing_markdown(&md).expect("\u{5e94}\u{89e3}\u{7801}");
        assert_eq!(decoded.encoding, "compressed-json");
        assert!(!decoded.locked);
        let value: serde_json::Value = serde_json::from_str(&decoded.scene_json).expect("\u{5408}\u{6cd5} JSON");
        assert_eq!(value["type"], "excalidraw");
        assert_eq!(value["elements"].as_array().map(|a| a.len()), Some(2));
    }

    #[test]
    fn fence_requires_drawing_section() {
        // 围栏在 Drawing 段外（如 ## Text Elements 下）不应命中。
        let md = format!("---\n---\n## Text Elements\n```json\n{SCENE}\n```\n");
        let err = decode_drawing_markdown(&md).expect_err("段外围栏不应命中");
        assert!(err.to_string().contains("Drawing"), "got {err}");
    }

    /// 真实 Obsidian 样本的压缩体（JS lz-string `compressToBase64` 输出，
    /// 256 字符折行）：Rust `lz_base64` 重压缩须与 JS 逐字节一致，且能解回
    /// 同一场景（双向往返证据）。
    #[test]
    fn rust_compress_matches_js_lz_string_on_real_sample() {
        let scene = include_str!("../tests/fixtures/excalidraw_real_scene.json");
        let js_compact = include_str!("../tests/fixtures/excalidraw_real_compact.txt");
        let js_compact = js_compact.trim_end();
        assert_eq!(
            lz_base64(scene.trim_end()),
            js_compact,
            "Rust 压缩输出须与 JS lz-string 逐字节一致"
        );
        let wide = lz_str::decompress_from_base64(js_compact).expect("应解码");
        assert_eq!(String::from_utf16(&wide).unwrap(), scene.trim_end());
    }

    #[test]
    fn extension_guard_accepts_compound_name() {
        assert!(ensure_excalidraw_markdown_ext(Path::new("a.excalidraw.md")).is_ok());
        assert!(ensure_excalidraw_markdown_ext(Path::new("A.EXCALIDRAW.MD")).is_ok());
        assert!(ensure_excalidraw_markdown_ext(Path::new("a.excalidraw")).is_err());
        assert!(ensure_excalidraw_markdown_ext(Path::new("a.md")).is_err());
    }

    #[test]
    fn decode_handles_crlf_and_no_final_newline() {
        let md = format!(
            "---\r\nexcalidraw-plugin: parsed\r\n---\r\n# Excalidraw Data\r\n\r\n## Drawing\r\n```json\r\n{SCENE}\r\n```\r\n"
        );
        let decoded = decode_drawing_markdown(&md).expect("CRLF 应解码");
        assert_eq!(decoded.scene_json, SCENE);
    }
}
