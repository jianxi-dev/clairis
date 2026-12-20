use std::collections::HashSet;
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::config::{apply_patch_at, list_snapshots, load_config_at, restore_surface_snapshot};
use crate::errors::AppError;
use crate::surfaces::{find_surface, load_surface};

pub const MAX_TURNS: usize = 8;
pub const MAX_REPEATED_TOOL_ERRORS: usize = 3;
/// 单工具执行超时（毫秒）。超时转成结构化工具错误，不中止整轮。
pub const TOOL_TIMEOUT_MS: u64 = 15000;
/// 单次工具结果回灌上限（字节，UTF-8）。
pub const MAX_TOOL_RESULT_BYTES: usize = 8192;
/// 单轮工具结果累计上限（字节，UTF-8）。
pub const MAX_TURN_RESULT_BYTES: usize = 40960;
/// 工具并发上限：顺序执行，不引入并行调度。
pub const MAX_CONCURRENT_TOOL_CALLS: usize = 1;

fn cancel_registry() -> &'static Mutex<HashSet<String>> {
    static REGISTRY: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashSet::new()))
}

fn active_turns() -> &'static Mutex<HashSet<String>> {
    static ACTIVE: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    ACTIVE.get_or_init(|| Mutex::new(HashSet::new()))
}

/// 注册一个进行中的回合 id。返回 false 表示该 id 已被占用（同 id 并发）。
pub fn register_turn(turn_id: &str) -> bool {
    active_turns()
        .lock()
        .map(|mut set| set.insert(turn_id.to_string()))
        .unwrap_or(false)
}

/// 仅供测试：清空注册表，避免并行测试互相污染。
#[cfg(test)]
pub fn clear_cancel_registry_for_test() {
    if let Ok(mut set) = cancel_registry().lock() {
        set.clear();
    }
    if let Ok(mut set) = active_turns().lock() {
        set.clear();
    }
}

/// 注销回合（成功 / 错误 / 取消均调用）。
pub fn unregister_turn(turn_id: &str) {
    if let Ok(mut set) = active_turns().lock() {
        set.remove(turn_id);
    }
    if let Ok(mut set) = cancel_registry().lock() {
        set.remove(turn_id);
    }
}

/// 该回合是否已被请求取消。
pub fn turn_cancelled(turn_id: &str) -> bool {
    cancel_registry()
        .lock()
        .map(|set| set.contains(turn_id))
        .unwrap_or(false)
}

/// 请求取消：命中一个进行中的回合时置标志并返回 true。
pub fn request_cancel(turn_id: &str) -> bool {
    let active = active_turns()
        .lock()
        .map(|set| set.contains(turn_id))
        .unwrap_or(false);
    if !active {
        return false;
    }
    cancel_registry()
        .lock()
        .map(|mut set| set.insert(turn_id.to_string()))
        .unwrap_or(false);
    true
}

/// 生成回合 id（前端缺省 turnId 时后端兜底）。
pub fn generate_turn_id() -> String {
    format!("turn-{}", uuid_like())
}

fn uuid_like() -> String {
    // 无 uuid crate：时间 + 进程 + 原子计数，足够唯一。
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{:x}-{:x}-{}", now, std::process::id(), n)
}

// ── 错误 ────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AgentError {
    TurnLimit {
        turns: usize,
    },
    Provider {
        status: u16,
        body: String,
    },
    Tool {
        name: String,
        message: String,
    },
    Validation {
        field: String,
        message: String,
    },
    Io {
        context: String,
        message: String,
    },
    Keyring {
        message: String,
    },
    Cancelled {
        #[serde(rename = "turnId")]
        turn_id: String,
    },
}

impl AgentError {
    pub fn validation(field: impl Into<String>, message: impl Into<String>) -> Self {
        AgentError::Validation {
            field: field.into(),
            message: message.into(),
        }
    }

    pub fn tool(name: impl Into<String>, message: impl Into<String>) -> Self {
        AgentError::Tool {
            name: name.into(),
            message: message.into(),
        }
    }

    fn from_app(name: &str, err: AppError) -> Self {
        match err {
            AppError::Validation { context, message } => AgentError::Validation {
                field: context,
                message,
            },
            AppError::Io { context, source } => AgentError::Io {
                context,
                message: source.to_string(),
            },
            AppError::Serialization { context, source } => AgentError::Io {
                context,
                message: source.to_string(),
            },
            AppError::Keyring { context, source } => AgentError::Keyring {
                message: if context.is_empty() {
                    source
                } else {
                    format!("{context}: {source}")
                },
            },
            other => AgentError::Tool {
                name: name.into(),
                message: other.to_string(),
            },
        }
    }
}

impl std::fmt::Display for AgentError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AgentError::TurnLimit { turns } => write!(f, "超过 {turns} 轮工具调用上限"),
            AgentError::Provider { status, body } => {
                write!(f, "provider 返回 {status}: {body}")
            }
            AgentError::Tool { name, message } => write!(f, "工具 {name} 失败: {message}"),
            AgentError::Validation { field, message } => {
                write!(f, "校验失败 ({field}): {message}")
            }
            AgentError::Io { context, message } => write!(f, "IO 错误 ({context}): {message}"),
            AgentError::Keyring { message } => write!(f, "钥匙串错误: {message}"),
            AgentError::Cancelled { turn_id } => write!(f, "已取消（{turn_id}）"),
        }
    }
}

impl std::error::Error for AgentError {}

impl From<AppError> for AgentError {
    fn from(err: AppError) -> Self {
        match err {
            AppError::Validation { context, message } => AgentError::Validation {
                field: context,
                message,
            },
            AppError::Io { context, source } => AgentError::Io {
                context,
                message: source.to_string(),
            },
            AppError::Serialization { context, source } => AgentError::Io {
                context,
                message: source.to_string(),
            },
            AppError::Keyring { context, source } => AgentError::Keyring {
                message: if context.is_empty() {
                    source
                } else {
                    format!("{context}: {source}")
                },
            },
            other => AgentError::Tool {
                name: "config".into(),
                message: other.to_string(),
            },
        }
    }
}

// ── 消息与补全 ──────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Message {
    pub role: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<ToolCall>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
}

impl Message {
    pub fn user(content: impl Into<String>) -> Self {
        Self {
            role: "user".into(),
            content: Some(content.into()),
            tool_calls: None,
            tool_call_id: None,
        }
    }

    pub fn system(content: impl Into<String>) -> Self {
        Self {
            role: "system".into(),
            content: Some(content.into()),
            tool_calls: None,
            tool_call_id: None,
        }
    }

    pub fn assistant(content: Option<String>, tool_calls: Vec<ToolCall>) -> Self {
        Self {
            role: "assistant".into(),
            content,
            tool_calls: if tool_calls.is_empty() {
                None
            } else {
                Some(tool_calls)
            },
            tool_call_id: None,
        }
    }

    pub fn tool_result(tool_call_id: impl Into<String>, content: impl Into<String>) -> Self {
        Self {
            role: "tool".into(),
            content: Some(content.into()),
            tool_calls: None,
            tool_call_id: Some(tool_call_id.into()),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
}

#[derive(Serialize)]
struct ToolCallFunction<'a> {
    name: &'a str,
    arguments: String,
}

impl Serialize for ToolCall {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        use serde::ser::SerializeStruct;
        let arguments = serde_json::to_string(&self.arguments)
            .map_err(<S::Error as serde::ser::Error>::custom)?;
        let mut state = serializer.serialize_struct("ToolCall", 3)?;
        state.serialize_field("id", &self.id)?;
        state.serialize_field("type", "function")?;
        state.serialize_field(
            "function",
            &ToolCallFunction {
                name: &self.name,
                arguments,
            },
        )?;
        state.end()
    }
}

#[derive(Debug, Clone)]
pub struct CompletionRequest {
    pub messages: Vec<Message>,
    pub tools: Vec<Value>,
}

#[derive(Debug, Clone, Default)]
pub struct CompletionResponse {
    pub content: Option<String>,
    pub tool_calls: Vec<ToolCall>,
}

pub type CompletionFuture<'a> =
    Pin<Box<dyn Future<Output = Result<CompletionResponse, AgentError>> + Send + 'a>>;

pub trait Completer: Send + Sync {
    fn complete<'a>(&'a self, req: CompletionRequest) -> CompletionFuture<'a>;
}

// ── 工具 ────────────────────────────────────────────────────

pub fn tool_schemas() -> Vec<Value> {
    vec![
        json!({
            "type": "function",
            "function": {
                "name": "read_config",
                "description": "读取当前生效的应用配置（defaults + user + state 合并后的结果）。",
                "parameters": { "type": "object", "properties": {}, "additionalProperties": false }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "patch_config",
                "description": "把 JSON 合并补丁写入 user 层配置。写入前会校验并生成快照，非法值不会落盘。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "patch": {
                            "type": "object",
                            "description": "要合并进 user 层的配置补丁，键名用 camelCase，例如 {\"theme\":\"dark\"}"
                        }
                    },
                    "required": ["patch"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "list_snapshots",
                "description": "列出配置快照文件名，按时间升序（最旧在前）。",
                "parameters": { "type": "object", "properties": {}, "additionalProperties": false }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "restore_surface_snapshot",
                "description": "回滚某个数据面的用户覆盖（只写 user/<id>.json，不动默认文件）。省略 name 时回滚该面最新快照；恢复前会再拍一份，因此恢复本身也可回滚。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "id": {
                            "type": "string",
                            "description": format!("数据面 id，当前已登记: {}", registered_surface_ids())
                        },
                        "name": {
                            "type": "string",
                            "description": "可选快照名；省略则用该面最新一份"
                        }
                    },
                    "required": ["id"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "read_data_surface",
                "description": "读取已登记数据面的有效集合。返回 {effective, defaults, warnings} 三段：有效集合（默认←用户覆盖合并后）、默认集合（= 仓库内默认文件内容，首次调用可能把默认物化到 defaults 层，故非纯只读）、告警列表。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "id": {
                            "type": "string",
                            "description": format!("数据面 id，当前已登记: {}", registered_surface_ids())
                        }
                    },
                    "required": ["id"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "list_data_surfaces",
                "description": "列出已登记数据面的元数据：id、默认文件、形状、合并策略、是否可写、schemaVersion、示例。可选 id 过滤；未知 id 报错。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "id": {
                            "type": "string",
                            "description": "可选数据面 id；省略返回全部 8 面"
                        }
                    },
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "patch_data_surface",
                "description": format!("改写已登记数据面的用户覆盖集合。id 必须是已登记数据面（当前已登记: {}）。list 型面（html-toolbar / menus / capsules）patch 为 {{\"items\":[\"id\",...]}} 整体替换；对象数组型面（menus / capsules / reader-presets / care-scale / pane-modes / keybindings / festival-calendar）patch 为 {{\"items\":[{{...}}]}}，每项按 id 与默认项深合并（允许只写 {{id,label}} 这类部分项）；map 型面（icons）patch 为 {{\"items\":{{\"概念键\":{{...}}}}}} 逐键深合并，接受默认集合外的新概念键。reader-presets / care-scale / pane-modes / keybindings / festival-calendar 按 id 并入现有有效集合（只改一条不清空其余）。festival-calendar 项形状为 {{id,label,calendar:\"solar\"|\"lunar\",month,day,themeId,activity?:\"lantern\"|\"couplet\"|\"riddle\"}}。写入走校验+快照+原子写，只作用于 user 覆盖层，不改默认源文件。", registered_surface_ids()),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "id": {
                            "type": "string",
                            "description": format!("数据面 id，当前已登记: {}", registered_surface_ids())
                        },
                        "patch": {
                            "type": "object",
                            "description": "面补丁，恰含 items 键。list 型面为 id 字符串数组，例如 {\"items\":[\"format-bold\",\"format-italic\"]}；icons 面为「概念键 → 定义」对象，例如 {\"items\":{\"close\":{\"label\":\"关窗\",\"s\":\"M1 1\"}}}"
                        }
                    },
                    "required": ["id", "patch"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "doc_outline",
                "description": "读取当前文档的结构清单（标题 / 段落 / 表格 / 工作表区间 / 图页），返回单元引用与证据单元。只接受句柄，不接受路径。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "handleId": {
                            "type": "string",
                            "description": "当前文档的临时句柄 id（由系统上下文给出）"
                        },
                        "limit": {
                            "type": "integer",
                            "description": "可选，返回单元上限（缺省 200）"
                        }
                    },
                    "required": ["handleId"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "doc_read_units",
                "description": "按单元 id 读取当前文档的结构单元内容，返回证据单元（含 sourceRef 锚点）。只接受句柄与 unitId，不接受路径。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "handleId": {
                            "type": "string",
                            "description": "当前文档的临时句柄 id（由系统上下文给出）"
                        },
                        "unitIds": {
                            "type": "array",
                            "items": { "type": "string" },
                            "description": "可选，要读取的单元 id 列表；省略则读前若干单元"
                        },
                        "limit": {
                            "type": "integer",
                            "description": "可选，返回单元上限（缺省 200）"
                        }
                    },
                    "required": ["handleId"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "suggestion_create",
                "description": "基于当前文档的引用锚点生成一条改写建议（仅 Markdown 文档可用）。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "handleId": { "type": "string", "description": "当前文档的临时句柄 id（由系统上下文给出）" },
                        "docRef": { "type": "string", "description": "目标文档引用（docKey / handleId）" },
                        "anchor": { "type": "object", "description": "锚点（range / headingPath / beforeHash）" },
                        "beforeText": { "type": "string" },
                        "afterText": { "type": "string" },
                        "batchId": { "type": "string" },
                        "contextBefore": { "type": "string" },
                        "contextAfter": { "type": "string" }
                    },
                    "required": ["beforeText", "afterText"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "suggestion_list",
                "description": "列出当前文档的改写建议（仅 Markdown 文档可用）。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "handleId": { "type": "string", "description": "当前文档的临时句柄 id（由系统上下文给出）" },
                        "docRef": { "type": "string", "description": "目标文档引用（docKey / handleId）" }
                    },
                    "additionalProperties": false
                }
            }
        }),
    ]
}

/// 四个新工具 schema 是否含 `path` 属性（安全边界：模型不得传路径）。
fn new_tool_schemas_have_no_path() -> bool {
    const NEW_TOOLS: [&str; 4] = [
        "doc_outline",
        "doc_read_units",
        "suggestion_create",
        "suggestion_list",
    ];
    tool_schemas()
        .iter()
        .filter(|s| NEW_TOOLS.contains(&s["function"]["name"].as_str().unwrap_or_default()))
        .all(|s| {
            s["function"]["parameters"]["properties"]
                .get("path")
                .is_none()
        })
}

fn tool_ok(value: Value) -> String {
    json!({ "ok": true, "result": value }).to_string()
}

fn tool_err(err: &AgentError) -> String {
    json!({ "ok": false, "error": err }).to_string()
}

/// 面 id 白名单：未登记 id 返回 None（调用方转结构化错误，零写入）。
fn parse_surface_id(id: &str) -> Option<&'static crate::surfaces::SurfaceSpec> {
    find_surface(id)
}

/// 已登记面 id 列表（逗号连接），供未登记 id 的结构化错误复用注册表，
/// 不在工具层硬编码面清单。
fn registered_surface_ids() -> String {
    crate::surfaces::SURFACES
        .iter()
        .map(|spec| spec.id)
        .collect::<Vec<_>>()
        .join(", ")
}

/// 写前快照：html-toolbar 的覆盖在 `user/settings.json` 里，`apply_patch_at`
/// 自带快照，此处不重复；其余面各写独立覆盖文件，`snapshot_user` 拍不到，
/// 走面级快照。
fn snapshot_surface_override(
    base: &Path,
    spec: &crate::surfaces::SurfaceSpec,
) -> Result<(), AppError> {
    if spec.shape == crate::surfaces::SurfaceShape::Toolbar {
        return Ok(());
    }
    crate::surfaces::snapshot_surface(base, spec).map_err(|e| AppError::Io {
        context: "patch_data_surface".into(),
        source: e,
    })
}

/// 恢复某面默认（#1570）：删除用户覆盖，先拍快照保证可回滚。
/// html-toolbar 的覆盖在 `user/settings.json` 的 `htmlToolbarItems`，走
/// `apply_patch_at`（自带快照）；其余面删各自 `user/<id>.json`。
/// 覆盖本就不存在时幂等成功（无旧值可拍）。
fn reset_surface_override(
    base: &Path,
    spec: &crate::surfaces::SurfaceSpec,
) -> Result<(), AppError> {
    if spec.shape == crate::surfaces::SurfaceShape::Toolbar {
        return crate::config::clear_user_keys_at(base, &["htmlToolbarItems"]);
    }
    let path = crate::surfaces::user_override_path(base, spec);
    if !path.exists() {
        return Ok(());
    }
    crate::surfaces::snapshot_surface(base, spec).map_err(|e| AppError::Io {
        context: "patch_data_surface".into(),
        source: e,
    })?;
    std::fs::remove_file(&path).map_err(|e| AppError::Io {
        context: "patch_data_surface".into(),
        source: e,
    })
}

/// 写 list 型面用户覆盖：html-toolbar 是 id 字符串数组（既有语义，设置页按 id
/// 排序）；menus / capsules 是**对象数组**（#1551，全量清单 + 逐项按 id 深合并，
/// 允许 `{id,label}` 部分项）。两者都在写边界拒绝未知 id / 非法项（不落盘），
/// 写前快照 + 原子写 `user/<id>.json`。
fn write_list_override(
    base: &Path,
    spec: &crate::surfaces::SurfaceSpec,
    items: &[Value],
) -> Result<(), AppError> {
    let defaults = crate::surfaces::embedded_defaults_json(spec);
    let known: std::collections::HashSet<&str> = defaults
        .iter()
        .filter_map(|item| item.get("id")?.as_str())
        .collect();
    let mut unknown: Vec<String> = Vec::new();
    let mut invalid: Vec<String> = Vec::new();
    let mut normalized: Vec<Value> = Vec::with_capacity(items.len());
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    // #1579：阅读预设 / 关爱缩放按 id 并入现有有效集合——AI 改一条不清空其余档。
    let preset_baseline: Vec<Value> = if spec.shape == crate::surfaces::SurfaceShape::ReaderPreset
        || spec.shape == crate::surfaces::SurfaceShape::CareScale
        || spec.shape == crate::surfaces::SurfaceShape::PaneMode
        || spec.shape == crate::surfaces::SurfaceShape::UnderlineStyle
    {
        crate::surfaces::load_surface(spec, base).items
    } else {
        Vec::new()
    };
    for entry in items {
        // html-toolbar 沿用 id 字符串数组；menus / capsules 要求对象项。
        let partial = if spec.shape == crate::surfaces::SurfaceShape::Toolbar {
            match entry.as_str() {
                Some(id) => json!({ "id": id }),
                None => {
                    invalid.push("(非字符串)".into());
                    continue;
                }
            }
        } else {
            match entry.as_object() {
                Some(_) => entry.clone(),
                None => {
                    invalid.push("(非对象)".into());
                    continue;
                }
            }
        };
        let id = match partial.get("id").and_then(|v| v.as_str()) {
            Some(id) => id.to_string(),
            None => {
                invalid.push("(缺 id)".into());
                continue;
            }
        };
        if !seen.insert(id.clone()) {
            continue;
        }
        let is_known = known.contains(id.as_str());
        let base = if is_known {
            defaults
                .iter()
                .find(|item| item.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
        } else {
            None
        };
        let merged = match base {
            Some(default_item) => crate::surfaces::merge_public(default_item, &partial),
            None => partial,
        };
        let ok = match spec.shape {
            crate::surfaces::SurfaceShape::Menu => {
                crate::surfaces::validate_menu_item(&merged).is_some()
            }
            crate::surfaces::SurfaceShape::Capsule => {
                crate::surfaces::validate_capsule_item(&merged).is_some()
            }
            crate::surfaces::SurfaceShape::ReaderPreset => {
                crate::surfaces::validate_reader_preset(&merged).is_some()
            }
            crate::surfaces::SurfaceShape::CareScale => {
                crate::surfaces::validate_care_scale(&merged).is_some()
            }
            crate::surfaces::SurfaceShape::PaneMode => {
                crate::surfaces::validate_pane_mode(&merged).is_some()
            }
            crate::surfaces::SurfaceShape::NewDoc => {
                crate::surfaces::validate_new_doc(&merged).is_some()
            }
            crate::surfaces::SurfaceShape::UnderlineStyle => {
                crate::surfaces::validate_underline_style(&merged).is_some()
            }
            crate::surfaces::SurfaceShape::FestivalRule => {
                crate::surfaces::validate_festival_rule(&merged).is_some()
            }
            crate::surfaces::SurfaceShape::Toolbar => {
                crate::surfaces::validate_toolbar_item(&merged).is_some()
            }
            _ => false,
        };
        if !ok {
            if is_known
                || spec.shape == crate::surfaces::SurfaceShape::ReaderPreset
                || spec.shape == crate::surfaces::SurfaceShape::CareScale
                || spec.shape == crate::surfaces::SurfaceShape::PaneMode
                || spec.shape == crate::surfaces::SurfaceShape::UnderlineStyle
                || spec.shape == crate::surfaces::SurfaceShape::FestivalRule
            {
                // 阅读预设 / 关爱缩放 / 窗格模式 / 节日规则允许新 id（自定义档），但必须自带完整字段，否则 invalid。
                invalid.push(id);
            } else if !unknown.contains(&id) {
                unknown.push(id);
            }
            continue;
        }
        normalized.push(merged);
    }
    let normalized = if spec.shape == crate::surfaces::SurfaceShape::ReaderPreset
        || spec.shape == crate::surfaces::SurfaceShape::CareScale
        || spec.shape == crate::surfaces::SurfaceShape::PaneMode
        || spec.shape == crate::surfaces::SurfaceShape::UnderlineStyle
        || spec.shape == crate::surfaces::SurfaceShape::FestivalRule
    {
        let mut merged_list = preset_baseline;
        for item in normalized {
            let id = item
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            match merged_list
                .iter_mut()
                .find(|slot| slot.get("id").and_then(|v| v.as_str()) == Some(id.as_str()))
            {
                Some(slot) => *slot = item,
                None => merged_list.push(item),
            }
        }
        merged_list
    } else {
        normalized
    };
    if !unknown.is_empty() {
        return Err(AppError::Validation {
            context: "items".into(),
            message: format!("未知动作 id（{}）: {}", spec.id, unknown.join(", ")),
        });
    }
    if !invalid.is_empty() {
        return Err(AppError::Validation {
            context: "items".into(),
            message: format!("非法动作项（{}）: {}", spec.id, invalid.join(", ")),
        });
    }
    snapshot_surface_override(base, spec)?;
    if spec.shape == crate::surfaces::SurfaceShape::Toolbar {
        // html-toolbar 沿用既有 settings 字段（D9 兼容）：只写 id 顺序。
        let ids: Vec<String> = normalized
            .iter()
            .filter_map(|item| item.get("id")?.as_str().map(str::to_string))
            .collect();
        let config_patch = json!({ "htmlToolbarItems": ids });
        return apply_patch_at(base, &config_patch).map(|_| ());
    }
    let path = crate::surfaces::user_override_path(base, spec);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError::Io {
            context: "patch_data_surface".into(),
            source: e,
        })?;
    }
    // menus 按组并入（#1555）：补丁只定义被改的组，与已存储覆盖合并后落盘，
    // 覆盖文件保持「只存用户改过的组」，未改组继续继承新默认。
    let merged: Vec<Value> = if spec.shape == crate::surfaces::SurfaceShape::Menu {
        merge_menu_groups(base, spec, &normalized)?
    } else {
        normalized
    };
    let payload = json!({ "id": spec.id, "items": merged });
    let data = serde_json::to_vec_pretty(&payload).map_err(|e| AppError::Serialization {
        context: "patch_data_surface".into(),
        source: e,
    })?;
    crate::config::atomic_write(&path, &data)
}

/// menus 覆盖按组并入（#1555）：读已存储覆盖，丢弃补丁涉及的组，
/// 追加上本次补丁的组（补丁顺序即组内顺序）。文件缺失 / 损坏按空处理。
/// 补丁项可能只写 `{id}`（组从默认项推导），故组集合按补丁项的 group 字段
/// 判定：缺省时回落该项 id 在默认集合里的组。
fn merge_menu_groups(
    base: &Path,
    spec: &crate::surfaces::SurfaceSpec,
    patch: &[Value],
) -> Result<Vec<Value>, AppError> {
    let defaults = crate::surfaces::embedded_defaults_json(spec);
    let group_of = |item: &Value| -> Option<String> {
        if let Some(group) = item.get("group").and_then(|v| v.as_str()) {
            return Some(group.to_string());
        }
        let id = item.get("id").and_then(|v| v.as_str())?;
        defaults
            .iter()
            .find(|d| d.get("id").and_then(|v| v.as_str()) == Some(id))
            .and_then(|d| d.get("group"))
            .and_then(|v| v.as_str())
            .map(str::to_string)
    };
    let path = crate::surfaces::user_override_path(base, spec);
    let mut out: Vec<Value> = std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|value| value.get("items")?.as_array().cloned())
        .unwrap_or_default();
    let patched_groups: std::collections::HashSet<String> =
        patch.iter().filter_map(group_of).collect();
    out.retain(|item| {
        group_of(item)
            .map(|group| !patched_groups.contains(&group))
            .unwrap_or(true)
    });
    out.extend(patch.iter().cloned());
    Ok(out)
}

/// 写图标面用户覆盖（D4 map 型逐键深合并）：默认集合外的**合法定义**（自带
/// path 组且 label 非空）作为新概念键接受并追加；缺 path 组 / 缺 label 的
/// 定义拒绝（不落盘）。写前快照 + 原子写 `user/icons.json`。
fn write_icon_override(
    base: &Path,
    spec: &crate::surfaces::SurfaceSpec,
    entries: &serde_json::Map<String, Value>,
) -> Result<(), AppError> {
    let mut invalid: Vec<&str> = Vec::new();
    for (key, value) in entries {
        let mut merged = serde_json::Map::new();
        merged.insert("key".into(), Value::String(key.clone()));
        if let Some(obj) = value.as_object() {
            for (field, v) in obj {
                merged.insert(field.clone(), v.clone());
            }
        }
        if crate::surfaces::validate_icon_item(&Value::Object(merged)).is_none() {
            if !invalid.contains(&key.as_str()) {
                invalid.push(key.as_str());
            }
        }
    }
    if !invalid.is_empty() {
        return Err(AppError::Validation {
            context: "items".into(),
            message: format!(
                "非法图标定义（缺 path 组 d/s/parts 或非对象）: {}",
                invalid.join(", ")
            ),
        });
    }
    snapshot_surface_override(base, spec)?;
    let path = crate::surfaces::user_override_path(base, spec);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError::Io {
            context: "patch_data_surface".into(),
            source: e,
        })?;
    }
    let payload = json!({ "id": spec.id, "items": entries });
    let data = serde_json::to_vec_pretty(&payload).map_err(|e| AppError::Serialization {
        context: "patch_data_surface".into(),
        source: e,
    })?;
    crate::config::atomic_write(&path, &data)
}

/// 执行一个工具调用。任何失败都转成结构化 JSON 字符串（`{ok:false,error}`），
/// 由循环回灌给模型；只有 `AgentError` 之外的意外才向上冒泡。
pub fn dispatch_tool(base: &Path, name: &str, args: &Value) -> Result<String, AgentError> {
    match name {
        "read_config" => match load_config_at(base) {
            Ok(config) => {
                let value = serde_json::to_value(&config).map_err(|e| AgentError::Io {
                    context: "read_config".into(),
                    message: e.to_string(),
                })?;
                Ok(tool_ok(value))
            }
            Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
        },
        "patch_config" => {
            let Some(patch) = args.get("patch") else {
                return Ok(tool_err(&AgentError::validation(
                    "patch",
                    "缺少 patch 参数",
                )));
            };
            match apply_patch_at(base, patch) {
                Ok(config) => {
                    let value = serde_json::to_value(&config).map_err(|e| AgentError::Io {
                        context: "patch_config".into(),
                        message: e.to_string(),
                    })?;
                    Ok(tool_ok(value))
                }
                Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
            }
        }
        "list_snapshots" => match list_snapshots(base) {
            Ok(names) => Ok(tool_ok(json!(names))),
            Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
        },
        "restore_surface_snapshot" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return Ok(tool_err(&AgentError::validation("id", "缺少 id 参数")));
            };
            let snapshot = args.get("name").and_then(|v| v.as_str());
            match restore_surface_snapshot(base, id, snapshot) {
                Ok(()) => {
                    let spec = find_surface(id).expect("登记校验已过");
                    let loaded = load_surface(spec, base);
                    let value = json!({
                        "effective": loaded.items,
                        "warnings": loaded.warnings,
                    });
                    Ok(tool_ok(value))
                }
                Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
            }
        }
        "read_data_surface" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return Ok(tool_err(&AgentError::validation("id", "缺少 id 参数")));
            };
            let Some(surface_id) = parse_surface_id(id) else {
                return Ok(tool_err(&AgentError::validation(
                    "id",
                    format!(
                        "数据面未登记: {id}（当前已登记: {}）",
                        registered_surface_ids()
                    ),
                )));
            };
            let loaded = load_surface(surface_id, base);
            let value = json!({
                "effective": loaded.items,
                "defaults": crate::surfaces::embedded_defaults_json(surface_id),
                "warnings": loaded.warnings,
            });
            Ok(tool_ok(value))
        }
        "list_data_surfaces" => {
            let metas = match args.get("id").and_then(|v| v.as_str()) {
                Some(id) => match crate::surfaces::find_surface(id) {
                    Some(spec) => vec![spec.meta()],
                    None => {
                        return Ok(tool_err(&AgentError::validation(
                            "id",
                            format!(
                                "数据面未登记: {id}（当前已登记: {}）",
                                registered_surface_ids()
                            ),
                        )));
                    }
                },
                None => crate::surfaces::surface_metas(),
            };
            let value = serde_json::to_value(metas).map_err(|e| AgentError::Io {
                context: "list_data_surfaces".into(),
                message: e.to_string(),
            })?;
            Ok(tool_ok(value))
        }
        "patch_data_surface" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return Ok(tool_err(&AgentError::validation("id", "缺少 id 参数")));
            };
            let Some(surface_id) = parse_surface_id(id) else {
                return Ok(tool_err(&AgentError::validation(
                    "id",
                    format!(
                        "数据面未登记: {id}（当前已登记: {}）",
                        registered_surface_ids()
                    ),
                )));
            };
            let Some(patch) = args.get("patch") else {
                return Ok(tool_err(&AgentError::validation(
                    "patch",
                    "缺少 patch 参数",
                )));
            };
            // patch 必须是对象且恰含 items 键；list 型面（html-toolbar /
            // menus / capsules）items 为 id 字符串数组（整体替换），map 型面
            // （icons）items 为「概念键 → 定义」对象（D4 逐键深合并）。
            let is_map = surface_id.shape == crate::surfaces::SurfaceShape::Icon;
            let items = match patch.get("items") {
                Some(value) if patch.as_object().map(|m| m.len() == 1).unwrap_or(false) => value,
                _ => {
                    return Ok(tool_err(&AgentError::validation(
                        "patch",
                        "patch 必须是对象且恰含 items 键，例如 {\"items\":[\"format-bold\"]} 或 {\"items\":{\"close\":{...}}}",
                    )));
                }
            };
            // #1570：`{"items": null}` = 恢复该面默认（先快照，可回滚）。
            if items.is_null() {
                return match reset_surface_override(base, surface_id) {
                    Ok(()) => {
                        let loaded = load_surface(surface_id, base);
                        Ok(tool_ok(json!({
                            "effective": loaded.items,
                            "warnings": loaded.warnings,
                        })))
                    }
                    Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
                };
            }
            let written = if is_map {
                let map = match items.as_object() {
                    Some(map) => map,
                    None => {
                        return Ok(tool_err(&AgentError::validation(
                            "patch",
                            "icons 面 items 必须是对象（概念键 → 定义）",
                        )));
                    }
                };
                write_icon_override(base, surface_id, map)
            } else {
                let list = match items.as_array() {
                    Some(list) => list,
                    None => {
                        return Ok(tool_err(&AgentError::validation(
                            "patch",
                            "items 数组元素必须都是字符串",
                        )));
                    }
                };
                if surface_id.shape == crate::surfaces::SurfaceShape::Toolbar
                    && !list.iter().all(|v| v.is_string())
                {
                    return Ok(tool_err(&AgentError::validation(
                        "patch",
                        "html-toolbar 的 items 必须是 id 字符串数组",
                    )));
                }
                let ids: Vec<Value> = list.to_vec();
                write_list_override(base, surface_id, &ids)
            };
            match written {
                Ok(()) => {
                    let loaded = load_surface(surface_id, base);
                    let value = json!({
                        "effective": loaded.items,
                        "warnings": loaded.warnings,
                    });
                    Ok(tool_ok(value))
                }
                Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
            }
        }
        "doc_outline" | "doc_read_units" => {
            // 安全边界：模型传 `path` 即参数校验错误，且不读任何文件。
            if args.get("path").is_some() {
                return Ok(tool_err(&AgentError::validation(
                    "path",
                    "工具不接受路径参数，请改用 handleId",
                )));
            }
            let Some(handle_id) = args.get("handleId").and_then(Value::as_str) else {
                return Ok(tool_err(&AgentError::validation(
                    "handleId",
                    "缺少 handleId 参数",
                )));
            };
            if handle_id.trim().is_empty() {
                return Ok(tool_err(&AgentError::validation(
                    "handleId",
                    "handleId 不能为空",
                )));
            }
            let limit = args
                .get("limit")
                .and_then(Value::as_u64)
                .map(|v| v as usize);
            let result = if name == "doc_outline" {
                crate::document_service::outline_via_handle(handle_id, limit)
            } else {
                let unit_ids = args
                    .get("unitIds")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(Value::as_str)
                            .map(str::to_string)
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                crate::document_service::read_units_via_handle(handle_id, &unit_ids, limit)
            };
            match result {
                Ok(value) => Ok(tool_ok(value)),
                Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
            }
        }
        "suggestion_create" => {
            let turn_id = args.get("turnId").and_then(Value::as_str).unwrap_or("");
            if turn_id.is_empty() {
                return Ok(tool_err(&AgentError::validation("turnId", "缺少 turnId")));
            }
            match crate::suggestion::create_suggestion(base, args, turn_id) {
                Ok(value) => Ok(tool_ok(value)),
                Err(e) if e.to_string().contains("suggestion_markdown_only") => Ok(json!({
                    "ok": false,
                    "error": {
                        "kind": "suggestion_markdown_only",
                        "message": "仅支持 Markdown 文档生成修改建议"
                    }
                })
                .to_string()),
                Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
            }
        }
        "suggestion_list" => match crate::suggestion::list_suggestions(base) {
            Ok(list) => Ok(tool_ok(json!({ "suggestions": list }))),
            Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
        },
        other => Ok(tool_err(&AgentError::tool(
            other,
            format!("未知工具 {other}"),
        ))),
    }
}

// ── 循环 ────────────────────────────────────────────────────

/// 工具调用摘要（`AgentReply.toolCalls[]` 元素，camelCase 5 键）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallSummary {
    pub name: String,
    pub args_summary: String,
    pub duration_ms: u64,
    pub result_bytes: usize,
    pub truncated: bool,
}

/// 引用（`AgentReply.citations[]` 元素）：合法证据 ID + 来源引用。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Citation {
    pub evidence_id: String,
    pub source_ref: crate::document_service::SourceRef,
}

/// 结构化回答：键集严格等于 `text` / `turns` / `toolCalls` / `citations` /
/// `warnings` / `turnId`（6 键，camelCase）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentReply {
    pub text: String,
    pub turns: usize,
    pub tool_calls: Vec<ToolCallSummary>,
    pub citations: Vec<Citation>,
    pub warnings: Vec<String>,
    pub turn_id: String,
}

fn summarize_args(args: &Value) -> String {
    let raw = args.to_string();
    if raw.chars().count() <= 200 {
        raw
    } else {
        let mut s: String = raw.chars().take(200).collect();
        s.push('…');
        s
    }
}

/// 从工具结果 JSON 中收集 `{evidenceId, sourceRef}` 证据单元（用于引用白名单）。
fn collect_evidence_value(
    value: &Value,
    out: &mut Vec<(String, crate::document_service::SourceRef)>,
    depth: usize,
) {
    if depth > 10 {
        return;
    }
    match value {
        Value::Object(obj) => {
            if let (Some(id), Some(sr)) = (
                obj.get("evidenceId").and_then(Value::as_str),
                obj.get("sourceRef"),
            ) {
                if let Ok(source_ref) =
                    serde_json::from_value::<crate::document_service::SourceRef>(sr.clone())
                {
                    if !out.iter().any(|(existing, _)| existing == id) {
                        out.push((id.to_string(), source_ref));
                    }
                }
            }
            for v in obj.values() {
                collect_evidence_value(v, out, depth + 1);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                collect_evidence_value(v, out, depth + 1);
            }
        }
        _ => {}
    }
}

fn collect_evidence_from_tool_result(
    raw: &str,
    out: &mut Vec<(String, crate::document_service::SourceRef)>,
) {
    if let Ok(value) = serde_json::from_str::<Value>(raw) {
        collect_evidence_value(&value, out, 0);
    }
}

/// 解析 `[[ev:<id>]]`：合法 → citations（去重保序、保留文本占位）；非法 → 剥离 +
/// warning；无任何合法引用却给出结论 → `no-citation` warning（不阻断）。
fn parse_citations(
    raw_text: &str,
    whitelist: &[(String, crate::document_service::SourceRef)],
) -> (String, Vec<Citation>, Vec<String>) {
    let mut cleaned = String::with_capacity(raw_text.len());
    let mut citations: Vec<Citation> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut rest = raw_text;
    loop {
        let Some(start) = rest.find("[[ev:") else {
            cleaned.push_str(rest);
            break;
        };
        cleaned.push_str(&rest[..start]);
        let after = &rest[start + 5..];
        let Some(end) = after.find("]]") else {
            cleaned.push_str(&rest[start..]);
            break;
        };
        let id = &after[..end];
        let legal = whitelist.iter().find(|(eid, _)| eid == id);
        if let Some((eid, source_ref)) = legal {
            if !citations.iter().any(|c| c.evidence_id == *eid) {
                citations.push(Citation {
                    evidence_id: eid.clone(),
                    source_ref: source_ref.clone(),
                });
            }
            cleaned.push_str(&rest[start..start + 5 + end + 2]);
        } else {
            warnings.push(format!(
                "invalid-citation: {id} 不在本次证据包内，已从回答剥离"
            ));
        }
        rest = &rest[start + 5 + end + 2..];
    }
    if citations.is_empty() && !cleaned.trim().is_empty() {
        warnings.push("no-citation: 回答未引用本次证据包中的证据".to_string());
    }
    (cleaned, citations, warnings)
}

pub async fn run_loop(
    completer: &dyn Completer,
    base: &Path,
    messages: Vec<Message>,
) -> Result<AgentReply, AgentError> {
    run_loop_with_limit(completer, base, messages, MAX_TURNS).await
}

/// 进度事件：`agent_turn_progress` 的 payload。`phase` 为闭集字符串。
#[derive(Debug, Clone)]
pub struct ProgressEvent {
    pub turn_id: String,
    pub phase: &'static str,
    pub tool_name: Option<String>,
    pub call_index: Option<usize>,
    pub elapsed_ms: Option<u64>,
    pub error: Option<String>,
}

impl ProgressEvent {
    pub fn payload(&self) -> Value {
        let mut map = serde_json::Map::new();
        map.insert("turnId".into(), json!(self.turn_id));
        map.insert("phase".into(), json!(self.phase));
        if let Some(name) = &self.tool_name {
            map.insert("toolName".into(), json!(name));
        }
        if let Some(index) = self.call_index {
            map.insert("callIndex".into(), json!(index));
        }
        if let Some(ms) = self.elapsed_ms {
            map.insert("elapsedMs".into(), json!(ms));
        }
        if let Some(err) = &self.error {
            map.insert("error".into(), json!(err));
        }
        Value::Object(map)
    }
}

/// 进度接收器：默认丢弃；`run_agent_turn` 传入 `app.emit`。
pub type ProgressSink = Arc<dyn Fn(ProgressEvent) + Send + Sync>;

fn drop_sink() -> ProgressSink {
    Arc::new(|_| {})
}

/// 工具执行器：默认 `dispatch_tool`；测试注入慢 / 大结果 / 计数执行器。
pub type ToolExecutor =
    Arc<dyn Fn(&Path, &str, &Value) -> Result<String, AgentError> + Send + Sync>;

fn default_tool_executor() -> ToolExecutor {
    Arc::new(|base, name, args| dispatch_tool(base, name, args))
}

pub struct LoopOptions {
    pub turn_id: Option<String>,
    pub handle_id: Option<String>,
    pub panel_id: Option<String>,
    pub tab_id: Option<String>,
    pub evidence: Vec<crate::evidence::EvidenceUnit>,
    pub tool_timeout: Duration,
    pub max_tool_result_bytes: usize,
    pub max_turn_result_bytes: usize,
    pub progress: ProgressSink,
    pub tools: ToolExecutor,
}

impl Default for LoopOptions {
    fn default() -> Self {
        Self {
            turn_id: None,
            handle_id: None,
            panel_id: None,
            tab_id: None,
            evidence: Vec::new(),
            tool_timeout: Duration::from_millis(TOOL_TIMEOUT_MS),
            max_tool_result_bytes: MAX_TOOL_RESULT_BYTES,
            max_turn_result_bytes: MAX_TURN_RESULT_BYTES,
            progress: drop_sink(),
            tools: default_tool_executor(),
        }
    }
}

pub async fn run_loop_with_limit(
    completer: &dyn Completer,
    base: &Path,
    messages: Vec<Message>,
    max_turns: usize,
) -> Result<AgentReply, AgentError> {
    run_loop_with_options(completer, base, messages, max_turns, LoopOptions::default()).await
}

pub async fn run_loop_with_options(
    completer: &dyn Completer,
    base: &Path,
    mut messages: Vec<Message>,
    max_turns: usize,
    options: LoopOptions,
) -> Result<AgentReply, AgentError> {
    let turn_id = options
        .turn_id
        .clone()
        .filter(|id| !id.is_empty())
        .unwrap_or_else(generate_turn_id);
    let registered = register_turn(&turn_id);
    let started = Instant::now();
    let emit = |phase: &'static str,
                tool_name: Option<String>,
                call_index: Option<usize>,
                elapsed_ms: Option<u64>,
                error: Option<String>| {
        (options.progress)(ProgressEvent {
            turn_id: turn_id.clone(),
            phase,
            tool_name,
            call_index,
            elapsed_ms,
            error,
        });
    };

    let result = run_loop_inner(
        completer,
        base,
        &mut messages,
        max_turns,
        &turn_id,
        &options,
        &emit,
        started,
    )
    .await;

    unregister_turn(&turn_id);
    match &result {
        Ok(_) => emit(
            "done",
            None,
            None,
            Some(started.elapsed().as_millis() as u64),
            None,
        ),
        Err(AgentError::Cancelled { .. }) => emit(
            "cancelled",
            None,
            None,
            Some(started.elapsed().as_millis() as u64),
            None,
        ),
        Err(e) => emit(
            "error",
            None,
            None,
            Some(started.elapsed().as_millis() as u64),
            Some(e.to_string()),
        ),
    }
    let _ = registered;
    result
}

#[allow(clippy::too_many_arguments)]
async fn run_loop_inner(
    completer: &dyn Completer,
    base: &Path,
    messages: &mut Vec<Message>,
    max_turns: usize,
    turn_id: &str,
    options: &LoopOptions,
    emit: &(dyn Fn(&'static str, Option<String>, Option<usize>, Option<u64>, Option<String>)
          + Send
          + Sync),
    started: Instant,
) -> Result<AgentReply, AgentError> {
    let tools = tool_schemas();
    let mut executed: Vec<ToolCallSummary> = Vec::new();
    let mut last_error: Option<(String, usize)> = None;
    let mut turn_result_bytes: usize = 0;
    let mut whitelist: Vec<(String, crate::document_service::SourceRef)> = options
        .evidence
        .iter()
        .map(|u| (u.evidence_id.clone(), u.source_ref.clone()))
        .collect();

    emit("prepare", None, None, Some(0), None);

    for turn in 0..max_turns {
        if turn_cancelled(turn_id) {
            return Err(AgentError::Cancelled {
                turn_id: turn_id.to_string(),
            });
        }
        emit(
            "model",
            None,
            None,
            Some(started.elapsed().as_millis() as u64),
            None,
        );

        let response = completer
            .complete(CompletionRequest {
                messages: messages.clone(),
                tools: tools.clone(),
            })
            .await?;

        if response.tool_calls.is_empty() {
            let raw_text = response.content.unwrap_or_default();
            let (text, citations, warnings) = parse_citations(&raw_text, &whitelist);
            return Ok(AgentReply {
                text,
                turns: turn + 1,
                tool_calls: executed,
                citations,
                warnings,
                turn_id: turn_id.to_string(),
            });
        }

        messages.push(Message::assistant(
            response.content,
            response.tool_calls.clone(),
        ));

        for (call_index, call) in response.tool_calls.iter().enumerate() {
            if turn_cancelled(turn_id) {
                return Err(AgentError::Cancelled {
                    turn_id: turn_id.to_string(),
                });
            }
            emit(
                "tool",
                Some(call.name.clone()),
                Some(call_index),
                Some(started.elapsed().as_millis() as u64),
                None,
            );

            let tool_started = Instant::now();
            let timeout = options.tool_timeout;
            let base_path = base.to_path_buf();
            let name = call.name.clone();
            let args_summary = summarize_args(&call.arguments);
            let mut args = call.arguments.clone();
            if matches!(
                call.name.as_str(),
                "doc_outline" | "doc_read_units" | "suggestion_create" | "suggestion_list"
            ) {
                if let Some(obj) = args.as_object_mut() {
                    if !obj.contains_key("turnId") {
                        obj.insert("turnId".into(), json!(turn_id));
                    }
                    if !obj.contains_key("handleId") {
                        if let Some(h) = options.handle_id.as_deref() {
                            obj.insert("handleId".into(), json!(h));
                        }
                    }
                    if !obj.contains_key("panelId") {
                        if let Some(p) = options.panel_id.as_deref() {
                            obj.insert("panelId".into(), json!(p));
                        }
                    }
                    if !obj.contains_key("tabId") {
                        if let Some(t) = options.tab_id.as_deref() {
                            obj.insert("tabId".into(), json!(t));
                        }
                    }
                }
            }
            let executor = options.tools.clone();
            let (tx, rx) = tokio::sync::oneshot::channel();
            let task = tokio::task::spawn_blocking(move || {
                let outcome = executor(&base_path, &name, &args);
                let _ = tx.send(outcome);
            });
            let raw = match tokio::time::timeout(timeout, rx).await {
                Ok(Ok(result)) => result,
                Ok(Err(_)) => Err(AgentError::Tool {
                    name: call.name.clone(),
                    message: "工具任务未返回".into(),
                }),
                Err(_) => {
                    task.abort();
                    Err(AgentError::tool(
                        call.name.clone(),
                        format!("timeout after {}ms", timeout.as_millis()),
                    ))
                }
            };

            let result = match raw {
                Ok(value) => value,
                Err(AgentError::Tool { message, .. }) if message.starts_with("timeout after ") => {
                    json!({
                        "ok": false,
                        "error": "timeout",
                        "tool": call.name,
                        "timeoutMs": options.tool_timeout.as_millis() as u64,
                    })
                    .to_string()
                }
                Err(err) => return Err(err),
            };

            let elapsed_ms = tool_started.elapsed().as_millis() as u64;
            emit(
                "tool_done",
                Some(call.name.clone()),
                Some(call_index),
                Some(elapsed_ms),
                None,
            );

            let raw_result_bytes = result.len();
            let result = cap_result(
                result,
                call.name.clone(),
                options.max_tool_result_bytes,
                options.max_turn_result_bytes,
                &mut turn_result_bytes,
            );
            let truncated =
                result.len() < raw_result_bytes || result.contains("\"truncated\":true");
            executed.push(ToolCallSummary {
                name: call.name.clone(),
                args_summary: args_summary.clone(),
                duration_ms: elapsed_ms,
                result_bytes: raw_result_bytes,
                truncated,
            });
            collect_evidence_from_tool_result(&result, &mut whitelist);

            let failed = result.contains("\"ok\":false");
            if failed {
                let count = match &last_error {
                    Some((prev, n)) if prev == &result => n + 1,
                    _ => 1,
                };
                if count >= MAX_REPEATED_TOOL_ERRORS {
                    #[cfg(debug_assertions)]
                    eprintln!("[ai] 工具 {} 连续失败: {result}", call.name);
                    return Err(AgentError::tool(
                        call.name.clone(),
                        format!("连续 {count} 次相同错误，终止: {result}"),
                    ));
                }
                last_error = Some((result.clone(), count));
            } else {
                last_error = None;
            }

            messages.push(Message::tool_result(call.id.clone(), result));
        }
    }

    Err(AgentError::TurnLimit { turns: max_turns })
}

/// 按 UTF-8 字符边界裁剪工具结果，并把累计字节计入回合预算。
/// 超限返回合法 JSON：`{ok, truncated, originalBytes, keptBytes, summary, preview}`。
fn cap_result(
    raw: String,
    tool_name: String,
    max_tool_bytes: usize,
    max_turn_bytes: usize,
    turn_budget: &mut usize,
) -> String {
    let original_bytes = raw.len();
    let remaining_turn = max_turn_bytes.saturating_sub(*turn_budget);
    let budget = max_tool_bytes.min(remaining_turn);

    if original_bytes <= budget {
        *turn_budget += original_bytes;
        return raw;
    }

    let kept = floor_char_boundary(&raw, budget);
    let preview = raw[..kept].to_string();
    *turn_budget += kept;

    let ok = serde_json::from_str::<Value>(&raw)
        .ok()
        .and_then(|v| v.get("ok").and_then(Value::as_bool))
        .unwrap_or(false);

    json!({
        "ok": ok,
        "truncated": true,
        "originalBytes": original_bytes,
        "keptBytes": kept,
        "summary": format!("工具 {tool_name} 结果过大（{original_bytes} 字节），已截断到 {kept} 字节"),
        "preview": preview,
    })
    .to_string()
}

/// 把字节数压到不超过 `s` 的 UTF-8 字符边界内。
fn floor_char_boundary(s: &str, mut n: usize) -> usize {
    if n >= s.len() {
        return s.len();
    }
    while n > 0 && !s.is_char_boundary(n) {
        n -= 1;
    }
    n
}

// ── 真实 provider ───────────────────────────────────────────

pub struct OpenAiCompleter {
    client: reqwest::Client,
    endpoint: String,
    model: String,
    api_key: String,
}

impl OpenAiCompleter {
    pub fn new(
        endpoint: impl Into<String>,
        model: impl Into<String>,
        api_key: impl Into<String>,
    ) -> Self {
        Self {
            client: reqwest::Client::new(),
            endpoint: endpoint.into(),
            model: model.into(),
            api_key: api_key.into(),
        }
    }
}

/// 把 provider 的 base endpoint 拼成 chat completions URL。
/// base 已带版本段（`/v1`、`/v4`…）时只补 `/chat/completions`，否则补 `/v1/chat/completions`。
pub fn completions_url(endpoint: &str) -> String {
    let base = endpoint.trim_end_matches('/');
    let has_version = base.rsplit('/').next().is_some_and(|seg| {
        seg.len() >= 2 && seg.starts_with('v') && seg[1..].chars().all(|c| c.is_ascii_digit())
    });
    if has_version {
        format!("{base}/chat/completions")
    } else {
        format!("{base}/v1/chat/completions")
    }
}

fn parse_tool_call(raw: &Value) -> Option<ToolCall> {
    let function = raw.get("function")?;
    let name = function.get("name")?.as_str()?.to_string();
    let id = raw
        .get("id")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .unwrap_or_else(|| format!("call_{name}"));
    let arguments = match function.get("arguments") {
        Some(Value::String(s)) if !s.trim().is_empty() => {
            serde_json::from_str(s).unwrap_or(Value::Null)
        }
        Some(value) => value.clone(),
        None => Value::Null,
    };
    Some(ToolCall {
        id,
        name,
        arguments,
    })
}

impl Completer for OpenAiCompleter {
    fn complete<'a>(&'a self, req: CompletionRequest) -> CompletionFuture<'a> {
        Box::pin(async move {
            let url = completions_url(&self.endpoint);
            let body = json!({
                "model": self.model,
                "stream": false,
                "messages": req.messages,
                "tools": req.tools,
                "tool_choice": "auto",
            });

            let response = self
                .client
                .post(&url)
                .header("Authorization", format!("Bearer {}", self.api_key))
                .json(&body)
                .send()
                .await
                .map_err(|e| {
                    #[cfg(debug_assertions)]
                    eprintln!("[ai] 请求失败: {e}");
                    AgentError::Provider {
                        status: 0,
                        body: e.to_string(),
                    }
                })?;

            let status = response.status().as_u16();
            let text = response.text().await.map_err(|e| AgentError::Provider {
                status,
                body: e.to_string(),
            })?;
            if !(200..300).contains(&status) {
                #[cfg(debug_assertions)]
                eprintln!("[ai] 服务返回 {status}: {text}");
                return Err(AgentError::Provider { status, body: text });
            }

            let parsed: Value = serde_json::from_str(&text).map_err(|e| AgentError::Provider {
                status,
                body: format!("响应不是 JSON: {e}"),
            })?;
            let message = parsed
                .get("choices")
                .and_then(|c| c.get(0))
                .and_then(|c| c.get("message"))
                .cloned()
                .unwrap_or(Value::Null);

            let content = message
                .get("content")
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .filter(|s| !s.is_empty());
            let tool_calls = message
                .get("tool_calls")
                .and_then(|v| v.as_array())
                .map(|calls| calls.iter().filter_map(parse_tool_call).collect())
                .unwrap_or_default();

            Ok(CompletionResponse {
                content,
                tool_calls,
            })
        })
    }
}

// ── 测试用脚本化 provider ───────────────────────────────────

pub struct ScriptedCompleter {
    responses: std::sync::Mutex<std::collections::VecDeque<CompletionResponse>>,
    requests: std::sync::Mutex<Vec<CompletionRequest>>,
}

impl ScriptedCompleter {
    pub fn new(responses: Vec<CompletionResponse>) -> Self {
        Self {
            responses: std::sync::Mutex::new(responses.into()),
            requests: std::sync::Mutex::new(Vec::new()),
        }
    }

    pub fn request_count(&self) -> usize {
        self.requests.lock().map(|r| r.len()).unwrap_or(0)
    }

    pub fn last_messages(&self) -> Vec<Message> {
        self.requests
            .lock()
            .ok()
            .and_then(|r| r.last().map(|req| req.messages.clone()))
            .unwrap_or_default()
    }
}

impl Completer for ScriptedCompleter {
    fn complete<'a>(&'a self, req: CompletionRequest) -> CompletionFuture<'a> {
        Box::pin(async move {
            if let Ok(mut requests) = self.requests.lock() {
                requests.push(req);
            }
            let next = self.responses.lock().ok().and_then(|mut q| q.pop_front());
            next.ok_or_else(|| AgentError::Provider {
                status: 0,
                body: "脚本已耗尽".into(),
            })
        })
    }
}

/// 可在 `complete` 内执行副作用的脚本化 provider（测试取消 / 超时用）。
pub struct HookedCompleter {
    responses: std::sync::Mutex<std::collections::VecDeque<CompletionResponse>>,
    requests: std::sync::Mutex<Vec<CompletionRequest>>,
    hook: std::sync::Mutex<Option<Box<dyn Fn() + Send + Sync>>>,
}

impl HookedCompleter {
    pub fn new(responses: Vec<CompletionResponse>) -> Self {
        Self {
            responses: std::sync::Mutex::new(responses.into()),
            requests: std::sync::Mutex::new(Vec::new()),
            hook: std::sync::Mutex::new(None),
        }
    }

    pub fn on_complete(&self, hook: impl Fn() + Send + Sync + 'static) {
        if let Ok(mut slot) = self.hook.lock() {
            *slot = Some(Box::new(hook));
        }
    }

    pub fn tool_call_count(&self) -> usize {
        self.requests
            .lock()
            .map(|r| {
                r.iter()
                    .map(|req| {
                        req.messages
                            .iter()
                            .filter(|m| m.role == "assistant")
                            .filter_map(|m| m.tool_calls.as_ref().map(|c| c.len()))
                            .sum::<usize>()
                    })
                    .sum()
            })
            .unwrap_or(0)
    }

    pub fn last_messages(&self) -> Vec<Message> {
        self.requests
            .lock()
            .ok()
            .and_then(|r| r.last().map(|req| req.messages.clone()))
            .unwrap_or_default()
    }
}

impl Completer for HookedCompleter {
    fn complete<'a>(&'a self, req: CompletionRequest) -> CompletionFuture<'a> {
        Box::pin(async move {
            if let Ok(mut requests) = self.requests.lock() {
                requests.push(req);
            }
            if let Ok(hook) = self.hook.lock() {
                if let Some(hook) = hook.as_ref() {
                    hook();
                }
            }
            let next = self.responses.lock().ok().and_then(|mut q| q.pop_front());
            next.ok_or_else(|| AgentError::Provider {
                status: 0,
                body: "脚本已耗尽".into(),
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    fn temp_base(tag: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("biaoyue_agent_{tag}_"))
            .tempdir()
            .expect("create temp dir")
    }

    fn user_path(base: &Path) -> PathBuf {
        base.join("user").join("settings.json")
    }

    fn read_user(base: &Path) -> String {
        std::fs::read_to_string(user_path(base)).unwrap()
    }

    fn tool_call(id: &str, name: &str, args: Value) -> CompletionResponse {
        CompletionResponse {
            content: None,
            tool_calls: vec![ToolCall {
                id: id.into(),
                name: name.into(),
                arguments: args,
            }],
        }
    }

    fn text(content: &str) -> CompletionResponse {
        CompletionResponse {
            content: Some(content.into()),
            tool_calls: Vec::new(),
        }
    }

    #[tokio::test]
    async fn two_turn_loop_runs_tool_then_returns_text() {
        let dir = temp_base("two_turn");
        let base = dir.path();
        let completer = ScriptedCompleter::new(vec![
            tool_call("c1", "read_config", json!({})),
            text("当前主题是 system"),
        ]);

        let reply = run_loop(&completer, base, vec![Message::user("配置是什么？")])
            .await
            .unwrap();

        assert_eq!(reply.text, "当前主题是 system");
        assert_eq!(reply.turns, 2);
        assert_eq!(
            reply
                .tool_calls
                .iter()
                .map(|c| c.name.as_str())
                .collect::<Vec<_>>(),
            vec!["read_config"]
        );
        assert_eq!(reply.tool_calls[0].args_summary, "{}");
        assert!(!reply.tool_calls[0].truncated);
        assert_eq!(reply.turn_id, reply.turn_id.clone());
        assert!(!reply.turn_id.is_empty());
        assert!(reply.citations.is_empty());
        assert!(reply.warnings.iter().any(|w| w.contains("no-citation")));

        let messages = completer.last_messages();
        let tool_msg = messages
            .iter()
            .find(|m| m.role == "tool")
            .expect("应回灌 tool 消息");
        assert_eq!(tool_msg.tool_call_id.as_deref(), Some("c1"));
        let content = tool_msg.content.clone().unwrap();
        assert!(content.contains("\"ok\":true"), "got {content}");
        assert!(content.contains("\"theme\":\"system\""), "got {content}");
    }

    fn test_source_ref() -> crate::document_service::SourceRef {
        crate::document_service::SourceRef {
            source_id: "local-doc".into(),
            doc_key: "doc:/tmp/a.md".into(),
            kind: "markdown".into(),
            title: "甲笔记".into(),
            locator: crate::document_service::SourceLocator {
                unit_id: Some("md:0".into()),
                ..Default::default()
            },
            quote: "摘录".into(),
            revision: "r1".into(),
            captured_at: "2026-01-01T00:00:00.000Z".into(),
        }
    }

    fn test_evidence_unit(id: &str) -> crate::evidence::EvidenceUnit {
        crate::evidence::EvidenceUnit {
            evidence_id: id.into(),
            source_ref: test_source_ref(),
            unit_kind: crate::evidence::UnitKind::Paragraph,
            text: "证据正文".into(),
            score: 1.0,
            gaps: vec![],
        }
    }

    #[test]
    fn agent_reply_键集严格六键_camel_case() {
        let reply = AgentReply {
            text: "结论".into(),
            turns: 2,
            tool_calls: vec![ToolCallSummary {
                name: "read_config".into(),
                args_summary: "{}".into(),
                duration_ms: 3,
                result_bytes: 10,
                truncated: false,
            }],
            citations: vec![Citation {
                evidence_id: "ev-1".into(),
                source_ref: test_source_ref(),
            }],
            warnings: vec![],
            turn_id: "turn-1".into(),
        };
        let v = serde_json::to_value(&reply).unwrap();
        let mut keys: Vec<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            vec![
                "citations",
                "text",
                "toolCalls",
                "turnId",
                "turns",
                "warnings"
            ]
        );
        let tc = v["toolCalls"][0].as_object().unwrap();
        let mut tc_keys: Vec<&str> = tc.keys().map(String::as_str).collect();
        tc_keys.sort_unstable();
        assert_eq!(
            tc_keys,
            vec![
                "argsSummary",
                "durationMs",
                "name",
                "resultBytes",
                "truncated"
            ]
        );
        assert_eq!(v["citations"][0]["evidenceId"], json!("ev-1"));
        assert!(v["citations"][0]["sourceRef"].is_object());
    }

    #[tokio::test]
    async fn 合法引用进入_citations_并保留文本占位() {
        let dir = temp_base("legal_citation");
        let completer = ScriptedCompleter::new(vec![text("结论 [[ev:ev-1]]")]);
        let options = LoopOptions {
            turn_id: Some("turn-c1".into()),
            evidence: vec![test_evidence_unit("ev-1")],
            ..LoopOptions::default()
        };
        let reply = run_loop_with_options(
            &completer,
            dir.path(),
            vec![Message::user("问题")],
            4,
            options,
        )
        .await
        .unwrap();
        assert_eq!(reply.text, "结论 [[ev:ev-1]]");
        assert_eq!(reply.citations.len(), 1);
        assert_eq!(reply.citations[0].evidence_id, "ev-1");
        assert_eq!(reply.citations[0].source_ref.title, "甲笔记");
        assert!(reply.warnings.is_empty());
        assert_eq!(reply.turn_id, "turn-c1");
    }

    #[tokio::test]
    async fn 非法引用剥离并告警() {
        let dir = temp_base("illegal_citation");
        let completer = ScriptedCompleter::new(vec![text("结论 [[ev:ev-9]]")]);
        let options = LoopOptions {
            evidence: vec![test_evidence_unit("ev-1")],
            ..LoopOptions::default()
        };
        let reply = run_loop_with_options(
            &completer,
            dir.path(),
            vec![Message::user("问题")],
            4,
            options,
        )
        .await
        .unwrap();
        assert_eq!(reply.citations.len(), 0);
        assert!(
            !reply.text.contains("[[ev:"),
            "残留非法引用: {}",
            reply.text
        );
        assert!(!reply.text.contains("ev-9"));
        assert!(reply.warnings.iter().any(|w| w.contains("ev-9")));
        assert!(reply.text.contains("结论"));
    }

    #[tokio::test]
    async fn 无合法引用结论记告警不阻断() {
        let dir = temp_base("no_citation");
        let completer = ScriptedCompleter::new(vec![text("这是结论。")]);
        let options = LoopOptions {
            evidence: vec![test_evidence_unit("ev-1")],
            ..LoopOptions::default()
        };
        let reply = run_loop_with_options(
            &completer,
            dir.path(),
            vec![Message::user("问题")],
            4,
            options,
        )
        .await
        .unwrap();
        assert_eq!(reply.text, "这是结论。");
        assert!(reply.citations.is_empty());
        assert!(reply.warnings.iter().any(|w| w.contains("no-citation")));
    }

    #[test]
    fn 工具结果证据进入白名单() {
        let mut wl = Vec::new();
        let raw = json!({
            "ok": true,
            "result": {
                "units": [
                    { "evidenceId": "ev-7", "sourceRef": test_source_ref(), "unitKind": "paragraph", "text": "甲", "score": 1.0, "gaps": [] }
                ]
            }
        })
        .to_string();
        collect_evidence_from_tool_result(&raw, &mut wl);
        assert!(wl.iter().any(|(id, _)| id == "ev-7"));
        let (text, citations, warnings) = parse_citations("答 [[ev:ev-7]]", &wl);
        assert_eq!(citations.len(), 1);
        assert_eq!(citations[0].evidence_id, "ev-7");
        assert!(text.contains("[[ev:ev-7]]"));
        assert!(warnings.is_empty());
    }

    #[tokio::test]
    async fn loop_stops_at_turn_limit() {
        let dir = temp_base("limit");
        let base = dir.path();
        let responses = (0..MAX_TURNS)
            .map(|i| tool_call(&format!("c{i}"), "list_snapshots", json!({})))
            .collect();
        let completer = ScriptedCompleter::new(responses);

        let err = run_loop(&completer, base, vec![Message::user("循环")])
            .await
            .unwrap_err();

        assert!(
            matches!(err, AgentError::TurnLimit { turns } if turns == MAX_TURNS),
            "got {err:?}"
        );
        assert_eq!(completer.request_count(), MAX_TURNS, "不应发起第 9 轮");
    }

    #[tokio::test]
    async fn invalid_patch_is_rejected_without_writing() {
        let dir = temp_base("bad_patch");
        let base = dir.path();
        std::fs::create_dir_all(user_path(base).parent().unwrap()).unwrap();
        std::fs::write(user_path(base), r#"{"theme":"light"}"#).unwrap();
        let before = read_user(base);

        let completer = ScriptedCompleter::new(vec![
            tool_call(
                "c1",
                "patch_config",
                json!({ "patch": { "fontSize": 200 } }),
            ),
            text("改不了"),
        ]);
        let reply = run_loop(&completer, base, vec![Message::user("字号调到 200")])
            .await
            .unwrap();

        assert_eq!(reply.text, "改不了");
        assert_eq!(read_user(base), before, "非法补丁不应落盘");
        let tool_msg = completer
            .last_messages()
            .into_iter()
            .find(|m| m.role == "tool")
            .expect("应有 tool 消息");
        let content = tool_msg.content.unwrap();
        assert!(content.contains("\"ok\":false"), "got {content}");
        assert!(content.contains("fontSize"), "got {content}");
    }

    #[tokio::test]
    async fn valid_patch_updates_user_layer_and_snapshots() {
        let dir = temp_base("good_patch");
        let base = dir.path();
        std::fs::create_dir_all(user_path(base).parent().unwrap()).unwrap();
        std::fs::write(user_path(base), r#"{"theme":"light"}"#).unwrap();

        let completer = ScriptedCompleter::new(vec![
            tool_call(
                "c1",
                "patch_config",
                json!({ "patch": { "theme": "dark" } }),
            ),
            tool_call("c2", "list_snapshots", json!({})),
            text("已改为深色"),
        ]);
        let reply = run_loop(&completer, base, vec![Message::user("切深色")])
            .await
            .unwrap();

        assert_eq!(reply.text, "已改为深色");
        assert!(read_user(base).contains("\"dark\""), "{}", read_user(base));
        assert_eq!(load_config_at(base).unwrap().theme.as_deref(), Some("dark"));

        let snapshots = list_snapshots(base).unwrap();
        assert_eq!(snapshots.len(), 1, "写入前应产生一份快照: {snapshots:?}");
        let snapshot = std::fs::read_to_string(base.join("snapshots").join(&snapshots[0])).unwrap();
        assert!(snapshot.contains("\"light\""), "快照应是旧值: {snapshot}");

        let tool_msgs: Vec<String> = completer
            .last_messages()
            .into_iter()
            .filter(|m| m.role == "tool")
            .filter_map(|m| m.content)
            .collect();
        assert_eq!(tool_msgs.len(), 2);
        assert!(tool_msgs[1].contains(&snapshots[0]), "got {}", tool_msgs[1]);
    }

    #[test]
    fn read_config_matches_effective_config() {
        let dir = temp_base("read");
        let base = dir.path();
        std::fs::create_dir_all(user_path(base).parent().unwrap()).unwrap();
        std::fs::write(user_path(base), r#"{"theme":"warm","fontSize":19.0}"#).unwrap();

        let raw = dispatch_tool(base, "read_config", &json!({})).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        let expected = serde_json::to_value(load_config_at(base).unwrap()).unwrap();

        assert_eq!(parsed["ok"], json!(true));
        assert_eq!(parsed["result"], expected);
        assert_eq!(parsed["result"]["theme"], json!("warm"));
        assert_eq!(parsed["result"]["fontSize"], json!(19.0));
    }

    #[test]
    fn unknown_tool_returns_structured_error() {
        let dir = temp_base("unknown");
        let raw = dispatch_tool(dir.path(), "rm_rf", &json!({})).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false));
        assert_eq!(parsed["error"]["kind"], json!("tool"));
    }

    #[test]
    fn tool_schemas_cover_eleven_tools() {
        let names: Vec<String> = tool_schemas()
            .iter()
            .map(|s| s["function"]["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(
            names,
            vec![
                "read_config",
                "patch_config",
                "list_snapshots",
                "restore_surface_snapshot",
                "read_data_surface",
                "list_data_surfaces",
                "patch_data_surface",
                "doc_outline",
                "doc_read_units",
                "suggestion_create",
                "suggestion_list",
            ]
        );
    }

    #[test]
    fn 新工具_schema_不含_path_属性() {
        assert!(
            new_tool_schemas_have_no_path(),
            "doc_outline / doc_read_units / suggestion_create / suggestion_list 的 schema 不得含 path 属性"
        );
    }

    #[test]
    fn doc_工具传_path_被拒且零读取() {
        let dir = temp_base("doc_path_reject");
        let raw = dispatch_tool(
            dir.path(),
            "doc_read_units",
            &json!({ "handleId": "doc-missing", "path": "/tmp/secret.md" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("validation"));
        assert!(raw.contains("路径"), "got {raw}");

        let raw = dispatch_tool(
            dir.path(),
            "doc_outline",
            &json!({ "handleId": "doc-missing", "path": "/tmp/secret.md" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false));
        assert_eq!(parsed["error"]["kind"], json!("validation"));
    }

    #[test]
    fn doc_工具缺_handleId_被拒() {
        let dir = temp_base("doc_no_handle");
        let raw = dispatch_tool(dir.path(), "doc_outline", &json!({})).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false));
        assert_eq!(parsed["error"]["kind"], json!("validation"));
        assert!(raw.contains("handleId"), "got {raw}");
    }

    #[test]
    fn workspace_search_未启用_未知工具错误且零搜索() {
        let dir = temp_base("search_off");
        let raw = dispatch_tool(dir.path(), "workspace_search", &json!({ "q": "x" })).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("tool"));
        assert!(raw.contains("未知工具"), "got {raw}");

        let raw = dispatch_tool(dir.path(), "table_query", &json!({})).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false));
        assert_eq!(parsed["error"]["kind"], json!("tool"));
    }

    #[test]
    fn suggestion_create_markdown_落盘且_list_可见() {
        let _reg_guard = crate::document_service::registry_test_lock();
        crate::document_service::reset_registry_for_test();
        let dir = temp_base("sug-md");
        let file = dir.path().join("doc.md");
        std::fs::write(&file, "# 标题\n\n正文段落。\n").unwrap();
        let handle = crate::document_service::issue_handle(&file, None).unwrap();
        let raw = dispatch_tool(
            dir.path(),
            "suggestion_create",
            &json!({
                "handleId": handle.id,
                "turnId": "turn-md",
                "beforeText": "正文段落。",
                "afterText": "修改后的正文。"
            }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert_eq!(parsed["result"]["status"], json!("pending"));
        assert!(dir
            .path()
            .join("user-state/suggestions/turn-md.json")
            .exists());
        assert!(!dir.path().join("index").exists());
        let raw = dispatch_tool(dir.path(), "suggestion_list", &json!({})).unwrap();
        let listed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(listed["ok"], json!(true), "got {raw}");
        assert_eq!(listed["result"]["suggestions"].as_array().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(dir.path());
    }

    #[test]
    fn suggestion_create_非_markdown_返回_suggestion_markdown_only_且零文件() {
        let _reg_guard = crate::document_service::registry_test_lock();
        crate::document_service::reset_registry_for_test();
        let dir = temp_base("sug-docx");
        let file = dir.path().join("doc.docx");
        std::fs::write(&file, b"PK\x03\x04not-docx").unwrap();
        let handle = crate::document_service::issue_handle(&file, None).unwrap();
        let before = std::fs::read_dir(dir.path()).unwrap().count();
        let raw = dispatch_tool(
            dir.path(),
            "suggestion_create",
            &json!({ "handleId": handle.id, "turnId": "turn-docx", "beforeText": "a", "afterText": "b" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("suggestion_markdown_only"));
        assert!(!dir
            .path()
            .join("user-state/suggestions/turn-docx.json")
            .exists());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), before);
        let _ = std::fs::remove_dir_all(dir.path());
    }

    #[test]
    fn list_data_surfaces_返回十一面与全部元数据字段() {
        let dir = temp_base("list_surfaces");
        let raw = dispatch_tool(dir.path(), "list_data_surfaces", &json!({})).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let arr = parsed["result"].as_array().expect("result 应为数组");
        assert_eq!(arr.len(), 11);
        for item in arr {
            for key in [
                "id",
                "path",
                "shape",
                "merge",
                "unknownPolicy",
                "reload",
                "defaultSource",
                "snapshot",
                "writable",
                "schemaVersion",
                "example",
            ] {
                assert!(item.get(key).is_some(), "缺字段 {key}: {item}");
            }
            assert!(!item["example"].as_str().unwrap().is_empty());
        }
    }

    #[test]
    fn list_data_surfaces_未知id报错() {
        let dir = temp_base("list_surfaces_bad");
        let raw = dispatch_tool(
            dir.path(),
            "list_data_surfaces",
            &json!({ "id": "not-a-surface" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false));
        assert!(raw.contains("数据面未登记"), "got {raw}");
    }

    #[test]
    fn read_data_surface_returns_three_sections() {
        let dir = temp_base("read_surface");
        let base = dir.path();
        let raw =
            dispatch_tool(base, "read_data_surface", &json!({ "id": "html-toolbar" })).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let result = &parsed["result"];
        // A-6.1：恰含 effective / defaults / warnings 三段
        let obj = result.as_object().expect("result 应为对象");
        let mut keys: Vec<&str> = obj.keys().map(|s| s.as_str()).collect();
        keys.sort();
        assert_eq!(keys, vec!["defaults", "effective", "warnings"]);
        assert_eq!(result["effective"].as_array().unwrap().len(), 12);
        assert_eq!(result["defaults"].as_array().unwrap().len(), 12);
        assert!(result["warnings"].as_array().unwrap().is_empty());
    }

    #[test]
    fn patch_data_surface_updates_override_and_snapshots() {
        let dir = temp_base("patch_surface");
        let base = dir.path();
        std::fs::create_dir_all(user_path(base).parent().unwrap()).unwrap();
        std::fs::write(user_path(base), r#"{"theme":"light"}"#).unwrap();
        let defaults_path = base
            .join("defaults")
            .join("surfaces")
            .join("html-toolbar.json");
        let before_defaults = {
            // 先触发物化，拿到默认文件字节
            let _ = crate::surfaces::materialize(
                crate::surfaces::find_surface("html-toolbar").unwrap(),
                base,
            );
            std::fs::read(&defaults_path).unwrap()
        };
        let before_snapshots = list_snapshots(base).unwrap();

        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "html-toolbar", "patch": { "items": ["format-bold", "format-italic"] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        let ids: Vec<&str> = effective
            .iter()
            .map(|v| v["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, vec!["format-bold", "format-italic"]);

        // A-6.2：写前产生快照
        let after_snapshots = list_snapshots(base).unwrap();
        assert_eq!(
            after_snapshots.len(),
            before_snapshots.len() + 1,
            "patch 前应产生一份快照"
        );

        // A-6.4：defaults 物化文件逐字节不变
        let after_defaults = std::fs::read(&defaults_path).unwrap();
        assert_eq!(
            before_defaults, after_defaults,
            "AI 不得触碰 defaults 物化文件"
        );
    }

    #[test]
    fn patch_data_surface_menus_writes_override_file() {
        let dir = temp_base("patch_menus");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "menus", "patch": { "items": [ {"id":"pane-source","label":"查看源码"}, {"id":"pane-new-file"} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let pane_ids: Vec<&str> = parsed["result"]["effective"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|v| v["group"] == json!("pane-header"))
            .map(|v| v["id"].as_str().unwrap())
            .collect();
        assert_eq!(pane_ids, vec!["pane-source", "pane-new-file"]);
        let override_path = base.join("user").join("menus.json");
        let written = std::fs::read_to_string(&override_path).unwrap();
        let value: Value = serde_json::from_str(&written).unwrap();
        let items: Vec<&str> = value["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["id"].as_str().unwrap())
            .collect();
        assert_eq!(items, vec!["pane-source", "pane-new-file"]);
    }

    // ── #1555：menus 补丁按组并入已存储覆盖（补丁只定义被改的组）──────

    fn menus_override_groups(base: &Path) -> Vec<String> {
        let raw = std::fs::read_to_string(base.join("user").join("menus.json")).unwrap();
        let value: Value = serde_json::from_str(&raw).unwrap();
        let mut groups: Vec<String> = value["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|item| item["group"].as_str().map(str::to_string))
            .collect();
        groups.sort();
        groups.dedup();
        groups
    }

    #[test]
    fn patch_data_surface_menus_单组补丁只写该组() {
        let dir = temp_base("patch_menus_group_one");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "menus", "patch": { "items": [ {"id":"pane-source","label":"查看源码"}, {"id":"pane-new-file"} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        // 有效集合：格头组两项 + 其余组默认（12+4+4+6+6=32）
        assert_eq!(parsed["result"]["effective"].as_array().unwrap().len(), 34);
        // 覆盖文件只含被补丁的组
        assert_eq!(menus_override_groups(base), vec!["pane-header".to_string()]);
        let written: Value = serde_json::from_str(
            &std::fs::read_to_string(base.join("user").join("menus.json")).unwrap(),
        )
        .unwrap();
        let ids: Vec<&str> = written["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, vec!["pane-source", "pane-new-file"]);
    }

    #[test]
    fn patch_data_surface_menus_第二组补丁并入且不覆盖前组() {
        let dir = temp_base("patch_menus_group_two");
        let base = dir.path();
        let first = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "menus", "patch": { "items": [ {"id":"pane-source","label":"查看源码"} ] } }),
        )
        .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&first).unwrap()["ok"],
            json!(true)
        );
        let second = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "menus", "patch": { "items": [ {"id":"preview-copy-path","label":"拷贝路径"} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&second).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {second}");
        // 覆盖文件含两组，前组未被后补丁清空
        assert_eq!(
            menus_override_groups(base),
            vec!["pane-header".to_string(), "preview-context".to_string()]
        );
        let written: Value = serde_json::from_str(
            &std::fs::read_to_string(base.join("user").join("menus.json")).unwrap(),
        )
        .unwrap();
        let ids: Vec<&str> = written["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, vec!["pane-source", "preview-copy-path"]);
        // 前组改名仍在有效集合
        let labels: Vec<&str> = parsed["result"]["effective"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|i| i["id"] == json!("pane-source"))
            .map(|i| i["label"].as_str().unwrap())
            .collect();
        assert_eq!(labels, vec!["查看源码"]);
    }

    #[test]
    fn patch_data_surface_menus_同组重复补丁幂等() {
        let dir = temp_base("patch_menus_group_idem");
        let base = dir.path();
        let patch = json!({ "id": "menus", "patch": { "items": [ {"id":"pane-source","label":"查看源码"} ] } });
        dispatch_tool(base, "patch_data_surface", &patch).unwrap();
        let after_first = std::fs::read_to_string(base.join("user").join("menus.json")).unwrap();
        dispatch_tool(base, "patch_data_surface", &patch).unwrap();
        let after_second = std::fs::read_to_string(base.join("user").join("menus.json")).unwrap();
        assert_eq!(
            after_first, after_second,
            "同组同内容重复补丁应幂等（字节一致）"
        );
    }

    #[test]
    fn patch_data_surface_menus_rejects_unknown_id_without_write() {
        let dir = temp_base("patch_menus_bad");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "menus", "patch": { "items": [ {"id":"nope","label":"无此项","icon":"file","group":"pane-header","action":"no-such-action","order":1,"enabled":true} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert!(
            parsed["error"]["message"]
                .as_str()
                .unwrap()
                .contains("nope"),
            "got {raw}"
        );
        assert!(
            !base.join("user").join("menus.json").exists(),
            "未知动作不应落盘"
        );
    }

    #[test]
    fn read_data_surface_rejects_unregistered_id_without_write() {
        let dir = temp_base("read_bad_surface");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "read_data_surface",
            &json!({ "id": "not-registered" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert!(
            parsed["error"]["message"]
                .as_str()
                .unwrap()
                .contains("未登记"),
            "got {raw}"
        );
        assert!(!user_path(base).exists(), "未登记 id 不应产生任何写入");
    }

    // ── #1579：reader-presets 的 AI 通路（注册表驱动，无需新工具）──────

    #[test]
    fn patch_data_surface_reader_presets_改字号落盘且默认文件不变() {
        let dir = temp_base("patch_presets");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "reader-presets", "patch": { "items": [ {"id":"wide","fontSize":21} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        let wide = effective
            .iter()
            .find(|i| i["id"] == json!("wide"))
            .expect("wide 必在有效集合");
        assert_eq!(wide["fontSize"], json!(21));
        // 仅写局部项时其余字段与其余两套保留默认
        assert_eq!(wide["width"], json!(1280));
        assert_eq!(wide["skin"], json!("paper"));
        assert_eq!(effective.len(), 3);
        let written: Value = serde_json::from_str(
            &std::fs::read_to_string(base.join("user").join("reader-presets.json")).unwrap(),
        )
        .unwrap();
        let written_wide = written["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == json!("wide"))
            .unwrap();
        assert_eq!(written_wide["fontSize"], json!(21));
        assert_eq!(
            written["items"].as_array().unwrap().len(),
            3,
            "其余两套不应被清空"
        );
        // 默认层不被改写
        let read_back: Value = serde_json::from_str(
            &dispatch_tool(
                base,
                "read_data_surface",
                &json!({ "id": "reader-presets" }),
            )
            .unwrap(),
        )
        .unwrap();
        let defaults = read_back["result"]["defaults"].as_array().unwrap();
        let default_wide = defaults.iter().find(|i| i["id"] == json!("wide")).unwrap();
        assert_eq!(
            default_wide["fontSize"],
            json!(19),
            "默认文件字节不应被改写"
        );
    }

    #[test]
    fn patch_data_surface_reader_presets_items_null_恢复默认并可回滚() {
        let dir = temp_base("patch_presets_reset");
        let base = dir.path();
        dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "reader-presets", "patch": { "items": [ {"id":"wide","fontSize":21} ] } }),
        )
        .unwrap();
        let override_path = base.join("user").join("reader-presets.json");
        assert!(override_path.exists());

        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "reader-presets", "patch": { "items": null } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert!(!override_path.exists(), "重置后覆盖文件应删除");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        assert_eq!(effective.len(), 3);
        let wide = effective.iter().find(|i| i["id"] == json!("wide")).unwrap();
        assert_eq!(wide["fontSize"], json!(19), "重置后不应残留旧值");

        // 回滚到重置前（fontSize 21）
        let back = dispatch_tool(
            base,
            "restore_surface_snapshot",
            &json!({ "id": "reader-presets" }),
        )
        .unwrap();
        let back_parsed: Value = serde_json::from_str(&back).unwrap();
        assert_eq!(back_parsed["ok"], json!(true), "got {back}");
        let read_back: Value = serde_json::from_str(
            &dispatch_tool(
                base,
                "read_data_surface",
                &json!({ "id": "reader-presets" }),
            )
            .unwrap(),
        )
        .unwrap();
        let wide = read_back["result"]["effective"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == json!("wide"))
            .unwrap();
        assert_eq!(wide["fontSize"], json!(21), "回滚应恢复写入前的覆盖值");
    }

    #[test]
    fn read_data_surface_underline_styles_返回八条默认() {
        let dir = temp_base("read_underline");
        let raw = dispatch_tool(
            dir.path(),
            "read_data_surface",
            &json!({ "id": "underline-styles" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert_eq!(parsed["result"]["effective"].as_array().unwrap().len(), 8);
        assert_eq!(parsed["result"]["defaults"].as_array().unwrap().len(), 8);
        assert!(parsed["result"]["warnings"].as_array().unwrap().is_empty());
    }

    #[test]
    fn patch_data_surface_underline_styles_改名落盘且按id并入() {
        let dir = temp_base("patch_underline");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "underline-styles", "patch": { "items": [ {"id":"wavy","label":"水波"} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        assert_eq!(effective.len(), 8, "按 id 并入，未列出项保留");
        let wavy = effective.iter().find(|i| i["id"] == json!("wavy")).unwrap();
        assert_eq!(wavy["label"], json!("水波"));
        assert_eq!(wavy["color"], json!(""), "未覆盖字段保持默认");
        let override_path = base.join("user").join("underline-styles.json");
        assert!(override_path.exists());
    }

    #[test]
    fn patch_data_surface_underline_styles_非法项拒绝且零写入() {
        let dir = temp_base("patch_underline_bad");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "underline-styles", "patch": { "items": [ {"id":"x","label":"X","style":"rainbow"} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "未知 style 应拒绝: {raw}");
        assert!(!base.join("user").join("underline-styles.json").exists());
    }

    #[test]
    fn patch_data_surface_underline_styles_items_null_恢复默认并可回滚() {
        let dir = temp_base("patch_underline_reset");
        let base = dir.path();
        dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "underline-styles", "patch": { "items": [ {"id":"wavy","label":"水波"} ] } }),
        )
        .unwrap();
        let override_path = base.join("user").join("underline-styles.json");
        assert!(override_path.exists());

        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "underline-styles", "patch": { "items": null } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert!(!override_path.exists(), "重置后覆盖文件应删除");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        assert_eq!(effective.len(), 8);
        let wavy = effective.iter().find(|i| i["id"] == json!("wavy")).unwrap();
        assert_eq!(wavy["label"], json!("波浪"), "重置后回落默认 label");

        let back = dispatch_tool(
            base,
            "restore_surface_snapshot",
            &json!({ "id": "underline-styles" }),
        )
        .unwrap();
        let back_parsed: Value = serde_json::from_str(&back).unwrap();
        assert_eq!(back_parsed["ok"], json!(true), "got {back}");
        let read_back: Value = serde_json::from_str(
            &dispatch_tool(
                base,
                "read_data_surface",
                &json!({ "id": "underline-styles" }),
            )
            .unwrap(),
        )
        .unwrap();
        let wavy = read_back["result"]["effective"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == json!("wavy"))
            .unwrap();
        assert_eq!(wavy["label"], json!("水波"), "回滚应恢复写入前的覆盖值");
    }

    #[test]
    fn patch_data_surface_festival_calendar_按id并入且可回滚() {
        let dir = temp_base("patch_festival");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "festival-calendar", "patch": { "items": [ {"id":"lantern-festival","label":"元宵"} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        assert_eq!(effective.len(), 5, "按 id 并入，未列出项保留");
        let lantern = effective
            .iter()
            .find(|i| i["id"] == json!("lantern-festival"))
            .unwrap();
        assert_eq!(lantern["label"], json!("元宵"));
        assert_eq!(lantern["calendar"], json!("lunar"), "未覆盖字段保持默认");

        // 再写一次（此次写前覆盖已存在，会拍下「改名后」状态的快照）。
        dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "festival-calendar", "patch": { "items": [ {"id":"new-year-solar","label":"元旦"} ] } }),
        )
        .unwrap();

        let back = dispatch_tool(
            base,
            "restore_surface_snapshot",
            &json!({ "id": "festival-calendar" }),
        )
        .unwrap();
        let back_parsed: Value = serde_json::from_str(&back).unwrap();
        assert_eq!(back_parsed["ok"], json!(true), "got {back}");
        let read_back: Value = serde_json::from_str(
            &dispatch_tool(
                base,
                "read_data_surface",
                &json!({ "id": "festival-calendar" }),
            )
            .unwrap(),
        )
        .unwrap();
        let lantern = read_back["result"]["effective"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == json!("lantern-festival"))
            .unwrap();
        assert_eq!(
            lantern["label"],
            json!("元宵"),
            "回滚应恢复写前的覆盖值（改名后状态）"
        );
    }

    #[test]
    fn patch_data_surface_festival_calendar_非法calendar拒绝且零写入() {
        let dir = temp_base("patch_festival_bad");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "festival-calendar", "patch": { "items": [ {"id":"x","label":"X","calendar":"gregorian","month":1,"day":1,"themeId":"t"} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "未知 calendar 应拒绝: {raw}");
        assert!(!base.join("user").join("festival-calendar.json").exists());
    }

    // ── #1611：paneMode / paneScale 的 AI 通路锁定（patch_config）──────
    #[test]
    fn patch_config_pane_preset_keys_persist_and_snapshot_fidelity() {
        let dir = temp_base("patch_preset_keys");
        let base = dir.path();
        let user_file = base.join("user").join("settings.json");
        std::fs::create_dir_all(user_file.parent().unwrap()).unwrap();
        std::fs::write(&user_file, r#"{"theme":"light"}"#).unwrap();
        let before = std::fs::read(&user_file).unwrap();

        // 第一次 patch：paneMode 生效，且写前 user 字节进最新快照（可回滚）。
        let raw = dispatch_tool(
            base,
            "patch_config",
            &json!({ "patch": { "paneMode": "hardcore" } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let names = list_snapshots(base).unwrap();
        let newest = names.last().expect("patch 后应产生快照");
        let snap_bytes = std::fs::read(base.join("snapshots").join(newest)).unwrap();
        assert_eq!(snap_bytes, before, "最新快照必须是写前 user 字节");

        // 第二次 patch：paneScale 生效，两次均落盘。
        let raw = dispatch_tool(
            base,
            "patch_config",
            &json!({ "patch": { "paneScale": "large" } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let written: Value =
            serde_json::from_str(&std::fs::read_to_string(&user_file).unwrap()).unwrap();
        assert_eq!(written["paneMode"], json!("hardcore"));
        assert_eq!(written["paneScale"], json!("large"));

        // 有效配置读回一致。
        let raw = dispatch_tool(base, "read_config", &json!({})).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["result"]["paneMode"], json!("hardcore"));
        assert_eq!(parsed["result"]["paneScale"], json!("large"));
    }

    #[test]
    fn patch_config_unknown_pane_scale_rejected_without_write() {
        let dir = temp_base("patch_preset_keys_bad");
        let base = dir.path();
        let user_file = base.join("user").join("settings.json");
        std::fs::create_dir_all(user_file.parent().unwrap()).unwrap();
        std::fs::write(&user_file, r#"{"theme":"light"}"#).unwrap();
        let before = std::fs::read(&user_file).unwrap();

        let raw = dispatch_tool(
            base,
            "patch_config",
            &json!({ "patch": { "paneScale": "huge" } }),
        )
        .unwrap();
        assert!(raw.contains("\"ok\":false"), "got {raw}");
        assert!(raw.contains("paneScale"), "错误应指明键名: {raw}");
        assert_eq!(
            std::fs::read(&user_file).unwrap(),
            before,
            "拒绝后 user 层必须零写盘"
        );
    }

    #[test]
    fn patch_data_surface_reader_presets_越界字号拒绝且零写入() {
        let dir = temp_base("patch_presets_bounds");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "reader-presets", "patch": { "items": [ {"id":"wide","fontSize":120} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "越界应拒绝: {raw}");
        assert!(
            !base.join("user").join("reader-presets.json").exists(),
            "拒绝时不得产生任何写入"
        );
        let bad = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "nope", "patch": {} }),
        )
        .unwrap();
        assert!(bad.contains("reader-presets"), "got {bad}");
        assert!(bad.contains("keybindings"), "got {bad}");
    }

    // ── #1624：care-scale 的 AI 通路（注册表驱动）────────────────────

    #[test]
    fn patch_data_surface_care_scale_改倍率落盘且默认文件不变() {
        let dir = temp_base("patch_care_scale");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "care-scale", "patch": { "items": [ {"id":"large","scale":1.35} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        let large = effective
            .iter()
            .find(|i| i["id"] == json!("large"))
            .expect("large 必在有效集合");
        assert_eq!(large["scale"], json!(1.35));
        assert_eq!(large["label"], json!("大"), "未写字段保留默认");
        assert_eq!(effective.len(), 4, "只改一档不清空其余三档");
        let written: Value = serde_json::from_str(
            &std::fs::read_to_string(base.join("user").join("care-scale.json")).unwrap(),
        )
        .unwrap();
        let written_large = written["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == json!("large"))
            .unwrap();
        assert_eq!(written_large["scale"], json!(1.35));
        assert_eq!(written["items"].as_array().unwrap().len(), 4);
        let read_back: Value = serde_json::from_str(
            &dispatch_tool(base, "read_data_surface", &json!({ "id": "care-scale" })).unwrap(),
        )
        .unwrap();
        let defaults = read_back["result"]["defaults"].as_array().unwrap();
        let default_large = defaults.iter().find(|i| i["id"] == json!("large")).unwrap();
        assert_eq!(default_large["scale"], json!(1.2), "默认文件字节不应被改写");
    }

    #[test]
    fn patch_data_surface_care_scale_步长归整写回() {
        let dir = temp_base("patch_care_scale_step");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "care-scale", "patch": { "items": [ {"id":"large","scale":1.32} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        let large = effective
            .iter()
            .find(|i| i["id"] == json!("large"))
            .unwrap();
        assert_eq!(large["scale"], json!(1.3), "1.32 → 最近步长 1.30");
    }

    #[test]
    fn patch_data_surface_care_scale_items_null_恢复默认并可回滚() {
        let dir = temp_base("patch_care_scale_reset");
        let base = dir.path();
        dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "care-scale", "patch": { "items": [ {"id":"large","scale":1.35} ] } }),
        )
        .unwrap();
        let override_path = base.join("user").join("care-scale.json");
        assert!(override_path.exists());

        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "care-scale", "patch": { "items": null } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert!(!override_path.exists(), "重置后覆盖文件应删除");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        assert_eq!(effective.len(), 4, "重置回落四档默认");
        let large = effective
            .iter()
            .find(|i| i["id"] == json!("large"))
            .unwrap();
        assert_eq!(large["scale"], json!(1.2), "重置后不应残留旧值");

        let back = dispatch_tool(
            base,
            "restore_surface_snapshot",
            &json!({ "id": "care-scale" }),
        )
        .unwrap();
        let back_parsed: Value = serde_json::from_str(&back).unwrap();
        assert_eq!(back_parsed["ok"], json!(true), "got {back}");
        let read_back: Value = serde_json::from_str(
            &dispatch_tool(base, "read_data_surface", &json!({ "id": "care-scale" })).unwrap(),
        )
        .unwrap();
        let large = read_back["result"]["effective"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == json!("large"))
            .unwrap();
        assert_eq!(large["scale"], json!(1.35), "回滚应恢复写入前的覆盖值");
    }

    #[test]
    fn patch_data_surface_care_scale_越界倍率拒绝且零写入() {
        let dir = temp_base("patch_care_scale_bounds");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "care-scale", "patch": { "items": [ {"id":"large","scale":1.6} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "越界应拒绝: {raw}");
        assert!(
            !base.join("user").join("care-scale.json").exists(),
            "拒绝时不得产生任何写入"
        );
        let bad = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "nope", "patch": {} }),
        )
        .unwrap();
        assert!(bad.contains("care-scale"), "got {bad}");
    }

    // ── #1625：pane-modes 的 AI 通路（注册表驱动）────────────────────

    #[test]
    fn patch_data_surface_pane_modes_改参数落盘且默认文件不变() {
        let dir = temp_base("patch_pane_modes");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "pane-modes", "patch": { "items": [ {"id":"hardcore","revealMs":5000} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        let hardcore = effective
            .iter()
            .find(|i| i["id"] == json!("hardcore"))
            .expect("hardcore 必在有效集合");
        assert_eq!(hardcore["revealMs"], json!(5000));
        assert_eq!(hardcore["hintLinePx"], json!(1), "未写字段保留默认");
        assert_eq!(effective.len(), 3, "只改一档不清空其余两档");
        let written: Value = serde_json::from_str(
            &std::fs::read_to_string(base.join("user").join("pane-modes.json")).unwrap(),
        )
        .unwrap();
        let written_hardcore = written["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == json!("hardcore"))
            .unwrap();
        assert_eq!(written_hardcore["revealMs"], json!(5000));
        assert_eq!(written["items"].as_array().unwrap().len(), 3);
        let read_back: Value = serde_json::from_str(
            &dispatch_tool(base, "read_data_surface", &json!({ "id": "pane-modes" })).unwrap(),
        )
        .unwrap();
        let defaults = read_back["result"]["defaults"].as_array().unwrap();
        let default_hardcore = defaults
            .iter()
            .find(|i| i["id"] == json!("hardcore"))
            .unwrap();
        assert_eq!(
            default_hardcore["revealMs"],
            json!(3000),
            "默认文件字节不应被改写"
        );
    }

    #[test]
    fn patch_data_surface_pane_modes_items_null_恢复默认并可回滚() {
        let dir = temp_base("patch_pane_modes_reset");
        let base = dir.path();
        dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "pane-modes", "patch": { "items": [ {"id":"hardcore","revealMs":5000} ] } }),
        )
        .unwrap();
        let override_path = base.join("user").join("pane-modes.json");
        assert!(override_path.exists());

        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "pane-modes", "patch": { "items": null } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert!(!override_path.exists(), "重置后覆盖文件应删除");
        let effective = parsed["result"]["effective"].as_array().unwrap();
        assert_eq!(effective.len(), 3);
        let hardcore = effective
            .iter()
            .find(|i| i["id"] == json!("hardcore"))
            .unwrap();
        assert_eq!(hardcore["revealMs"], json!(3000), "重置后不应残留旧值");

        let back = dispatch_tool(
            base,
            "restore_surface_snapshot",
            &json!({ "id": "pane-modes" }),
        )
        .unwrap();
        let back_parsed: Value = serde_json::from_str(&back).unwrap();
        assert_eq!(back_parsed["ok"], json!(true), "got {back}");
        let read_back: Value = serde_json::from_str(
            &dispatch_tool(base, "read_data_surface", &json!({ "id": "pane-modes" })).unwrap(),
        )
        .unwrap();
        let hardcore = read_back["result"]["effective"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == json!("hardcore"))
            .unwrap();
        assert_eq!(
            hardcore["revealMs"],
            json!(5000),
            "回滚应恢复写入前的覆盖值"
        );
    }

    #[test]
    fn patch_data_surface_pane_modes_越界与hardcore_0_拒绝且零写入() {
        let dir = temp_base("patch_pane_modes_bounds");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "pane-modes", "patch": { "items": [ {"id":"standard","hotzonePx":30} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "越界应拒绝: {raw}");
        assert!(
            !base.join("user").join("pane-modes.json").exists(),
            "拒绝时不得产生任何写入"
        );
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "pane-modes", "patch": { "items": [ {"id":"hardcore","revealMs":0} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(
            parsed["ok"],
            json!(false),
            "hardcore revealMs=0 应拒绝: {raw}"
        );
        assert!(
            !base.join("user").join("pane-modes.json").exists(),
            "拒绝时不得产生任何写入"
        );
    }

    #[test]
    fn patch_data_surface_pane_modes_步长外无需归整_边界值接受() {
        let dir = temp_base("patch_pane_modes_edges");
        let base = dir.path();
        for ok_value in [12, 24] {
            let raw = dispatch_tool(
                base,
                "patch_data_surface",
                &json!({ "id": "pane-modes", "patch": { "items": [ {"id":"standard","hotzonePx":ok_value} ] } }),
            )
            .unwrap();
            let parsed: Value = serde_json::from_str(&raw).unwrap();
            assert_eq!(parsed["ok"], json!(true), "{ok_value} 应接受: {raw}");
            let standard = parsed["result"]["effective"]
                .as_array()
                .unwrap()
                .iter()
                .find(|i| i["id"] == json!("standard"))
                .unwrap();
            assert_eq!(standard["hotzonePx"], json!(ok_value), "无需归整");
        }
        let override_path = base.join("user").join("pane-modes.json");
        let before = std::fs::read(&override_path).ok();
        for bad_value in [11, 25] {
            let raw = dispatch_tool(
                base,
                "patch_data_surface",
                &json!({ "id": "pane-modes", "patch": { "items": [ {"id":"standard","hotzonePx":bad_value} ] } }),
            )
            .unwrap();
            let parsed: Value = serde_json::from_str(&raw).unwrap();
            assert_eq!(parsed["ok"], json!(false), "{bad_value} 应拒绝: {raw}");
            assert!(
                parsed["error"]["message"]
                    .as_str()
                    .unwrap()
                    .contains("pane-modes"),
                "错误应指明面 id: {raw}"
            );
            assert_eq!(
                std::fs::read(&override_path).ok(),
                before,
                "拒绝时不得改动覆盖文件"
            );
        }
    }

    #[test]
    fn patch_data_surface_rejects_unregistered_id_without_write() {
        let dir = temp_base("bad_surface_id");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "not-registered", "patch": { "items": ["format-bold"] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert!(
            parsed["error"]["message"]
                .as_str()
                .unwrap()
                .contains("未登记"),
            "got {raw}"
        );
        // 零写入：user 层不存在
        assert!(!user_path(base).exists(), "未登记 id 不应产生任何写入");
    }

    #[test]
    fn read_data_surface_icons_returns_three_sections() {
        let dir = temp_base("read_icons");
        let base = dir.path();
        let raw = dispatch_tool(base, "read_data_surface", &json!({ "id": "icons" })).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let result = &parsed["result"];
        assert!(result["effective"].as_array().is_some(), "got {raw}");
        assert!(result["defaults"].as_array().is_some(), "got {raw}");
        assert!(result["warnings"].as_array().is_some(), "got {raw}");
        assert_eq!(result["effective"].as_array().unwrap().len(), 163);
    }

    #[test]
    fn patch_data_surface_icons_writes_override_file() {
        let dir = temp_base("patch_icons");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "icons", "patch": { "items": { "close": { "label": "关窗", "s": "M1 1 L23 23" } } } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let path = base.join("user").join("icons.json");
        assert!(path.exists(), "icons 覆盖应落盘");
        let written: Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(written["items"]["close"]["label"], json!("关窗"));
        // 有效集合里 close 用新定义，其余键保留默认
        let effective = parsed["result"]["effective"].as_array().unwrap();
        let close = effective
            .iter()
            .find(|i| i["key"] == json!("close"))
            .expect("close 必在有效集合");
        assert_eq!(close["label"], json!("关窗"));
        assert_eq!(close["s"], json!("M1 1 L23 23"));
    }

    #[test]
    fn patch_data_surface_icons_accepts_valid_new_key() {
        let dir = temp_base("patch_icons_new_key");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "icons", "patch": { "items": { "brandNew": { "label": "新图标", "s": "M2 2 L22 22" } } } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(
            parsed["ok"],
            json!(true),
            "合法定义的新概念键应被接受: {raw}"
        );
        let path = base.join("user").join("icons.json");
        let written: Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(written["items"]["brandNew"]["label"], json!("新图标"));
        let effective = parsed["result"]["effective"].as_array().unwrap();
        let brand = effective
            .iter()
            .find(|i| i["key"] == json!("brandNew"))
            .expect("新概念键应出现在有效集合");
        assert_eq!(brand["s"], json!("M2 2 L22 22"));
    }

    #[test]
    fn patch_data_surface_icons_rejects_new_key_missing_label_without_write() {
        let dir = temp_base("patch_icons_new_nolabel");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "icons", "patch": { "items": { "brandNew": { "s": "M2 2 L22 22" } } } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "缺 label 的新键应拒绝: {raw}");
        assert!(
            !base.join("user").join("icons.json").exists(),
            "非法新键不应落盘"
        );
    }

    #[test]
    fn patch_data_surface_icons_rejects_missing_path_without_write() {
        let dir = temp_base("patch_icons_nopath");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "icons", "patch": { "items": { "close": { "label": "关" } } } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert!(
            parsed["error"]["message"]
                .as_str()
                .unwrap()
                .contains("缺 path 组"),
            "got {raw}"
        );
        assert!(
            !base.join("user").join("icons.json").exists(),
            "缺 path 组的定义不应落盘"
        );
    }

    #[test]
    fn patch_data_surface_rejects_unknown_item_id() {
        let dir = temp_base("bad_item_id");
        let base = dir.path();
        std::fs::create_dir_all(user_path(base).parent().unwrap()).unwrap();
        std::fs::write(user_path(base), r#"{"theme":"light"}"#).unwrap();
        let before = read_user(base);

        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "html-toolbar", "patch": { "items": ["format-bold", "nope"] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert!(
            parsed["error"]["message"]
                .as_str()
                .unwrap()
                .contains("nope"),
            "got {raw}"
        );
        assert_eq!(read_user(base), before, "未知动作不应落盘");
    }

    // ── T6：四面白名单 + 按形分派 ─────────────────────────────

    fn defaults_path(base: &Path, id: &str) -> PathBuf {
        base.join("defaults")
            .join("surfaces")
            .join(format!("{id}.json"))
    }

    fn surface_snapshot_dir(base: &Path, id: &str) -> PathBuf {
        base.join("snapshots").join("surfaces").join(id)
    }

    fn materialize_defaults(base: &Path, id: &str) -> Vec<u8> {
        let spec = find_surface(id).expect("面必登记");
        crate::surfaces::materialize(spec, base);
        std::fs::read(defaults_path(base, id)).unwrap()
    }

    /// 面级快照文件数（新面的回滚凭据）。
    fn surface_snapshot_count(base: &Path, id: &str) -> usize {
        let dir = surface_snapshot_dir(base, id);
        std::fs::read_dir(&dir)
            .map(|entries| entries.filter_map(|e| e.ok()).count())
            .unwrap_or(0)
    }

    fn write_surface_user(base: &Path, id: &str, json: &str) {
        let path = base.join("user").join(format!("{id}.json"));
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, json).unwrap();
    }

    #[test]
    fn read_data_surface_returns_three_sections_for_all_four() {
        for (id, len) in [
            ("html-toolbar", 12),
            ("menus", 39),
            ("icons", 163),
            ("capsules", 14),
        ] {
            let dir = temp_base(&format!("read_all_{id}"));
            let base = dir.path();
            let raw = dispatch_tool(base, "read_data_surface", &json!({ "id": id })).unwrap();
            let parsed: Value = serde_json::from_str(&raw).unwrap();
            assert_eq!(parsed["ok"], json!(true), "{id}: got {raw}");
            let result = &parsed["result"];
            let mut keys: Vec<&str> = result
                .as_object()
                .unwrap()
                .keys()
                .map(|s| s.as_str())
                .collect();
            keys.sort();
            assert_eq!(keys, vec!["defaults", "effective", "warnings"], "{id}");
            assert_eq!(
                result["effective"].as_array().unwrap().len(),
                len,
                "{id} 有效集合项数"
            );
            assert_eq!(
                result["defaults"].as_array().unwrap().len(),
                len,
                "{id} 默认集合项数"
            );
            assert!(result["warnings"].as_array().unwrap().is_empty(), "{id}");
        }
    }

    #[test]
    fn patch_data_surface_capsules_writes_override_and_keeps_defaults() {
        let dir = temp_base("patch_capsules");
        let base = dir.path();
        let before_defaults = materialize_defaults(base, "capsules");
        // 先写一次覆盖，让「写前快照」有旧值可拍
        write_surface_user(base, "capsules", r#"{"items":[{"id":"format-bold"}]}"#);
        let before_snapshots = surface_snapshot_count(base, "capsules");

        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "capsules", "patch": { "items": [ {"id":"format-bold"}, {"id":"format-italic"}, {"id":"capsule-font"} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let ids: Vec<&str> = parsed["result"]["effective"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, vec!["format-bold", "format-italic", "capsule-font"]);
        // 整体替换：被移除的项不残留（无残留旧 label），顺序与补丁一致
        let labels: Vec<&str> = parsed["result"]["effective"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["label"].as_str().unwrap())
            .collect();
        assert_eq!(labels, vec!["加粗", "斜体", "颜色"]);

        let written: Value = serde_json::from_str(
            &std::fs::read_to_string(base.join("user").join("capsules.json")).unwrap(),
        )
        .unwrap();
        let items: Vec<&str> = written["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["id"].as_str().unwrap())
            .collect();
        assert_eq!(items, vec!["format-bold", "format-italic", "capsule-font"]);

        assert_eq!(
            surface_snapshot_count(base, "capsules"),
            before_snapshots + 1,
            "写前应产生一份面级快照"
        );
        // 快照应保存写前旧值（可据此一步回滚）
        let snapshots = surface_snapshot_dir(base, "capsules");
        let snapshot_with_old_value = std::fs::read_dir(&snapshots)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .find(|p| {
                std::fs::read_to_string(p)
                    .map(|s| s.contains("format-bold") && !s.contains("capsule-font"))
                    .unwrap_or(false)
            })
            .expect("应有保存旧值的快照");
        let value: Value =
            serde_json::from_str(&std::fs::read_to_string(snapshot_with_old_value).unwrap())
                .unwrap();
        let items: Vec<&str> = value["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["id"].as_str().unwrap())
            .collect();
        assert_eq!(items, vec!["format-bold"], "快照应保存写前旧值");
        assert_eq!(
            before_defaults,
            std::fs::read(defaults_path(base, "capsules")).unwrap(),
            "AI 不得触碰 defaults 物化文件"
        );
    }

    #[test]
    fn patch_data_surface_menus_and_icons_keep_defaults_bytes() {
        for id in ["menus", "icons"] {
            let dir = temp_base(&format!("patch_defaults_{id}"));
            let base = dir.path();
            let before_defaults = materialize_defaults(base, id);
            write_surface_user(base, id, "{}");
            let before_snapshots = surface_snapshot_count(base, id);

            let patch = if id == "menus" {
                json!({ "id": id, "patch": { "items": [ {"id":"pane-source"}, {"id":"pane-new-file"} ] } })
            } else {
                json!({ "id": id, "patch": { "items": { "close": { "label": "关窗", "s": "M1 1 L23 23" } } } })
            };
            let raw = dispatch_tool(base, "patch_data_surface", &patch).unwrap();
            let parsed: Value = serde_json::from_str(&raw).unwrap();
            assert_eq!(parsed["ok"], json!(true), "{id}: got {raw}");
            assert_eq!(
                surface_snapshot_count(base, id),
                before_snapshots + 1,
                "{id}: 写前应产生一份面级快照"
            );
            assert_eq!(
                before_defaults,
                std::fs::read(defaults_path(base, id)).unwrap(),
                "{id}: AI 不得触碰 defaults 物化文件"
            );
        }
    }

    #[test]
    fn patch_data_surface_rejects_unknown_id_with_zero_write() {
        let dir = temp_base("patch_unregistered");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "not-registered", "patch": { "items": ["format-bold"] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("validation"), "got {raw}");
        assert!(
            parsed["error"]["message"]
                .as_str()
                .unwrap()
                .contains("未登记"),
            "got {raw}"
        );
        assert!(!base.join("user").exists(), "未登记 id 不应产生任何写入");
        assert!(!base.join("snapshots").exists(), "未登记 id 不应产生快照");
    }

    #[test]
    fn patch_data_surface_capsules_rejects_unknown_id_without_write() {
        let dir = temp_base("patch_capsules_bad");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "capsules", "patch": { "items": [ {"id":"nope","label":"无此项","icon":"bold","order":1} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert!(
            parsed["error"]["message"]
                .as_str()
                .unwrap()
                .contains("nope"),
            "got {raw}"
        );
        assert!(
            !base.join("user").join("capsules.json").exists(),
            "未知胶囊动作不应落盘"
        );
    }

    #[test]
    fn patch_data_surface_rejects_invalid_shapes_without_write() {
        let dir = temp_base("patch_bad_shapes");
        let base = dir.path();
        // list 型面收到对象 items
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "menus", "patch": { "items": { "pane-source": {} } } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "menus 收对象应拒绝: {raw}");
        // map 型面收到数组 items
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "icons", "patch": { "items": ["close"] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "icons 收数组应拒绝: {raw}");
        // patch 含多余键
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "capsules", "patch": { "items": ["format-bold"], "extra": 1 } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "patch 含多余键应拒绝: {raw}");
        assert!(!base.join("user").exists(), "全非法补丁不应产生任何写入");
    }

    // ── 回滚：面级覆盖写可经 restore 一步回滚 ──────────────────

    fn effective_ids(base: &Path, id: &str) -> Vec<String> {
        let spec = find_surface(id).expect("面必登记");
        load_surface(spec, base)
            .items
            .iter()
            .filter_map(|item| item.get("id")?.as_str().map(str::to_string))
            .collect()
    }

    fn effective_group_ids(base: &Path, id: &str, group: &str) -> Vec<String> {
        let spec = find_surface(id).expect("面必登记");
        load_surface(spec, base)
            .items
            .iter()
            .filter(|item| item.get("group").and_then(|v| v.as_str()) == Some(group))
            .filter_map(|item| item.get("id")?.as_str().map(str::to_string))
            .collect()
    }

    fn effective_keys(base: &Path, id: &str) -> Vec<String> {
        let spec = find_surface(id).expect("面必登记");
        load_surface(spec, base)
            .items
            .iter()
            .filter_map(|item| item.get("key")?.as_str().map(str::to_string))
            .collect()
    }

    #[test]
    fn patch_data_surface_reset_menus_restores_defaults() {
        let dir = temp_base("reset_menus");
        let base = dir.path();
        dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "menus", "patch": { "items": [ {"id":"pane-source","label":"查看源码"} ] } }),
        )
        .unwrap();
        assert!(base.join("user").join("menus.json").exists());

        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "menus", "patch": { "items": null } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert!(
            !base.join("user").join("menus.json").exists(),
            "覆盖文件应被删除"
        );
        assert_eq!(
            parsed["result"]["effective"].as_array().unwrap().len(),
            39,
            "有效集合应回落默认 39 项"
        );
    }

    #[test]
    fn patch_data_surface_reset_icons_and_capsules_restore_defaults() {
        for (id, default_len) in [("icons", 163usize), ("capsules", 14usize)] {
            let dir = temp_base(&format!("reset_{id}"));
            let base = dir.path();
            let before = surface_snapshot_count(base, id);
            let raw = dispatch_tool(
                base,
                "patch_data_surface",
                &json!({ "id": id, "patch": { "items": null } }),
            )
            .unwrap();
            let parsed: Value = serde_json::from_str(&raw).unwrap();
            assert_eq!(parsed["ok"], json!(true), "{id}: got {raw}");
            assert!(
                !base.join("user").join(format!("{id}.json")).exists(),
                "{id}: 覆盖文件应被删除"
            );
            assert_eq!(
                parsed["result"]["effective"].as_array().unwrap().len(),
                default_len,
                "{id}: 有效集合应回落默认"
            );
            assert_eq!(
                surface_snapshot_count(base, id),
                before,
                "{id}: 本无覆盖时幂等且不产生空快照"
            );
        }
    }

    #[test]
    fn patch_data_surface_reset_is_reversible_by_restore() {
        let dir = temp_base("reset_restore");
        let base = dir.path();
        dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "capsules", "patch": { "items": [ {"id":"format-bold"} ] } }),
        )
        .unwrap();
        dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "capsules", "patch": { "items": null } }),
        )
        .unwrap();
        assert!(!base.join("user").join("capsules.json").exists());

        dispatch_tool(
            base,
            "restore_surface_snapshot",
            &json!({ "id": "capsules" }),
        )
        .unwrap();
        assert!(base.join("user").join("capsules.json").exists());
        assert_eq!(effective_ids(base, "capsules"), vec!["format-bold"]);
    }

    #[test]
    fn patch_data_surface_reset_html_toolbar_clears_field() {
        let dir = temp_base("reset_toolbar");
        let base = dir.path();
        dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "html-toolbar", "patch": { "items": ["format-bold","format-italic"] } }),
        )
        .unwrap();
        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "html-toolbar", "patch": { "items": null } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert_eq!(
            parsed["result"]["effective"].as_array().unwrap().len(),
            12,
            "工具条应回落默认 12 项"
        );
    }

    #[test]
    fn restore_menus_snapshot_rolls_back_effective_set_and_bytes() {
        let dir = temp_base("restore_menus");
        let base = dir.path();
        // 写前状态：两项覆盖
        write_surface_user(
            base,
            "menus",
            r#"{"items":[{"id":"pane-source"},{"id":"pane-new-file"}]}"#,
        );
        let before_bytes = std::fs::read(base.join("user").join("menus.json")).unwrap();
        let before_ids = effective_group_ids(base, "menus", "pane-header");
        assert_eq!(before_ids, vec!["pane-source", "pane-new-file"]);

        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "menus", "patch": { "items": [ {"id":"pane-source"},{"id":"pane-new-file"},{"id":"pane-split-right"},{"id":"pane-split-down"} ] } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        // 补丁定义 4 项，但 pane-header 组原覆盖（2 项）被整组替换 → 恰 4 项
        assert_eq!(
            effective_group_ids(base, "menus", "pane-header").len(),
            4,
            "补丁后格头组应为 4 项"
        );

        let raw =
            dispatch_tool(base, "restore_surface_snapshot", &json!({ "id": "menus" })).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "回滚应成功: {raw}");
        assert_eq!(
            std::fs::read(base.join("user").join("menus.json")).unwrap(),
            before_bytes,
            "回滚后 user 覆盖应回到写前字节"
        );
        assert_eq!(
            effective_group_ids(base, "menus", "pane-header"),
            before_ids,
            "回滚后格头组有效集合应等于写前状态"
        );
        // 默认文件不受影响
        assert!(defaults_path(base, "menus").exists());
    }

    #[test]
    fn restore_icons_snapshot_rolls_back_map_merge() {
        let dir = temp_base("restore_icons");
        let base = dir.path();
        write_surface_user(
            base,
            "icons",
            r#"{"items":{"close":{"label":"关闭窗口","s":"M1 1 L23 23"}}}"#,
        );
        let before_bytes = std::fs::read(base.join("user").join("icons.json")).unwrap();
        let before_keys = effective_keys(base, "icons");
        let before_close_label = load_surface(find_surface("icons").unwrap(), base)
            .items
            .iter()
            .find(|i| i["key"] == json!("close"))
            .unwrap()["label"]
            .clone();

        let raw = dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "icons", "patch": { "items": { "markdown": { "label": "MD", "s": "M7 4h10" }, "brandNew": { "label": "新", "s": "M2 2" } } } }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert_eq!(effective_keys(base, "icons").len(), before_keys.len() + 1);

        let raw =
            dispatch_tool(base, "restore_surface_snapshot", &json!({ "id": "icons" })).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "回滚应成功: {raw}");
        assert_eq!(
            std::fs::read(base.join("user").join("icons.json")).unwrap(),
            before_bytes,
            "回滚后 user 覆盖应回到写前字节"
        );
        assert_eq!(
            effective_keys(base, "icons"),
            before_keys,
            "回滚后有效集合应等于写前状态"
        );
        let restored_label = load_surface(find_surface("icons").unwrap(), base)
            .items
            .iter()
            .find(|i| i["key"] == json!("close"))
            .unwrap()["label"]
            .clone();
        assert_eq!(restored_label, before_close_label, "回滚后 label 应还原");
    }

    #[test]
    fn restore_without_snapshot_is_structured_error_and_writes_nothing() {
        let dir = temp_base("restore_none");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "restore_surface_snapshot",
            &json!({ "id": "capsules" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("validation"), "got {raw}");
        assert!(
            parsed["error"]["message"]
                .as_str()
                .unwrap()
                .contains("没有可用快照"),
            "got {raw}"
        );
        assert!(!base.join("user").exists(), "无快照回滚不应产生任何写入");
    }

    #[test]
    fn restore_rejects_unregistered_surface() {
        let dir = temp_base("restore_bad_id");
        let base = dir.path();
        let raw = dispatch_tool(
            base,
            "restore_surface_snapshot",
            &json!({ "id": "not-registered" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert!(
            parsed["error"]["message"]
                .as_str()
                .unwrap()
                .contains("未登记"),
            "got {raw}"
        );
    }

    #[test]
    fn restore_is_itself_reversible() {
        let dir = temp_base("restore_twice");
        let base = dir.path();
        write_surface_user(base, "capsules", r#"{"items":[{"id":"format-bold"}]}"#);
        dispatch_tool(
            base,
            "patch_data_surface",
            &json!({ "id": "capsules", "patch": { "items": [ {"id":"format-italic"},{"id":"capsule-font"} ] } }),
        )
        .unwrap();
        // 第一次回滚 → format-bold
        dispatch_tool(
            base,
            "restore_surface_snapshot",
            &json!({ "id": "capsules" }),
        )
        .unwrap();
        assert_eq!(effective_ids(base, "capsules"), vec!["format-bold"]);
        // 第二次回滚 → 回到补丁后的两项（恢复本身被快照）
        dispatch_tool(
            base,
            "restore_surface_snapshot",
            &json!({ "id": "capsules" }),
        )
        .unwrap();
        assert_eq!(
            effective_ids(base, "capsules"),
            vec!["format-italic", "capsule-font"],
            "恢复本身也应可再回滚"
        );
    }

    #[tokio::test]
    async fn openai_completer_uses_configured_endpoint_and_bearer() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::sync::{Arc, Mutex};

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let captured = Arc::new(Mutex::new(String::new()));
        let server_capture = captured.clone();

        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 8192];
            let n = stream.read(&mut buf).unwrap();
            server_capture
                .lock()
                .unwrap()
                .push_str(&String::from_utf8_lossy(&buf[..n]));
            let body = r#"{"choices":[{"message":{"content":"ok"}}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(response.as_bytes()).unwrap();
            stream.flush().unwrap();
        });

        let completer = OpenAiCompleter::new(format!("http://{addr}"), "test-model", "sk-test");
        let response = completer
            .complete(CompletionRequest {
                messages: vec![Message::user("hi")],
                tools: vec![],
            })
            .await
            .unwrap();
        server.join().unwrap();

        assert_eq!(response.content.as_deref(), Some("ok"));
        let request = captured.lock().unwrap().clone();
        assert!(request.contains("POST /v1/chat/completions"), "{request}");
        assert!(request.contains("Bearer sk-test"), "{request}");
        assert!(request.contains("\"model\":\"test-model\""), "{request}");
    }

    #[test]
    fn completions_url_respects_versioned_bases() {
        assert_eq!(
            completions_url("https://api.deepseek.com"),
            "https://api.deepseek.com/v1/chat/completions"
        );
        assert_eq!(
            completions_url("https://open.bigmodel.cn/api/paas/v4/"),
            "https://open.bigmodel.cn/api/paas/v4/chat/completions"
        );
        assert_eq!(
            completions_url("https://dashscope.aliyuncs.com/compatible-mode/v1"),
            "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
        );
    }

    #[test]
    fn tool_calls_serialize_in_openai_wire_shape() {
        let message = Message::assistant(
            None,
            vec![ToolCall {
                id: "call_1".into(),
                name: "read_config".into(),
                arguments: json!({ "a": 1 }),
            }],
        );
        let value = serde_json::to_value(&message).unwrap();
        let call = &value["tool_calls"][0];
        assert_eq!(call["id"], "call_1");
        assert_eq!(call["type"], "function");
        assert_eq!(call["function"]["name"], "read_config");
        assert_eq!(call["function"]["arguments"], "{\"a\":1}");
    }

    #[test]
    fn tool_descriptions_cover_every_registered_surface() {
        // 「当前已登记:」清单必须与 SURFACES 登记表逐项对账。
        let ids = registered_surface_ids();
        let schemas = tool_schemas();
        let mut listings = Vec::new();
        for schema in &schemas {
            let mut texts = Vec::new();
            if let Some(text) = schema["function"]["description"].as_str() {
                texts.push(text);
            }
            if let Some(params) = schema["function"]["parameters"]["properties"].as_object() {
                for param in params.values() {
                    if let Some(text) = param["description"].as_str() {
                        texts.push(text);
                    }
                }
            }
            for text in texts {
                if let Some(list) = text.split("当前已登记: ").nth(1) {
                    let list = list.split('）').next().unwrap_or(list);
                    let list = list.split('。').next().unwrap_or(list);
                    listings.push(list.trim().to_string());
                }
            }
        }
        assert!(
            !listings.is_empty(),
            "工具描述里找不到任何「当前已登记:」清单"
        );
        for spec in crate::surfaces::SURFACES {
            assert!(
                listings
                    .iter()
                    .all(|list| list.split(", ").any(|id| id == spec.id)),
                "某个「当前已登记:」清单缺少已登记面 id `{}`；清单: {listings:?}；SURFACES: {}",
                spec.id,
                ids
            );
        }
    }

    #[test]
    fn keyring_failures_map_to_keyring_agent_error() {
        let err: AgentError = AppError::Keyring {
            context: "get password".into(),
            source: "denied".into(),
        }
        .into();
        assert!(matches!(err, AgentError::Keyring { .. }), "{err:?}");
    }

    // ── 2.3 工具治理：取消 / 超时 / 裁剪 / 并发 / 进度 ─────────────

    fn tool_executor_result(raw: String) -> ToolExecutor {
        Arc::new(move |_base, _name, _args| Ok(raw.clone()))
    }

    fn collect_progress() -> (ProgressSink, Arc<Mutex<Vec<ProgressEvent>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink_events = events.clone();
        let sink: ProgressSink = Arc::new(move |event| {
            if let Ok(mut list) = sink_events.lock() {
                list.push(event);
            }
        });
        (sink, events)
    }

    fn phases(events: &[ProgressEvent]) -> Vec<&'static str> {
        events.iter().map(|e| e.phase).collect()
    }

    #[tokio::test]
    async fn cancel_before_tool_returns_cancelled_and_runs_no_tool() {
        let dir = temp_base("cancel_before_tool");
        let base = dir.path();
        let turn_id = "turn-cancel-1".to_string();
        let completer = HookedCompleter::new(vec![
            tool_call("c1", "read_config", json!({})),
            text("不应到达"),
        ]);
        let id_for_hook = turn_id.clone();
        completer.on_complete(move || {
            request_cancel(&id_for_hook);
        });

        let options = LoopOptions {
            turn_id: Some(turn_id.clone()),
            tools: Arc::new(|_base, _name, _args| {
                panic!("取消后不应执行任何工具");
            }),
            ..LoopOptions::default()
        };
        let err = run_loop_with_options(
            &completer,
            base,
            vec![Message::user("取消我")],
            MAX_TURNS,
            options,
        )
        .await
        .unwrap_err();

        assert!(
            matches!(err, AgentError::Cancelled { turn_id: ref id } if id == &turn_id),
            "got {err:?}"
        );
        assert_eq!(completer.tool_call_count(), 0, "取消后工具调用数应为 0");
        assert!(!turn_cancelled(&turn_id), "回合结束后注册表应清理");
    }

    #[test]
    fn cancel_unknown_turn_returns_false_and_registry_is_clean() {
        let turn_id = "turn-never-registered";
        assert!(!request_cancel(turn_id), "未知回合应返回 false");
        let live = "turn-live";
        assert!(register_turn(live));
        assert!(request_cancel(live));
        unregister_turn(live);
        assert!(!request_cancel(live));
    }

    #[tokio::test]
    async fn tool_timeout_is_structured_error_and_loop_continues() {
        let dir = temp_base("tool_timeout");
        let base = dir.path();
        assert_eq!(TOOL_TIMEOUT_MS, 15000, "默认单工具超时应为 15s");

        let completer = ScriptedCompleter::new(vec![
            tool_call("c1", "read_config", json!({})),
            text("已继续"),
        ]);
        let options = LoopOptions {
            turn_id: Some("turn-timeout".into()),
            tool_timeout: Duration::from_millis(20),
            tools: Arc::new(|_base, _name, _args| {
                std::thread::sleep(Duration::from_millis(80));
                Ok("{\"ok\":true}".into())
            }),
            ..LoopOptions::default()
        };
        let reply = run_loop_with_options(
            &completer,
            base,
            vec![Message::user("会超时")],
            MAX_TURNS,
            options,
        )
        .await
        .unwrap();

        assert_eq!(reply.text, "已继续", "超时后应继续下一轮");
        let tool_msg = completer
            .last_messages()
            .into_iter()
            .find(|m| m.role == "tool")
            .expect("应有 tool 消息");
        let parsed: Value = serde_json::from_str(&tool_msg.content.unwrap()).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {parsed}");
        assert_eq!(parsed["error"], json!("timeout"));
        assert_eq!(parsed["tool"], json!("read_config"));
        assert_eq!(parsed["timeoutMs"], json!(20), "应回显配置的超时值");
    }

    #[tokio::test]
    async fn oversized_tool_result_is_truncated_to_8192_bytes() {
        let dir = temp_base("truncate_one");
        let base = dir.path();
        let big = "x".repeat(MAX_TOOL_RESULT_BYTES + 500);
        let completer = ScriptedCompleter::new(vec![
            tool_call("c1", "read_config", json!({})),
            text("收到"),
        ]);
        let options = LoopOptions {
            turn_id: Some("turn-trunc".into()),
            tools: tool_executor_result(format!("{{\"ok\":true,\"blob\":\"{big}\"}}")),
            ..LoopOptions::default()
        };
        run_loop_with_options(
            &completer,
            base,
            vec![Message::user("给大的")],
            MAX_TURNS,
            options,
        )
        .await
        .unwrap();

        let tool_msg = completer
            .last_messages()
            .into_iter()
            .find(|m| m.role == "tool")
            .unwrap();
        let raw = tool_msg.content.unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["truncated"], json!(true), "got {raw}");
        assert_eq!(parsed["ok"], json!(true), "应保留原始 ok");
        assert_eq!(
            parsed["originalBytes"].as_u64().unwrap() as usize,
            format!("{{\"ok\":true,\"blob\":\"{big}\"}}").len()
        );
        let kept = parsed["keptBytes"].as_u64().unwrap() as usize;
        assert!(kept <= MAX_TOOL_RESULT_BYTES, "kept {kept}");
        assert!(
            raw.len() <= MAX_TOOL_RESULT_BYTES + 512,
            "回灌体积受控: {}",
            raw.len()
        );
    }

    #[tokio::test]
    async fn small_tool_result_is_untouched() {
        let dir = temp_base("truncate_small");
        let base = dir.path();
        let raw = "{\"ok\":true,\"theme\":\"system\"}".to_string();
        let completer = ScriptedCompleter::new(vec![
            tool_call("c1", "read_config", json!({})),
            text("收到"),
        ]);
        let options = LoopOptions {
            turn_id: Some("turn-small".into()),
            tools: tool_executor_result(raw.clone()),
            ..LoopOptions::default()
        };
        run_loop_with_options(
            &completer,
            base,
            vec![Message::user("小的")],
            MAX_TURNS,
            options,
        )
        .await
        .unwrap();

        let tool_msg = completer
            .last_messages()
            .into_iter()
            .find(|m| m.role == "tool")
            .unwrap();
        assert_eq!(tool_msg.content.unwrap(), raw, "小结果不应被改写");
    }

    #[tokio::test]
    async fn turn_budget_caps_cumulative_results() {
        let dir = temp_base("turn_budget");
        let base = dir.path();
        let per = MAX_TOOL_RESULT_BYTES;
        let big = format!("{{\"ok\":true,\"blob\":\"{}\"}}", "y".repeat(per));
        let calls: Vec<CompletionResponse> = (0..MAX_TURNS)
            .map(|i| tool_call(&format!("c{i}"), "read_config", json!({})))
            .collect();
        let completer = ScriptedCompleter::new(calls);
        let options = LoopOptions {
            turn_id: Some("turn-budget".into()),
            tools: tool_executor_result(big),
            ..LoopOptions::default()
        };
        let err = run_loop_with_options(
            &completer,
            base,
            vec![Message::user("连续大结果")],
            MAX_TURNS,
            options,
        )
        .await
        .unwrap_err();

        assert!(
            matches!(err, AgentError::TurnLimit { turns } if turns == MAX_TURNS),
            "got {err:?}"
        );

        let mut total = 0usize;
        let mut truncated_count = 0;
        for msg in completer.last_messages() {
            if msg.role != "tool" {
                continue;
            }
            let raw = msg.content.unwrap();
            total += raw.len();
            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                if parsed["truncated"] == json!(true) {
                    truncated_count += 1;
                }
            }
        }
        assert!(truncated_count > 0, "应有截断结果");
        assert!(
            total <= MAX_TURN_RESULT_BYTES + 4096,
            "累计回灌应受回合预算约束: {total}"
        );
    }

    #[tokio::test]
    async fn tool_calls_run_sequentially_with_max_one_active() {
        let dir = temp_base("concurrency");
        let base = dir.path();
        let active = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let max_active = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let order = Arc::new(std::sync::Mutex::new(Vec::new()));
        let a = active.clone();
        let m = max_active.clone();
        let o = order.clone();
        let completer = ScriptedCompleter::new(vec![
            CompletionResponse {
                content: None,
                tool_calls: vec![
                    ToolCall {
                        id: "c1".into(),
                        name: "read_config".into(),
                        arguments: json!({}),
                    },
                    ToolCall {
                        id: "c2".into(),
                        name: "read_config".into(),
                        arguments: json!({}),
                    },
                    ToolCall {
                        id: "c3".into(),
                        name: "read_config".into(),
                        arguments: json!({}),
                    },
                ],
            },
            text("收到"),
        ]);
        let options = LoopOptions {
            turn_id: Some("turn-conc".into()),
            tools: Arc::new(move |_base, name, _args| {
                let current = a.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                m.fetch_max(current, std::sync::atomic::Ordering::SeqCst);
                o.lock().unwrap().push(name.to_string());
                std::thread::sleep(Duration::from_millis(5));
                a.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
                Ok("{\"ok\":true}".into())
            }),
            ..LoopOptions::default()
        };
        run_loop_with_options(
            &completer,
            base,
            vec![Message::user("并发")],
            MAX_TURNS,
            options,
        )
        .await
        .unwrap();

        assert_eq!(max_active.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert_eq!(
            order.lock().unwrap().as_slice(),
            &["read_config", "read_config", "read_config"],
            "应按序执行"
        );
    }

    #[tokio::test]
    async fn progress_events_cover_phases_with_same_turn_id() {
        let dir = temp_base("progress");
        let base = dir.path();
        let completer = ScriptedCompleter::new(vec![
            tool_call("c1", "read_config", json!({})),
            text("完成"),
        ]);
        let (sink, events) = collect_progress();
        let options = LoopOptions {
            turn_id: Some("turn-progress".into()),
            progress: sink,
            ..LoopOptions::default()
        };
        run_loop_with_options(
            &completer,
            base,
            vec![Message::user("进度")],
            MAX_TURNS,
            options,
        )
        .await
        .unwrap();

        let events = events.lock().unwrap();
        let phases = phases(&events);
        for phase in ["prepare", "model", "tool", "tool_done", "done"] {
            assert!(phases.contains(&phase), "缺阶段 {phase}: {phases:?}");
        }
        assert!(events.len() >= 2);
        for event in events.iter() {
            assert_eq!(event.turn_id, "turn-progress");
        }
        let tool = events.iter().find(|e| e.phase == "tool").unwrap();
        assert_eq!(tool.tool_name.as_deref(), Some("read_config"));
        assert!(tool.elapsed_ms.is_some());
        let tool_done = events.iter().find(|e| e.phase == "tool_done").unwrap();
        assert_eq!(tool_done.tool_name.as_deref(), Some("read_config"));
        assert!(tool_done.elapsed_ms.is_some());
    }

    #[test]
    fn default_constants_match_spec() {
        assert_eq!(TOOL_TIMEOUT_MS, 15000);
        assert_eq!(MAX_TOOL_RESULT_BYTES, 8192);
        assert_eq!(MAX_TURN_RESULT_BYTES, 40960);
        assert_eq!(MAX_CONCURRENT_TOOL_CALLS, 1);
    }

    #[test]
    fn cancelled_error_serializes_to_kind_and_turn_id() {
        let err = AgentError::Cancelled {
            turn_id: "turn-x".into(),
        };
        let value = serde_json::to_value(&err).unwrap();
        assert_eq!(value["kind"], json!("cancelled"));
        assert_eq!(value["turnId"], json!("turn-x"));
        assert_eq!(err.to_string(), "已取消（turn-x）");
    }
}
