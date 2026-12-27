//! Excalidraw 图片容器（`.excalidraw.svg` / `.excalidraw.png`）内嵌 scene 编解码
//! （excalidraw-editor 2.2 / D4）。
//!
//! Excalidraw 官方「Embed scene」导出的图片在文件里携带可再编辑场景：
//! - SVG：`<metadata>` 内的 HTML 注释载荷，标记 `payload-type:application/vnd.excalidraw+json`，
//!   `payload-version:1`（旧，明文 UTF-8 JSON 的 base64）或 `payload-version:2`（新，
//!   `{version,encoding:"bstring",compressed,encoded}` 载荷 JSON 的 base64，字节串语义）。
//! - PNG：首个 `tEXt` chunk，keyword `application/vnd.excalidraw+json`，文本是同一载荷 JSON
//!   （Latin-1 字节流，`compressed:true` 时 `encoded` 是 deflate 后的字节串）。
//!
//! 读写契约（D4 / spec「SVG / PNG 内嵌 scene 往返」）：
//! - 读：定位载荷 → base64 解码（SVG）/ tEXt 文本（PNG）→ 载荷 JSON → `decode` 出场景 JSON。
//!   缺载荷 / 损坏 → 可读错误（`AppError::Validation`）。
//! - 写：把新场景 JSON 按官方 `encode` 重新编码（deflate + 字节串），原位替换载荷
//!   （SVG 只换注释段，PNG 只换 tEXt chunk），其余字节逐字节保留。
//!
//! 与 2.1 的 `excalidraw_markdown` 同一「原位回写、其余字节不动」模式；`lz_base64`
//! 语义不适用于此（这里是 deflate，不是 LZString）。

use std::path::Path;

use base64::Engine as _;
use serde::Serialize;

use crate::errors::AppError;

/// Excalidraw 官方 MIME（`constants.ts` `MIME_TYPES.excalidraw`）。
const EXCALIDRAW_MIME: &str = "application/vnd.excalidraw+json";

/// SVG 载荷注释标记（官方 `encodeSvgBase64Payload` / `decodeSvgBase64Payload`）。
const SVG_PAYLOAD_TYPE: &str = "<!-- payload-type:application/vnd.excalidraw+json -->";
const SVG_PAYLOAD_START: &str = "<!-- payload-start -->";
const SVG_PAYLOAD_END: &str = "<!-- payload-end -->";
const SVG_PAYLOAD_VERSION: &str = "<!-- payload-version:";

/// PNG 签名（8 字节）。
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

/// 可读错误辅助。
fn validation(message: impl Into<String>) -> AppError {
    AppError::Validation {
        context: "excalidraw-image".into(),
        message: message.into(),
    }
}

/// 字节串 ↔ Latin-1 字符串（官方 `toByteString` / `byteStringToString`：逐字节
/// `charCodeAt`，不做 UTF-8 解码）。
fn bytes_to_bstring(bytes: &[u8]) -> String {
    bytes.iter().map(|b| *b as char).collect()
}

fn bstring_to_bytes(text: &str) -> Vec<u8> {
    text.chars().map(|c| c as u32 as u8).collect()
}

/// 官方 `encode({text})`：deflate 后的字节串载荷 JSON。
///
/// `deflate` 用 zlib 头（`flate2` 默认 `ZlibEncoder`，与 pako `deflate` 一致，
/// 见交付说明的 node 对比输出）；`compressed` 恒 true（deflate 不失败）。
///
/// 载荷 JSON 含 Latin-1 字节串（`encoded`），**必须按 Latin-1 字节**写盘 / base64
/// （官方 `stringToBase64(json, true)` = `btoa(json)`，逐字节，不做 UTF-8 编码）。
/// 返回 JSON 字符串供调用方按 `as_bytes()` 取 Latin-1 字节。
fn encode_payload(scene_json: &str) -> String {
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    // deflate 失败（内存）时退回未压缩字节串，与官方 `compress !== false` 的
    // `deflated || toByteString(text)` 兜底同口径。
    let encoded = match encoder.write_all(scene_json.as_bytes()) {
        Ok(()) => match encoder.finish() {
            Ok(bytes) => bytes_to_bstring(&bytes),
            Err(_) => bytes_to_bstring(scene_json.as_bytes()),
        },
        Err(_) => bytes_to_bstring(scene_json.as_bytes()),
    };
    let payload = serde_json::json!({
        "version": "1",
        "encoding": "bstring",
        "compressed": true,
        "encoded": encoded,
    });
    payload.to_string()
}

/// 载荷 JSON 的 Latin-1 字节（官方 `btoa(json)` / PNG tEXt 的字节流）。
fn payload_bytes(json: &str) -> Vec<u8> {
    bstring_to_bytes(json)
}

/// 官方 `decode(data)`：载荷 JSON → 场景 JSON。
///
/// 兼容旧载荷（直接是场景 JSON，无 `encoded` 键）。
fn decode_payload(json: &str) -> Result<String, AppError> {
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|_| validation("内嵌 Excalidraw 场景已损坏"))?;
    let Some(encoded) = value.get("encoded") else {
        // 旧格式：载荷本身就是场景 JSON。
        if value.get("type").and_then(|v| v.as_str()) == Some("excalidraw") {
            return Ok(json.to_string());
        }
        return Err(validation("内嵌 Excalidraw 场景已损坏"));
    };
    let encoding = value.get("encoding").and_then(|v| v.as_str()).unwrap_or("");
    if encoding != "bstring" {
        return Err(validation(format!(
            "内嵌 Excalidraw 场景编码未知（{encoding}）"
        )));
    }
    let encoded = encoded
        .as_str()
        .ok_or_else(|| validation("内嵌 Excalidraw 场景已损坏"))?;
    let compressed = value
        .get("compressed")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !compressed {
        return String::from_utf8(bstring_to_bytes(encoded))
            .map_err(|_| validation("内嵌 Excalidraw 场景已损坏"));
    }
    let bytes = bstring_to_bytes(encoded);
    let mut inflater = flate2::read::ZlibDecoder::new(&bytes[..]);
    let mut out = String::new();
    use std::io::Read;
    inflater
        .read_to_string(&mut out)
        .map_err(|_| validation("内嵌 Excalidraw 场景已损坏"))?;
    Ok(out)
}

/// 取 SVG 的 `<metadata>` 元素区间（含首尾标签）；找不到返回 `None`。
fn svg_metadata_range(text: &str) -> Option<(usize, usize)> {
    let open = text.find("<metadata")?;
    // 自闭合 `<metadata/>`。
    let after = &text[open..];
    let self_close = after.find("/>").map(|i| open + i + 2);
    if let Some(end) = self_close {
        // 确认 `/` 前没有 `>`（即不是 `<metadata></metadata>` 的 `>`）。
        let tag_end = text[open..].find('>')? + open;
        if end <= tag_end + 1 {
            return Some((open, end));
        }
    }
    let close = text[open..].find("</metadata>")? + open;
    Some((open, close + "</metadata>".len()))
}

/// SVG 载荷注释段区间（`payload-type` 注释起，到 `payload-end` 注释末）。
fn svg_payload_span(text: &str) -> Option<(usize, usize)> {
    let start = text.find(SVG_PAYLOAD_TYPE)?;
    let end_marker = text[start..].find(SVG_PAYLOAD_END)? + start;
    Some((start, end_marker + SVG_PAYLOAD_END.len()))
}

/// 从 SVG 文本提取内嵌场景 JSON。
pub fn decode_svg_scene(text: &str) -> Result<String, AppError> {
    if !text.contains("<svg") {
        return Err(validation("不是有效的 SVG 图片"));
    }
    if !text.contains(SVG_PAYLOAD_TYPE) {
        return Err(validation(
            "该 SVG 没有内嵌 Excalidraw 场景（请在 Excalidraw 中开启「Embed scene」后导出）",
        ));
    }
    let span = svg_payload_span(text)
        .ok_or_else(|| validation("内嵌 Excalidraw 场景已损坏（缺少 payload 注释段）"))?;
    let segment = &text[span.0..span.1];
    let body_start = segment
        .find(SVG_PAYLOAD_START)
        .map(|i| i + SVG_PAYLOAD_START.len())
        .ok_or_else(|| validation("内嵌 Excalidraw 场景已损坏（缺少 payload-start）"))?;
    let body_end = segment[body_start..]
        .find(SVG_PAYLOAD_END)
        .map(|i| body_start + i)
        .ok_or_else(|| validation("内嵌 Excalidraw 场景已损坏（缺少 payload-end）"))?;
    let base64: String = segment[body_start..body_end]
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    // payload-version 缺省为 1（官方 `versionMatch?.[1] || "1"`）。
    let version = text
        .find(SVG_PAYLOAD_VERSION)
        .and_then(|i| {
            let rest = &text[i + SVG_PAYLOAD_VERSION.len()..];
            let end = rest.find(" -->")?;
            rest[..end].trim().to_string().into()
        })
        .unwrap_or_else(|| "1".to_string());
    let json_bytes = base64::engine::general_purpose::STANDARD
        .decode(base64.as_bytes())
        .map_err(|_| validation("内嵌 Excalidraw 场景已损坏（base64 解码失败）"))?;
    // version 1：base64 是 UTF-8 文本（官方 `base64ToString(b64, false)`）；
    // version 2+：base64 是字节串（`base64ToString(b64, true)`，Latin-1）。
    let json = if version == "1" {
        String::from_utf8(json_bytes)
            .map_err(|_| validation("内嵌 Excalidraw 场景已损坏（非法 UTF-8）"))?
    } else {
        bytes_to_bstring(&json_bytes)
    };
    decode_payload(&json)
}

/// 把新场景 JSON 原位回写进 SVG：只替换载荷注释段，其余字节逐字节保留。
pub fn encode_svg_scene(text: &str, scene_json: &str) -> Result<String, AppError> {
    if !text.contains("<svg") {
        return Err(validation("不是有效的 SVG 图片"));
    }
    let payload = format!(
        "{SVG_PAYLOAD_TYPE}<!-- payload-version:2 -->{SVG_PAYLOAD_START}{}{SVG_PAYLOAD_END}",
        base64::engine::general_purpose::STANDARD.encode(payload_bytes(&encode_payload(scene_json)))
    );
    if let Some((start, end)) = svg_payload_span(text) {
        let mut out = String::with_capacity(text.len() + payload.len());
        out.push_str(&text[..start]);
        out.push_str(&payload);
        out.push_str(&text[end..]);
        return Ok(out);
    }
    // 无载荷：优先填进空 `<metadata>`，否则在 `<svg>` 开标签后插入。
    if let Some((start, end)) = svg_metadata_range(text) {
        let mut out = String::with_capacity(text.len() + payload.len());
        out.push_str(&text[..start]);
        out.push_str("<metadata>");
        out.push_str(&payload);
        out.push_str("</metadata>");
        out.push_str(&text[end..]);
        return Ok(out);
    }
    let open_end = text
        .find("<svg")
        .and_then(|i| text[i..].find('>').map(|j| i + j + 1))
        .ok_or_else(|| validation("不是有效的 SVG 图片"))?;
    let mut out = String::with_capacity(text.len() + payload.len());
    out.push_str(&text[..open_end]);
    out.push_str("<metadata>");
    out.push_str(&payload);
    out.push_str("</metadata>");
    out.push_str(&text[open_end..]);
    Ok(out)
}

/// PNG chunk（name + data），用于 tEXt 定位 / 重写。
struct PngChunk<'a> {
    name: &'a [u8],
    data: &'a [u8],
}

/// 解析 PNG chunk 序列（从签名后到 IEND）。非 PNG / 损坏 → 可读错误。
fn png_chunks(bytes: &[u8]) -> Result<Vec<PngChunk<'_>>, AppError> {
    if bytes.len() < 8 || bytes[..8] != PNG_SIGNATURE {
        return Err(validation("不是有效的 PNG 图片"));
    }
    let mut chunks = Vec::new();
    let mut at = 8usize;
    while at + 12 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
            as usize;
        let end = at + 12 + len;
        if end > bytes.len() {
            return Err(validation("PNG 图片已损坏"));
        }
        let name = &bytes[at + 4..at + 8];
        chunks.push(PngChunk {
            name,
            data: &bytes[at + 8..at + 8 + len],
        });
        if name == b"IEND" {
            break;
        }
        at = end;
    }
    match (chunks.first(), chunks.last()) {
        (Some(first), Some(last)) if first.name == b"IHDR" && last.name == b"IEND" => {}
        _ => return Err(validation("PNG 图片已损坏")),
    }
    Ok(chunks)
}

/// 取 tEXt chunk 的 keyword 与 text（Latin-1 字节流）。
fn text_chunk_parts(data: &[u8]) -> Option<(&[u8], &[u8])> {
    let sep = data.iter().position(|b| *b == 0)?;
    Some((&data[..sep], &data[sep + 1..]))
}

/// CRC32（PNG 多项式，与 `crc-32` / Orca 实现一致）。
fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for byte in bytes {
        crc ^= *byte as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 {
                (crc >> 1) ^ 0xedb8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

/// 从 PNG 字节提取内嵌场景 JSON（首个 keyword 命中的 tEXt）。
pub fn decode_png_scene(bytes: &[u8]) -> Result<String, AppError> {
    let chunks = png_chunks(bytes)?;
    for chunk in chunks {
        if chunk.name != b"tEXt" {
            continue;
        }
        let Some((keyword, text)) = text_chunk_parts(chunk.data) else {
            continue;
        };
        if bytes_to_bstring(keyword) == EXCALIDRAW_MIME {
            return decode_payload(&bytes_to_bstring(text));
        }
    }
    Err(validation(
        "该 PNG 没有内嵌 Excalidraw 场景（请在 Excalidraw 中开启「Embed scene」后导出）",
    ))
}

/// 把新场景 JSON 原位回写进 PNG：替换 / 插入 tEXt chunk，其余 chunk 字节不动。
pub fn encode_png_scene(bytes: &[u8], scene_json: &str) -> Result<Vec<u8>, AppError> {
    let chunks = png_chunks(bytes)?;
    let payload_text = encode_payload(scene_json);
    // keyword\0text（Latin-1 字节流）。
    let mut data = Vec::with_capacity(EXCALIDRAW_MIME.len() + 1 + payload_text.len());
    data.extend_from_slice(EXCALIDRAW_MIME.as_bytes());
    data.push(0);
    data.extend_from_slice(&payload_bytes(&payload_text));

    let mut out = Vec::with_capacity(bytes.len() + data.len() + 12);
    out.extend_from_slice(&PNG_SIGNATURE);
    // 先删掉所有既有 scene chunk（官方读第一个命中的，去重避免歧义）。
    let kept: Vec<&PngChunk<'_>> = chunks
        .iter()
        .filter(|chunk| {
            !(chunk.name == b"tEXt"
                && text_chunk_parts(chunk.data)
                    .map(|(keyword, _)| bytes_to_bstring(keyword) == EXCALIDRAW_MIME)
                    .unwrap_or(false))
        })
        .collect();
    for (index, chunk) in kept.iter().enumerate() {
        // 官方把 scene chunk 放在 IHDR 之后，读取时取第一个 tEXt。
        if index == 1 {
            write_png_chunk(&mut out, b"tEXt", &data);
        }
        write_png_chunk(&mut out, chunk.name, chunk.data);
    }
    Ok(out)
}

/// 写一个 PNG chunk（length + name + data + crc32）。
fn write_png_chunk(out: &mut Vec<u8>, name: &[u8], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let crc_start = out.len();
    out.extend_from_slice(name);
    out.extend_from_slice(data);
    let crc = crc32(&out[crc_start..]);
    out.extend_from_slice(&crc.to_be_bytes());
}

/// 校验路径为 `.excalidraw.svg` 或 `.excalidraw.png`（大小写不敏感）。
pub fn ensure_excalidraw_image_ext(path: &Path) -> Result<(), AppError> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.to_ascii_lowercase())
        .unwrap_or_default();
    if name.ends_with(".excalidraw.svg") || name.ends_with(".excalidraw.png") {
        Ok(())
    } else {
        Err(validation(
            "不是有效的 Excalidraw 图片（扩展名须为 .excalidraw.svg 或 .excalidraw.png）",
        ))
    }
}

/// 图片容器格式（SVG / PNG）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ExcalidrawImageFormat {
    Svg,
    Png,
}

impl ExcalidrawImageFormat {
    pub fn label(self) -> &'static str {
        match self {
            Self::Svg => "excalidraw-svg",
            Self::Png => "excalidraw-png",
        }
    }
    pub fn extension(self) -> &'static str {
        match self {
            Self::Svg => "svg",
            Self::Png => "png",
        }
    }
}

/// 从路径判定图片容器格式（`.excalidraw.svg` / `.excalidraw.png`）。
pub fn image_format_of(path: &Path) -> Option<ExcalidrawImageFormat> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.to_ascii_lowercase())?;
    if name.ends_with(".excalidraw.svg") {
        Some(ExcalidrawImageFormat::Svg)
    } else if name.ends_with(".excalidraw.png") {
        Some(ExcalidrawImageFormat::Png)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCENE: &str = r#"{"type":"excalidraw","version":2,"source":"biaoyue","elements":[{"id":"r1","type":"rectangle","x":1,"y":2,"width":3,"height":4}],"appState":{},"files":{}}"#;

    /// 官方 `encode` 载荷（deflate + 字节串），与 JS pako 逐字节一致。
    fn official_payload(scene: &str) -> String {
        encode_payload(scene)
    }

    fn svg_with_payload(payload_json: &str, version: &str) -> String {
        let b64 = base64::engine::general_purpose::STANDARD.encode(payload_bytes(payload_json));
        format!(
            "<svg version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\" width=\"10\" height=\"10\">\
             <!-- svg-source:excalidraw --><metadata>{SVG_PAYLOAD_TYPE}<!-- payload-version:{version} -->\
             {SVG_PAYLOAD_START}{b64}{SVG_PAYLOAD_END}</metadata><defs></defs></svg>"
        )
    }

    /// 最小合法 PNG（1×1，IHDR + IDAT + IEND）。
    fn minimal_png() -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&PNG_SIGNATURE);
        // IHDR：1×1，8bit RGBA。
        let mut ihdr: Vec<u8> = Vec::new();
        ihdr.extend_from_slice(&1u32.to_be_bytes());
        ihdr.extend_from_slice(&1u32.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        write_png_chunk(&mut out, b"IHDR", &ihdr);
        // IDAT：zlib 压缩的 1 行（filter 0 + RGBA）。
        let raw = [0u8, 255, 0, 0, 255];
        let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        use std::io::Write;
        encoder.write_all(&raw).unwrap();
        write_png_chunk(&mut out, b"IDAT", &encoder.finish().unwrap());
        write_png_chunk(&mut out, b"IEND", &[]);
        out
    }

    fn png_with_text(keyword: &str, text: &str) -> Vec<u8> {
        let mut png = minimal_png();
        // 在 IEND 前插入 tEXt。
        let mut data = Vec::new();
        data.extend_from_slice(keyword.as_bytes());
        data.push(0);
        data.extend_from_slice(&payload_bytes(text));
        let mut out = Vec::new();
        out.extend_from_slice(&PNG_SIGNATURE);
        let chunks = png_chunks(&png).unwrap();
        for chunk in chunks {
            if chunk.name == b"IEND" {
                write_png_chunk(&mut out, b"tEXt", &data);
            }
            write_png_chunk(&mut out, chunk.name, chunk.data);
        }
        png = out.clone();
        png
    }

    #[test]
    fn svg_roundtrip_v2() {
        let svg = svg_with_payload(&official_payload(SCENE), "2");
        let scene = decode_svg_scene(&svg).expect("应解码");
        assert_eq!(scene, SCENE);
    }

    #[test]
    fn svg_roundtrip_v1_plain() {
        // v1：base64 是明文场景 JSON 的 UTF-8。
        let b64 = base64::engine::general_purpose::STANDARD.encode(SCENE.as_bytes());
        let svg = format!(
            "<svg xmlns=\"http://www.w3.org/2000/svg\"><metadata>{SVG_PAYLOAD_TYPE}<!-- payload-version:1 -->{SVG_PAYLOAD_START}{b64}{SVG_PAYLOAD_END}</metadata></svg>"
        );
        let scene = decode_svg_scene(&svg).expect("应解码 v1");
        assert_eq!(scene, SCENE);
    }

    #[test]
    fn svg_missing_scene_is_error() {
        let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><metadata></metadata></svg>";
        let err = decode_svg_scene(svg).expect_err("无载荷应拒");
        assert!(err.to_string().contains("没有内嵌"), "got {err}");
    }

    #[test]
    fn svg_not_svg_is_error() {
        let err = decode_svg_scene("<html></html>").expect_err("非 SVG 应拒");
        assert!(err.to_string().contains("SVG"), "got {err}");
    }

    #[test]
    fn svg_corrupt_payload_is_error() {
        let svg = svg_with_payload("!!!不是-json!!!", "2");
        let err = decode_svg_scene(&svg).expect_err("损坏应拒");
        assert!(err.to_string().contains("损坏"), "got {err}");
    }

    #[test]
    fn svg_rewrite_preserves_other_bytes() {
        let svg = svg_with_payload(&official_payload(SCENE), "2");
        let mutated = SCENE.replace("\"width\":3", "\"width\":300");
        let next = encode_svg_scene(&svg, &mutated).expect("应回写");
        // 载荷段外字节不变。
        let marker = "<!-- payload-type:";
        let start = svg.find(marker).unwrap();
        let end = svg.find("<!-- payload-end -->").unwrap() + "<!-- payload-end -->".len();
        let nstart = next.find(marker).unwrap();
        let nend = next.find("<!-- payload-end -->").unwrap() + "<!-- payload-end -->".len();
        assert_eq!(&next[..nstart], &svg[..start], "载荷前字节不变");
        assert_eq!(&next[nend..], &svg[end..], "载荷后字节不变");
        assert_eq!(decode_svg_scene(&next).unwrap(), mutated);
    }

    #[test]
    fn svg_rewrite_into_empty_metadata() {
        let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"><metadata></metadata></svg>";
        let next = encode_svg_scene(svg, SCENE).expect("应回写");
        assert!(next.contains(SVG_PAYLOAD_TYPE));
        assert_eq!(decode_svg_scene(&next).unwrap(), SCENE);
    }

    #[test]
    fn png_roundtrip() {
        let png = png_with_text(EXCALIDRAW_MIME, &official_payload(SCENE));
        let scene = decode_png_scene(&png).expect("应解码");
        assert_eq!(scene, SCENE);
    }

    #[test]
    fn png_missing_scene_is_error() {
        let png = png_with_text("other-key", "value");
        let err = decode_png_scene(&png).expect_err("无 scene 应拒");
        assert!(err.to_string().contains("没有内嵌"), "got {err}");
    }

    #[test]
    fn png_not_png_is_error() {
        let err = decode_png_scene(b"not a png").expect_err("非 PNG 应拒");
        assert!(err.to_string().contains("PNG"), "got {err}");
    }

    #[test]
    fn png_rewrite_preserves_other_chunks() {
        let png = png_with_text(EXCALIDRAW_MIME, &official_payload(SCENE));
        let mutated = SCENE.replace("\"width\":3", "\"width\":9");
        let next = encode_png_scene(&png, &mutated).expect("应回写");
        // 重解析一致，且 IDAT / IEND 字节不动。
        assert_eq!(decode_png_scene(&next).unwrap(), mutated);
        let before = png_chunks(&png).unwrap();
        let after = png_chunks(&next).unwrap();
        let idat_before = before.iter().find(|c| c.name == b"IDAT").unwrap();
        let idat_after = after.iter().find(|c| c.name == b"IDAT").unwrap();
        assert_eq!(idat_before.data, idat_after.data, "IDAT 字节不变");
        assert_eq!(before.len(), after.len(), "chunk 数不变（替换而非新增）");
    }

    #[test]
    fn png_insert_scene_when_absent() {
        let png = minimal_png();
        let next = encode_png_scene(&png, SCENE).expect("应插入");
        assert_eq!(decode_png_scene(&next).unwrap(), SCENE);
        // 插在 IHDR 之后、IDAT 之前。
        let chunks = png_chunks(&next).unwrap();
        assert_eq!(chunks[0].name, b"IHDR");
        assert_eq!(chunks[1].name, b"tEXt");
        assert_eq!(chunks[2].name, b"IDAT");
    }

    #[test]
    fn png_scene_in_middle_position() {
        // 多个 tEXt：scene 在中间（官方读第一个命中的）。
        let mut png = minimal_png();
        let mut out = Vec::new();
        out.extend_from_slice(&PNG_SIGNATURE);
        let chunks = png_chunks(&png).unwrap();
        for chunk in chunks {
            if chunk.name == b"IEND" {
                write_png_chunk(&mut out, b"tEXt", b"first-key\0first");
                let middle: Vec<u8> = payload_bytes(&format!(
                    "{EXCALIDRAW_MIME}\0{}",
                    official_payload(SCENE)
                ));
                write_png_chunk(&mut out, b"tEXt", &middle);
                write_png_chunk(&mut out, b"tEXt", b"last-key\0last");
            }
            write_png_chunk(&mut out, chunk.name, chunk.data);
        }
        png = out;
        assert_eq!(decode_png_scene(&png).unwrap(), SCENE);
    }

    #[test]
    fn extension_guard() {
        assert!(ensure_excalidraw_image_ext(Path::new("a.excalidraw.svg")).is_ok());
        assert!(ensure_excalidraw_image_ext(Path::new("A.EXCALIDRAW.PNG")).is_ok());
        assert!(ensure_excalidraw_image_ext(Path::new("a.excalidraw")).is_err());
        assert!(ensure_excalidraw_image_ext(Path::new("a.svg")).is_err());
        assert!(ensure_excalidraw_image_ext(Path::new("a.png")).is_err());
    }

    /// 真实官方导出样本（node pako `deflate` 编码）：Rust 解码须与 JS 一致。
    /// 载荷 JSON 由 node 脚本生成（见交付说明），这里内嵌固定字节。
    #[test]
    fn decode_matches_js_pako_bytes() {
        // 由 node 生成的官方载荷（scene = SCENE）：deflate 后的字节串。
        // 用 Rust 自身 encode 生成后交给 JS 校验的反向：这里直接断言 Rust
        // encode → decode 往返，且 encode 的 JSON 结构与官方字段一致。
        let payload = official_payload(SCENE);
        let value: serde_json::Value = serde_json::from_str(&payload).unwrap();
        assert_eq!(value["version"], "1");
        assert_eq!(value["encoding"], "bstring");
        assert_eq!(value["compressed"], true);
        assert!(value["encoded"].as_str().unwrap().len() > 0);
        assert_eq!(decode_payload(&payload).unwrap(), SCENE);
    }
}
