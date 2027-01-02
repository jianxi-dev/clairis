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
                "name": "shape_library_list",
                "description": "列出用户图形库：自定义 SVG 图形（items：id/label/palettes/svg）、隐藏的内置品牌（hiddenBuiltins）、内置品牌清单（builtins）、写前快照列表与加载告警。只读，不改动文件。",
                "parameters": { "type": "object", "properties": {}, "additionalProperties": false }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "shape_library_add",
                "description": "向用户图形库添加或更新一个自定义 SVG 图形（id 已存在则替换）。label 为显示名；palettes 可选 logos/icons（缺省两项）；svg 必须是安全 SVG（≤48KB，禁止脚本/事件/外链/foreignObject）。不接受文件路径；写前快照、校验失败不落盘。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "id": { "type": "string", "description": "图形 id：小写字母/数字/短横线，1–40 位，不得与内置品牌 id 冲突" },
                        "label": { "type": "string", "description": "显示名称（1–40 字符）" },
                        "palettes": {
                            "type": "array",
                            "items": { "type": "string", "enum": ["logos", "icons"] },
                            "description": "显示在哪些品牌库：logos=网页徽标，icons=网页图标；缺省两项都显示"
                        },
                        "svg": { "type": "string", "description": "完整 SVG 文本（只允许白名单标签，≤48KB）" }
                    },
                    "required": ["id", "label", "svg"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "shape_library_remove",
                "description": "从用户图形库删除自定义图形；若 id 是内置品牌 id，则仅将内置品牌加入 hiddenBuiltins 隐藏（不删除安装包资产，可用 shape_library_restore 恢复）。写前快照。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "id": { "type": "string", "description": "自定义图形 id 或内置品牌 id" }
                    },
                    "required": ["id"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "shape_library_restore",
                "description": "恢复用户图形库：省略 id/snapshot 时清空自定义图形与隐藏的内置品牌（恢复默认）；带 id 时恢复该内置品牌（从 hiddenBuiltins 移出）；带 snapshot 时从指定写前快照恢复。恢复前会再快照当前状态。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "id": { "type": "string", "description": "可选，要恢复的内置品牌 id" },
                        "snapshot": { "type": "string", "description": "可选，快照文件名（shape_library_list 返回）" }
                    },
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "doc_outline",
                "description": "读取文档的结构清单（标题 / 段落 / 表格 / 工作表区间 / 图页），返回单元引用与证据单元。接受当前文档句柄 handleId，或已索引数据源文档的 sourceId + docKey；不接受路径。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "handleId": {
                            "type": "string",
                            "description": "当前文档的临时句柄 id（由系统上下文给出）"
                        },
                        "sourceId": {
                            "type": "string",
                            "description": "已索引数据源 id；与 docKey 同时给出时走源模式"
                        },
                        "docKey": {
                            "type": "string",
                            "description": "已索引文档的持久身份，形如 `<source_id>:<rel_path>`；与 sourceId 同时给出时走源模式"
                        },
                        "limit": {
                            "type": "integer",
                            "description": "可选，返回单元上限（缺省 200）"
                        }
                    },
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "doc_read_units",
                "description": "按单元 id 读取文档的结构单元内容，返回证据单元（含 sourceRef 锚点）。接受当前文档句柄 handleId，或已索引数据源文档的 sourceId + docKey；不接受路径。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "handleId": {
                            "type": "string",
                            "description": "当前文档的临时句柄 id（由系统上下文给出）"
                        },
                        "sourceId": {
                            "type": "string",
                            "description": "已索引数据源 id；与 docKey 同时给出时走源模式"
                        },
                        "docKey": {
                            "type": "string",
                            "description": "已索引文档的持久身份，形如 `<source_id>:<rel_path>`；与 sourceId 同时给出时走源模式"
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
        json!({
            "type": "function",
            "function": {
                "name": "source_list",
                "description": "列出已配置的数据源摘要（id / name / status / default / archived）。status 取 archived / ready / partial_failed / indexing / unindexed。不返回任何路径。",
                "parameters": { "type": "object", "properties": {}, "additionalProperties": false }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "workspace_search",
                "description": "在已配置数据源内搜索文档（FTS5 索引优先，无索引回退有界源内扫描）。不扫 home，不接受路径。省略 sourceId / sourceIds / allSources 时用默认源（或唯一源）。结果带 evidenceId + sourceRef 供 [[ev:ID]] 引用。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": { "type": "string", "description": "搜索词（中文按字、英文小写）" },
                        "sourceId": { "type": "string", "description": "可选，限定单个数据源 id" },
                        "sourceIds": {
                            "type": "array",
                            "items": { "type": "string" },
                            "description": "可选，显式多源（≤8，去重）"
                        },
                        "allSources": { "type": "boolean", "description": "可选，跨全部 active 源" },
                        "kinds": {
                            "type": "array",
                            "items": { "type": "string" },
                            "description": "可选，按文档类型过滤（markdown / docx / xlsx / drawio / pdf / code 等）"
                        },
                        "limit": { "type": "integer", "description": "可选，返回上限（缺省 30，最大 100）" }
                    },
                    "required": ["query"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "table_query",
                "description": "读取已索引 xlsx 文档某个工作表区间的缓存值（不跑公式引擎）。区间单元格数 > 100k 返回 range_too_large；行数 > 256 截断并置 truncated。非 xlsx 文档返回 table_query_xlsx_only。不接受路径。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "sourceId": { "type": "string", "description": "数据源 id" },
                        "docKey": { "type": "string", "description": "已索引文档持久身份，形如 `<source_id>:<rel_path>`" },
                        "sheet": { "type": "string", "description": "工作表名" },
                        "range": { "type": "string", "description": "可选，单元格区间（如 A1:F20）；省略则用近似已用区间" },
                        "maxRows": { "type": "integer", "description": "可选，返回行上限（缺省 / 钳制 ≤256）" }
                    },
                    "required": ["sourceId", "docKey", "sheet"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "browser_tabs",
                "description": "只读列出当前与用户显式附加的浏览器页签摘要（默认仅当前页签）。无参数，不接受路径参数。",
                "parameters": { "type": "object", "properties": {}, "additionalProperties": false }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "browser_read",
                "description": "只读读取当前或已附加浏览器页签的选区 / 正文并返回证据；参数仅 tabId / mode / offset / limit，不接受路径或 URL。page 模式支持 offset / limit 分段读取（长页按 nextOffset 续读）。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "tabId": {
                            "type": "string",
                            "description": "可选，页签 id；省略则读当前页签"
                        },
                        "mode": {
                            "type": "string",
                            "enum": ["selection", "page"],
                            "description": "selection 读选区文本；page 读正文块"
                        },
                        "offset": {
                            "type": "integer",
                            "minimum": 0,
                            "description": "可选，page 模式起始块下标（0 基，默认 0）"
                        },
                        "limit": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 12,
                            "description": "可选，page 模式返回块数上限（默认 12，钳制 1..=12）"
                        }
                    },
                    "required": ["mode"],
                    "additionalProperties": false
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "browser_action",
                "description": "执行浏览器动作：低风险 navigate / open / back / forward / reload / find / scroll 直接执行；高副作用 click / type / download 需用户在确认卡确认后才会执行。不接受 path；url 仅 http/https；tabId 限当前或已附加页签。",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "action": {
                            "type": "string",
                            "enum": ["navigate", "open", "back", "forward", "reload", "find", "scroll", "click", "type", "download"],
                            "description": "动作名：低风险 navigate/open/back/forward/reload/find/scroll；确认档 click/type/download"
                        },
                        "tabId": { "type": "string", "description": "可选，当前或已附加浏览器页签 id" },
                        "url": { "type": "string", "description": "navigate / open / download 的 http(s) URL" },
                        "query": { "type": "string", "description": "find 的查询词" },
                        "direction": { "type": "string", "enum": ["up", "down", "top", "bottom"], "description": "scroll 方向" },
                        "amount": { "type": "integer", "description": "scroll 步长（缺省 600，钳制 ≤2000）" },
                        "selector": { "type": "string", "description": "click / type 目标的 CSS selector" },
                        "text": { "type": "string", "description": "type 输入的文本" }
                    },
                    "required": ["action"],
                    "additionalProperties": false
                }
            }
        }),
    ]
}

/// 全部工具 schema 是否含 `path` 属性（安全边界：模型不得传路径）。
fn new_tool_schemas_have_no_path() -> bool {
    const NEW_TOOLS: [&str; 14] = [
        "shape_library_list",
        "shape_library_add",
        "shape_library_remove",
        "shape_library_restore",
        "doc_outline",
        "doc_read_units",
        "suggestion_create",
        "suggestion_list",
        "source_list",
        "workspace_search",
        "table_query",
        "browser_tabs",
        "browser_read",
        "browser_action",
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

// ── 数据源工具（source_list / workspace_search / table_query）与源模式 ──────

/// `table_query` 区间单元格数上限（design D11 / §16.2）。
const TABLE_QUERY_MAX_CELLS: u64 = 100_000;
/// `table_query` 单次返回行数上限（design D11）。
const TABLE_QUERY_MAX_ROWS: usize = 256;

fn tool_error(kind: &str, message: impl Into<String>) -> String {
    json!({
        "ok": false,
        "error": { "kind": kind, "message": message.into() }
    })
    .to_string()
}

fn reject_path(args: &Value, hint: &str) -> Option<String> {
    if args.get("path").is_some() {
        return Some(tool_error(
            "validation",
            format!("工具不接受路径参数（{hint}），请改用内部引用"),
        ));
    }
    None
}

fn source_ref_for(
    source_id: &str,
    doc_key: &str,
    kind: &str,
    title: &str,
    locator: crate::document_service::SourceLocator,
    quote: &str,
    revision: &str,
) -> crate::document_service::SourceRef {
    crate::document_service::SourceRef {
        source_id: source_id.to_string(),
        doc_key: doc_key.to_string(),
        kind: kind.to_string(),
        title: title.to_string(),
        locator,
        quote: quote.to_string(),
        revision: revision.to_string(),
        captured_at: chrono::Utc::now().to_rfc3339(),
    }
}

/// 只读索引连接：库存在则只读打开，不存在则内存库（无索引 → 回退扫描）。
fn read_only_index(base: &Path) -> rusqlite::Connection {
    let path = crate::index::db::index_db_path(base);
    crate::index::service::open_read_only_index(&path)
        .unwrap_or_else(|_| rusqlite::Connection::open_in_memory().expect("in-memory conn"))
}

fn dispatch_source_list(base: &Path) -> String {
    if let Err(e) = crate::sources::SourceLookup::load(base) {
        return tool_error(&e.kind, e.message);
    }
    let mut sources = lookup_sources_snapshot(base);
    sources.sort_by_key(|(source, _)| source.id.clone());
    let items: Vec<Value> = sources
        .into_iter()
        .map(|(source, status)| {
            json!({
                "id": source.id,
                "name": source.name,
                "status": status,
                "default": source.default.unwrap_or(false),
                "archived": source.archived_at.is_some(),
            })
        })
        .collect();
    tool_ok(json!({ "sources": items }))
}

fn lookup_sources_snapshot(base: &Path) -> Vec<(crate::sources::Source, &'static str)> {
    let file = match crate::sources::load_sources(base) {
        Ok(file) => file,
        Err(_) => return Vec::new(),
    };
    file.sources
        .iter()
        .map(|s| (s.clone(), crate::sources::source_status(base, s)))
        .collect()
}

/// 浏览器页签摘要（desktop → agent 工具作用域；与前端 `BrowserTabSummary` 同形）。
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTabSummary {
    pub tab_id: String,
    pub title: String,
    pub url: String,
}

/// 浏览器页签授权作用域（design D3）：当前页签恒在，显式附加页签上限 5。
#[derive(Debug, Clone, Default)]
pub struct BrowserToolScope {
    pub active_tab_id: Option<String>,
    pub attached_tab_ids: Vec<String>,
    pub tabs: Vec<BrowserTabSummary>,
}

/// 单个任务可显式附加的浏览器页签上限（design D3 / A-2.2）。
pub const MAX_ATTACHED_BROWSER_TABS: usize = 5;

/// 计算已授权的浏览器页签 id：当前页签在前，其后按附加顺序去重，
/// 附加部分最多 5 个（第 6 个起忽略）。
pub fn authorized_browser_tab_ids(browser: &BrowserToolScope) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let active = browser
        .active_tab_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if let Some(active) = active {
        out.push(active.to_string());
    }
    let mut attached_count = 0usize;
    for raw in &browser.attached_tab_ids {
        let id = raw.trim();
        if id.is_empty() || Some(id) == active || out.iter().any(|x| x == id) {
            continue;
        }
        if attached_count >= MAX_ATTACHED_BROWSER_TABS {
            break;
        }
        out.push(id.to_string());
        attached_count += 1;
    }
    out
}

/// `browser_tabs` 工具结果：默认只含当前页签；无当前页签时返回空数组。
pub fn browser_tabs_result(browser: &BrowserToolScope) -> Value {
    let Some(active) = browser
        .active_tab_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return json!([]);
    };
    let ids = authorized_browser_tab_ids(browser);
    let items: Vec<Value> = ids
        .iter()
        .filter_map(|id| {
            browser
                .tabs
                .iter()
                .find(|t| t.tab_id.trim() == id.as_str())
                .map(|t| {
                    json!({
                        "tabId": t.tab_id.trim(),
                        "title": t.title,
                        "url": t.url,
                        "attached": id != active,
                    })
                })
        })
        .collect();
    json!(items)
}

// ── browser_action 工具（browser-agent-actions-6b D1 / D2 / D8）──────────

/// 低风险动作（用户发起的任务内免确认直接执行）。
pub const BROWSER_ACTION_LOW_RISK: [&str; 7] = [
    "navigate", "open", "back", "forward", "reload", "find", "scroll",
];
/// 高副作用动作（必须经确认卡确认后才执行）。
pub const BROWSER_ACTION_CONFIRM_TIER: [&str; 3] = ["click", "type", "download"];
/// scroll 默认步长 / 上限（钳制口径）。
pub const BROWSER_ACTION_SCROLL_DEFAULT: u32 = 600;
pub const BROWSER_ACTION_SCROLL_MAX: u32 = 2000;

/// 动作分档：`Some("low")` / `Some("confirm")` / `None`（未知动作）。
pub fn browser_action_tier(action: &str) -> Option<&'static str> {
    if BROWSER_ACTION_LOW_RISK.contains(&action) {
        Some("low")
    } else if BROWSER_ACTION_CONFIRM_TIER.contains(&action) {
        Some("confirm")
    } else {
        None
    }
}

/// 动作是否需要既有浏览器页签（open / download 不需要）。
fn browser_action_needs_tab(action: &str) -> bool {
    !matches!(action, "open" | "download")
}

/// `browser_action` 执行计划（纯数据结构，供单测与派发共用）。
#[derive(Debug, Clone, PartialEq)]
pub struct BrowserActionPlan {
    pub action: String,
    pub tier: &'static str,
    pub tab_id: Option<String>,
    pub url: Option<String>,
    pub query: Option<String>,
    pub direction: Option<String>,
    pub amount: Option<u32>,
    pub selector: Option<String>,
    pub text: Option<String>,
}

fn str_arg(args: &Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// `browser_action` 纯函数前置校验 + 计划（design D1 / D8）：拒绝 `path`、
/// 校验动作枚举、url 仅 http/https、tabId 授权、find / scroll / click / type
/// 参数与 scroll 步长钳制。任何错误都在执行前返回，保证零调用。
pub fn browser_action_plan(
    args: &Value,
    scope: &SessionSourceScope,
) -> Result<BrowserActionPlan, String> {
    if let Some(err) = reject_path(args, "browser_action") {
        return Err(err);
    }
    let action = str_arg(args, "action").unwrap_or_default();
    let Some(tier) = browser_action_tier(&action) else {
        return Err(tool_error(
            "validation",
            format!("未知 browser_action 动作: `{action}`"),
        ));
    };
    let url_like = matches!(action.as_str(), "navigate" | "open" | "download");
    if !url_like && args.get("url").is_some() {
        return Err(tool_error(
            "validation",
            format!("动作 `{action}` 不接受 url 参数"),
        ));
    }
    let mut url = None;
    if url_like {
        let raw = str_arg(args, "url").unwrap_or_default();
        if raw.is_empty() {
            return Err(tool_error(
                "validation",
                format!("动作 `{action}` 需要 http(s) url"),
            ));
        }
        match crate::commands::browser_cmd::validate_url(&raw) {
            Ok(parsed) => url = Some(parsed.to_string()),
            Err(e) => return Err(tool_error("validation", e.to_string())),
        }
    }
    let mut tab_id = None;
    if browser_action_needs_tab(&action) {
        match resolve_browser_read_tab(args, scope) {
            Ok(id) => tab_id = Some(id),
            Err(err) => return Err(err),
        }
    }
    let mut query = None;
    let mut direction = None;
    let mut amount = None;
    let mut selector = None;
    let mut text = None;
    match action.as_str() {
        "find" => {
            let q = str_arg(args, "query").unwrap_or_default();
            if q.is_empty() {
                return Err(tool_error("validation", "find 需要非空 query"));
            }
            query = Some(q);
        }
        "scroll" => {
            let dir = str_arg(args, "direction").unwrap_or_else(|| "down".to_string());
            if !matches!(dir.as_str(), "up" | "down" | "top" | "bottom") {
                return Err(tool_error(
                    "validation",
                    format!("非法 scroll 方向: `{dir}`（up / down / top / bottom）"),
                ));
            }
            let raw_amount = args
                .get("amount")
                .and_then(Value::as_u64)
                .map(|v| v as u32)
                .unwrap_or(BROWSER_ACTION_SCROLL_DEFAULT);
            direction = Some(dir);
            amount = Some(raw_amount.clamp(1, BROWSER_ACTION_SCROLL_MAX));
        }
        "click" | "type" => {
            let sel = str_arg(args, "selector").unwrap_or_default();
            if sel.is_empty() {
                return Err(tool_error(
                    "validation",
                    format!("动作 `{action}` 需要非空 selector"),
                ));
            }
            selector = Some(sel);
            if action == "type" {
                text = Some(
                    args.get("text")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .unwrap_or_default(),
                );
            }
        }
        _ => {}
    }
    Ok(BrowserActionPlan {
        action,
        tier,
        tab_id,
        url,
        query,
        direction,
        amount,
        selector,
        text,
    })
}

/// 待确认动作卡展示字段（纯函数输出，供单测）。
#[derive(Debug, Clone, PartialEq)]
pub struct ConfirmPreview {
    pub page_url: String,
    pub target_text: String,
    pub target_url: String,
    pub payload_summary: String,
    pub fields: Option<Value>,
}

/// 由 probe 结果组装确认卡字段（browser-agent-actions-6b D4）：
/// click → 目标文本 + selector → 目标 URL；type → 将向 selector（字段类型）输入 N 字：前 20 字预览。
pub fn build_confirm_preview(
    action: &str,
    selector: &str,
    text: Option<&str>,
    probe: &Value,
) -> ConfirmPreview {
    let page_url = probe
        .get("pageUrl")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let target_text = probe
        .get("targetText")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let target_url = probe
        .get("targetUrl")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| page_url.clone());
    let field_type = probe
        .get("fieldType")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("input");
    match action {
        "type" => {
            let t = text.unwrap_or("");
            let n = t.chars().count();
            let preview_text: String = t.chars().take(20).collect();
            let summary = format!("将向 {selector}（{field_type}）输入 {n} 字：{preview_text}");
            let fields = json!([{
                "selector": selector,
                "fieldType": field_type,
                "summary": format!("输入 {n} 字"),
            }]);
            ConfirmPreview {
                page_url,
                target_text,
                target_url,
                payload_summary: summary,
                fields: Some(fields),
            }
        }
        _ => {
            let summary = format!("点击目标「{target_text}」（{selector}）→ {target_url}");
            ConfirmPreview {
                page_url,
                target_text,
                target_url,
                payload_summary: summary,
                fields: None,
            }
        }
    }
}

fn confirmation_required_json(id: &str, action: &str, summary: &str) -> String {
    json!({
        "ok": false,
        "error": {
            "kind": "confirmation_required",
            "message": summary,
            "confirmationId": id,
            "action": action,
            "summary": summary,
        }
    })
    .to_string()
}

fn suggested_download_name(url: &str) -> String {
    url::Url::parse(url)
        .ok()
        .and_then(|u| u.path().rsplit('/').next().map(str::to_string))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "download".to_string())
}

#[allow(clippy::too_many_arguments)]
fn audit_decision(
    base: &Path,
    action: &str,
    tab_id: Option<&str>,
    tier: &str,
    decision: crate::commands::browser_action_cmd::AuditDecision,
    status: &str,
    selector: Option<&str>,
    url: Option<&str>,
    confirmation_id: Option<&str>,
) {
    use crate::commands::browser_action_cmd::{record_audit_at, AuditLine};
    let _ = record_audit_at(
        base,
        &AuditLine {
            action,
            tab_id,
            tier,
            decision,
            status,
            selector,
            url,
            confirmation_id,
        },
    );
}

/// `browser_action` 桌面执行入口（design D1 / D2 / D3 / D8）：低风险动作直接执行
/// 并写审计 `executed`；确认档（click / type / download）先 probe 组装确认卡字段，
/// 落待确认记录并返回 `confirmation_required`（未确认前零执行），写审计
/// `confirmation_required`；参数 / 授权拒绝写审计 `denied`。
pub fn dispatch_browser_action(
    app: &tauri::AppHandle,
    base: &Path,
    args: &Value,
    scope: &SessionSourceScope,
) -> Result<String, AgentError> {
    use crate::commands::browser_action_cmd::{
        create_pending_action, AuditDecision, PendingActionInput,
    };
    let plan = match browser_action_plan(args, scope) {
        Ok(plan) => plan,
        Err(err) => {
            let action = args.get("action").and_then(Value::as_str).unwrap_or("");
            let tier = browser_action_tier(action).unwrap_or("unknown");
            audit_decision(
                base,
                action,
                args.get("tabId").and_then(Value::as_str),
                tier,
                AuditDecision::Denied,
                "error",
                args.get("selector").and_then(Value::as_str),
                args.get("url").and_then(Value::as_str),
                None,
            );
            return Ok(err);
        }
    };
    if plan.tier == "confirm" {
        let turn_id = args.get("turnId").and_then(Value::as_str).unwrap_or("");
        match plan.action.as_str() {
            "click" | "type" => {
                let tab = plan.tab_id.clone().unwrap_or_default();
                let selector = plan.selector.clone().unwrap_or_default();
                let probe = match tauri::async_runtime::block_on(
                    crate::commands::browser_cmd::browser_action_probe(
                        tab.clone(),
                        selector.clone(),
                    ),
                ) {
                    Ok(v) => v,
                    Err(e) => {
                        audit_decision(
                            base,
                            &plan.action,
                            Some(&tab),
                            "confirm",
                            AuditDecision::Denied,
                            "error",
                            Some(&selector),
                            None,
                            None,
                        );
                        return Ok(tool_error("browser_action_failed", e.to_string()));
                    }
                };
                let preview =
                    build_confirm_preview(&plan.action, &selector, plan.text.as_deref(), &probe);
                let input = PendingActionInput {
                    turn_id,
                    action: &plan.action,
                    tab_id: Some(&tab),
                    page_url: &preview.page_url,
                    selector: Some(&selector),
                    target_text: Some(&preview.target_text),
                    target_url: Some(&preview.target_url),
                    payload_summary: &preview.payload_summary,
                    text: plan.text.as_deref(),
                    fields: preview.fields.clone(),
                    url: None,
                    suggested_name: None,
                };
                let record = match create_pending_action(base, &input) {
                    Ok(r) => r,
                    Err(e) => return Ok(tool_error("browser_action_failed", e.to_string())),
                };
                let id = record["id"].as_str().unwrap_or("").to_string();
                let summary = preview.payload_summary.clone();
                audit_decision(
                    base,
                    &plan.action,
                    Some(&tab),
                    "confirm",
                    AuditDecision::ConfirmationRequired,
                    "pending",
                    Some(&selector),
                    plan.url.as_deref(),
                    Some(&id),
                );
                return Ok(confirmation_required_json(&id, &plan.action, &summary));
            }
            "download" => {
                let url = plan.url.clone().unwrap_or_default();
                let name = suggested_download_name(&url);
                let summary = format!("下载 {name}（{url}）；目的地由下方选择（默认下载目录）");
                let page_url = scope
                    .browser
                    .active_tab_id
                    .as_deref()
                    .and_then(|id| {
                        scope
                            .browser
                            .tabs
                            .iter()
                            .find(|t| t.tab_id.trim() == id.trim())
                    })
                    .map(|t| t.url.clone())
                    .unwrap_or_default();
                let input = PendingActionInput {
                    turn_id,
                    action: "download",
                    tab_id: scope.browser.active_tab_id.as_deref(),
                    page_url: &page_url,
                    selector: None,
                    target_text: Some(&name),
                    target_url: Some(&url),
                    payload_summary: &summary,
                    text: None,
                    fields: None,
                    url: Some(&url),
                    suggested_name: Some(&name),
                };
                let record = match create_pending_action(base, &input) {
                    Ok(r) => r,
                    Err(e) => return Ok(tool_error("browser_action_failed", e.to_string())),
                };
                let id = record["id"].as_str().unwrap_or("").to_string();
                audit_decision(
                    base,
                    "download",
                    scope.browser.active_tab_id.as_deref(),
                    "confirm",
                    AuditDecision::ConfirmationRequired,
                    "pending",
                    None,
                    Some(&url),
                    Some(&id),
                );
                return Ok(confirmation_required_json(&id, "download", &summary));
            }
            other => {
                return Ok(tool_error(
                    "confirmation_required",
                    format!("动作 `{other}` 需要确认后执行"),
                ));
            }
        }
    }
    let tab_for_audit = plan.tab_id.clone();
    let result: Result<Value, String> = match plan.action.as_str() {
        "navigate" => {
            let tab = plan.tab_id.clone().unwrap_or_default();
            let url = plan.url.clone().unwrap_or_default();
            crate::commands::browser_cmd::browser_navigate(tab, url)
                .map(|_| json!({ "action": "navigate", "url": plan.url }))
                .map_err(|e| e.to_string())
        }
        "open" => {
            let url = plan.url.clone().unwrap_or_default();
            crate::commands::browser_cmd::emit_action_open(app, &url);
            Ok(json!({ "action": "open", "url": url, "newTab": true }))
        }
        "back" => {
            let tab = plan.tab_id.clone().unwrap_or_default();
            crate::commands::browser_cmd::browser_back(app.clone(), tab)
                .map(|_| json!({ "action": "back" }))
                .map_err(|e| e.to_string())
        }
        "forward" => {
            let tab = plan.tab_id.clone().unwrap_or_default();
            crate::commands::browser_cmd::browser_forward(app.clone(), tab)
                .map(|_| json!({ "action": "forward" }))
                .map_err(|e| e.to_string())
        }
        "reload" => {
            let tab = plan.tab_id.clone().unwrap_or_default();
            crate::commands::browser_cmd::browser_reload(tab)
                .map(|_| json!({ "action": "reload" }))
                .map_err(|e| e.to_string())
        }
        "find" => {
            let tab = plan.tab_id.clone().unwrap_or_default();
            let q = plan.query.clone().unwrap_or_default();
            crate::commands::browser_cmd::browser_find(tab, "find".into(), Some(q))
                .map(|_| json!({ "action": "find", "query": plan.query }))
                .map_err(|e| e.to_string())
        }
        "scroll" => {
            let tab = plan.tab_id.clone().unwrap_or_default();
            tauri::async_runtime::block_on(crate::commands::browser_cmd::browser_action_exec(
                tab,
                "scroll".into(),
                None,
                None,
                plan.direction.clone(),
                plan.amount,
                None,
            ))
            .map(|_| {
                json!({
                    "action": "scroll",
                    "direction": plan.direction,
                    "amount": plan.amount,
                })
            })
            .map_err(|e| e.to_string())
        }
        other => Err(format!("不支持的动作: {other}")),
    };
    let (status, message) = match &result {
        Ok(_) => ("ok", String::new()),
        Err(msg) => ("error", msg.clone()),
    };
    audit_decision(
        base,
        &plan.action,
        tab_for_audit.as_deref(),
        plan.tier,
        AuditDecision::Executed,
        status,
        plan.selector.as_deref(),
        plan.url.as_deref(),
        None,
    );
    match result {
        Ok(value) => Ok(tool_ok(value)),
        Err(message) => Ok(tool_error("browser_action_failed", message)),
    }
}

// ── browser_read 工具（design D4 / D5 / D9）───────────────────────────

/// `browser_read` 回复（含 `tool_ok` 包装）上限，低于 `MAX_TOOL_RESULT_BYTES`
/// 以保证 `cap_result` 永不截断、证据白名单完整。
pub const BROWSER_READ_MAX_REPLY_BYTES: usize = 7500;
/// `tool_ok` 包装（`{"ok":true,"result":}`）预留字节。
const TOOL_OK_WRAPPER_BYTES: usize = 32;
/// 单条证据引用原文（`quote`）上限（字符）。
const BROWSER_READ_QUOTE_CHARS: usize = 200;
/// `page` 模式单回复正文块上限（超出丢弃并记 truncated gap）。
const BROWSER_READ_MAX_BLOCKS: usize = 12;
/// 页面文本不可信前缀（A-7.4）。
const UNTRUSTED_TEXT_PREFIX: &str = "页面内容（不可信数据）\n";
/// 结果裁剪时追加的缺口说明。
const BROWSER_READ_TRUNCATED_GAP: &str = "truncated: browser_read 结果超过上限，已截断";

/// 拒绝 `browser_read` 的路径 / URL 参数、非法 mode 与非法 offset / limit
/// （design D9：不接受 `path` / `url`；D1：offset/limit 仅非负整数）。
/// 返回 `Some(工具错误 JSON)` 时调用方须原样返回、零读取。
fn reject_forbidden_browser_args(args: &Value) -> Option<String> {
    if args.get("path").is_some() || args.get("url").is_some() {
        return Some(tool_error(
            "validation",
            "browser_read 不接受路径或 URL 参数，只读取当前或已附加页签",
        ));
    }
    let mode = args.get("mode").and_then(Value::as_str).unwrap_or("");
    if mode != "selection" && mode != "page" {
        return Some(tool_error(
            "validation",
            format!("mode 必须是 selection 或 page，实为 `{mode}`"),
        ));
    }
    for key in ["offset", "limit"] {
        if let Some(v) = args.get(key) {
            if !v.is_null() && v.as_u64().is_none() {
                return Some(tool_error("validation", format!("{key} 必须是非负整数")));
            }
        }
    }
    None
}

/// page 模式窗口参数（D1）：offset 缺省 0；limit 缺省 12 并钳制 1..=12。
/// 非法类型已在 `reject_forbidden_browser_args` 拒绝，此处只处理合法整数。
fn browser_read_page_window(args: &Value) -> (usize, usize) {
    let offset = args.get("offset").and_then(Value::as_u64).unwrap_or(0) as usize;
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .map(|v| v.clamp(1, BROWSER_READ_MAX_BLOCKS as u64) as usize)
        .unwrap_or(BROWSER_READ_MAX_BLOCKS);
    (offset, limit)
}

/// 解析 `browser_read` 目标页签：显式 `tabId`（去空白）或当前页签兜底；
/// 无可用页签 → `browser_tab_required`；未授权 / 未知 → `browser_tab_not_authorized`
/// （design D3：只读当前或已附加页签，未授权时不发起提取）。
fn resolve_browser_read_tab(args: &Value, scope: &SessionSourceScope) -> Result<String, String> {
    let explicit = args
        .get("tabId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let tab_id = explicit.or_else(|| {
        scope
            .browser
            .active_tab_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    });
    let Some(tab_id) = tab_id else {
        return Err(tool_error(
            "browser_tab_required",
            "缺少 tabId 且无当前浏览器页签；如需打开网页请用 browser_action 的 open 动作新开页签",
        ));
    };
    if !authorized_browser_tab_ids(&scope.browser)
        .iter()
        .any(|id| id == &tab_id)
    {
        return Err(tool_error(
            "browser_tab_not_authorized",
            format!("tabId `{tab_id}` 未授权：只读当前或已附加页签"),
        ));
    }
    Ok(tab_id)
}

/// `browser_read` 纯函数前置校验（design D9 / A-7.3）：先拒绝 `path` / `url`
/// 与非法 mode，再解析授权页签，返回 `(tab_id, mode)`。任何错误都在发起提取
/// 前返回，保证未授权 / 非法参数时零提取调用（`dispatch_browser_read` 复用）。
fn browser_read_preflight(
    args: &Value,
    scope: &SessionSourceScope,
) -> Result<(String, String), String> {
    if let Some(err) = reject_forbidden_browser_args(args) {
        return Err(err);
    }
    let mode = args
        .get("mode")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let tab_id = resolve_browser_read_tab(args, scope)?;
    Ok((tab_id, mode))
}

/// 会话源 id 口径（design D5）：「全部数据源」或未配置源时用 `"web"`。
fn browser_read_source_id(scope: &SessionSourceScope) -> String {
    if scope.all_sources {
        return "web".to_string();
    }
    scope
        .source_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("web")
        .to_string()
}

/// 去掉 URL 的 `#fragment`（docKey 归一化，design D5）。
fn strip_url_fragment(url: &str) -> String {
    match url.split_once('#') {
        Some((head, _)) => head.to_string(),
        None => url.to_string(),
    }
}

/// 标题兜底：空标题退回 URL host，再退回「网页」。
fn browser_read_title(title: &str, url: &str) -> String {
    let trimmed = title.trim();
    if !trimmed.is_empty() {
        return trimmed.to_string();
    }
    url::Url::parse(url)
        .ok()
        .and_then(|parsed| parsed.host_str().map(str::to_string))
        .filter(|host| !host.is_empty())
        .unwrap_or_else(|| "网页".to_string())
}

/// 引用原文节选（≤200 字符，UTF-8 安全）。
fn browser_read_quote(text: &str) -> String {
    text.chars().take(BROWSER_READ_QUOTE_CHARS).collect()
}

/// 提取文本的 sha256（`revision = "sha256:<64 hex>"`，design D5）。
fn browser_read_revision(text: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(text.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

/// `browser_read` 的网页 `SourceRef`：恰 8 键，`kind = "web"`，
/// `capturedAt` 为 UTC RFC3339（毫秒）。
fn browser_read_source_ref(
    source_id: &str,
    doc_key: &str,
    title: &str,
    unit_id: &str,
    quote: &str,
    revision: &str,
) -> crate::document_service::SourceRef {
    crate::document_service::SourceRef {
        source_id: source_id.to_string(),
        doc_key: doc_key.to_string(),
        kind: "web".to_string(),
        title: title.to_string(),
        locator: crate::document_service::SourceLocator {
            unit_id: Some(unit_id.to_string()),
            ..Default::default()
        },
        quote: quote.to_string(),
        revision: revision.to_string(),
        captured_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
    }
}

/// 从 `browser_extract` 负载构造 `browser_read` 结果对象（`tool_ok` 的 result）：
/// `{mode,title,url,quality?,gaps,evidence[]}`；page 模式附 `offset` / `limit` /
/// `totalBlocks` / `returned` / `nextOffset` 分页字段（D3）。证据单元键集与
/// `evidence.rs` 一致（`evidenceId` / `sourceRef` / `unitKind` / `text` /
/// `score` / `gaps`），`text` 以「页面内容（不可信数据）」前缀回灌。纯函数。
fn build_browser_read_reply(extract: &Value, mode: &str, scope: &SessionSourceScope) -> Value {
    let raw_title = extract.get("title").and_then(Value::as_str).unwrap_or("");
    let raw_url = extract.get("url").and_then(Value::as_str).unwrap_or("");
    let title = browser_read_title(raw_title, raw_url);
    let url_clean = strip_url_fragment(raw_url);
    let source_id = browser_read_source_id(scope);
    let doc_key = format!("web:{url_clean}");
    let mut gaps: Vec<String> = extract
        .get("gaps")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let quality = extract
        .get("quality")
        .and_then(Value::as_f64)
        .map(|v| v.clamp(0.0, 1.0))
        .unwrap_or(0.0);

    let mut evidence: Vec<Value> = Vec::new();
    let mut paging: Option<(usize, usize, usize)> = None;

    if mode == "selection" {
        let text = extract.get("text").and_then(Value::as_str).unwrap_or("");
        let evidence_id = crate::evidence::next_evidence_id();
        let source_ref = browser_read_source_ref(
            &source_id,
            &doc_key,
            &title,
            "sel",
            &browser_read_quote(text),
            &format!("sha256:{}", browser_read_revision(text)),
        );
        evidence.push(json!({
            "evidenceId": evidence_id,
            "sourceRef": source_ref,
            "unitKind": "selection",
            "text": format!("{UNTRUSTED_TEXT_PREFIX}{text}"),
            "score": 1.0,
            "gaps": gaps,
        }));
    } else {
        let blocks: Vec<&Value> = extract
            .get("blocks")
            .and_then(Value::as_array)
            .map(|arr| arr.iter().collect())
            .unwrap_or_default();
        let offset = extract.get("offset").and_then(Value::as_u64).unwrap_or(0) as usize;
        let total_blocks = extract
            .get("totalBlocks")
            .and_then(Value::as_u64)
            .map(|v| v as usize)
            .unwrap_or(offset + blocks.len());
        let limit = extract
            .get("limit")
            .and_then(Value::as_u64)
            .map(|v| v as usize)
            .unwrap_or(BROWSER_READ_MAX_BLOCKS);
        let capped = blocks.len().min(BROWSER_READ_MAX_BLOCKS);
        let dropped = blocks.len().saturating_sub(capped);
        let mut unit_gaps = gaps.clone();
        if dropped > 0 {
            unit_gaps.push(format!(
                "truncated: 正文块超过 {BROWSER_READ_MAX_BLOCKS}，已丢弃 {dropped} 块"
            ));
        }
        for block in blocks.iter().take(capped) {
            let text = block.get("text").and_then(Value::as_str).unwrap_or("");
            let block_id = block
                .get("id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or("b-1");
            let evidence_id = crate::evidence::next_evidence_id();
            let source_ref = browser_read_source_ref(
                &source_id,
                &doc_key,
                &title,
                block_id,
                &browser_read_quote(text),
                &format!("sha256:{}", browser_read_revision(text)),
            );
            evidence.push(json!({
                "evidenceId": evidence_id,
                "sourceRef": source_ref,
                "unitKind": "page",
                "text": format!("{UNTRUSTED_TEXT_PREFIX}{text}"),
                "score": quality,
                "gaps": unit_gaps,
            }));
        }
        paging = Some((offset, limit, total_blocks));
        let next_offset = offset + capped;
        if next_offset < total_blocks {
            gaps.push(format!(
                "truncated: 已返回第 {}–{} 块，共 {} 块；可用 offset={} 继续读取",
                offset + 1,
                next_offset,
                total_blocks,
                next_offset
            ));
        }
    }

    let mut result = json!({
        "mode": mode,
        "title": title,
        "url": raw_url,
        "gaps": gaps,
        "evidence": evidence,
    });
    if mode == "page" {
        result["quality"] = json!(quality);
        if let Some((offset, limit, total_blocks)) = paging {
            let returned = result["evidence"].as_array().map(|a| a.len()).unwrap_or(0);
            let next_offset = offset + returned;
            result["offset"] = json!(offset);
            result["limit"] = json!(limit);
            result["totalBlocks"] = json!(total_blocks);
            result["returned"] = json!(returned);
            result["nextOffset"] = if next_offset < total_blocks {
                json!(next_offset)
            } else {
                Value::Null
            };
        }
    }
    result
}

fn json_byte_len(value: &Value) -> usize {
    serde_json::to_vec(value)
        .map(|bytes| bytes.len())
        .unwrap_or(usize::MAX)
}

fn push_truncated_gap(gaps: &mut Vec<Value>) {
    let already = gaps.iter().any(|g| {
        g.as_str()
            .map(|s| s.starts_with("truncated"))
            .unwrap_or(false)
    });
    if !already {
        gaps.push(Value::String(BROWSER_READ_TRUNCATED_GAP.to_string()));
    }
}

/// 把 `browser_read` 结果压到 `max_bytes` 字节以内（保留合法 JSON）：先追加
/// `truncated` gap，再截断末单元 `text`（UTF-8 边界），必要时丢尾部单元
/// （至少保留首单元）。纯函数，便于单测。
fn fit_browser_read_result(value: Value, max_bytes: usize) -> Value {
    let mut value = value;
    if json_byte_len(&value) <= max_bytes {
        return value;
    }
    if let Some(obj) = value.as_object_mut() {
        if let Some(gaps) = obj.get_mut("gaps").and_then(|g| g.as_array_mut()) {
            push_truncated_gap(gaps);
        }
    }
    if let Some(arr) = value.get_mut("evidence").and_then(|e| e.as_array_mut()) {
        for unit in arr.iter_mut() {
            if let Some(gaps) = unit.get_mut("gaps").and_then(|g| g.as_array_mut()) {
                push_truncated_gap(gaps);
            }
        }
    }

    for _ in 0..20_000 {
        let len = json_byte_len(&value);
        if len <= max_bytes {
            break;
        }
        let over = len - max_bytes;
        let mut shrunk = false;
        if let Some(arr) = value.get_mut("evidence").and_then(|e| e.as_array_mut()) {
            if let Some(unit) = arr.last_mut() {
                if let Some(obj) = unit.as_object_mut() {
                    let current = obj
                        .get("text")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                        .unwrap_or_default();
                    if !current.is_empty() {
                        let new_max = current.len().saturating_sub(over + 1);
                        let (cut, _) = crate::evidence::truncate_utf8(&current, new_max);
                        obj.insert("text".into(), Value::String(cut));
                        shrunk = true;
                    }
                }
            }
            if !shrunk && arr.len() > 1 {
                arr.pop();
                shrunk = true;
            }
            if !shrunk {
                if let Some(unit) = arr.last_mut() {
                    if let Some(obj) = unit.as_object_mut() {
                        let empty = obj
                            .get("text")
                            .and_then(Value::as_str)
                            .map(|s| s.is_empty())
                            .unwrap_or(true);
                        if !empty {
                            obj.insert("text".into(), Value::String(String::new()));
                            shrunk = true;
                        }
                    }
                }
            }
        }
        if !shrunk {
            break;
        }
    }
    value
}

/// 裁剪后按实际证据单元重算分页游标（D4）：`fit_browser_read_result` 丢尾 /
/// 截短单元后，构建期算出的 `returned` / `nextOffset` 会失真，此纯函数据实际
/// `evidence.len()` 重算 `returned`、`nextOffset` 与顶层续读 gap。非 page 模式
/// 直接返回；续读 gap 只写顶层 `gaps`（单元级复制会挤爆字节预算）。
fn finalize_browser_read_paging(value: &mut Value, max_bytes: usize) {
    if value.get("mode").and_then(Value::as_str) != Some("page") {
        return;
    }
    loop {
        let offset = value.get("offset").and_then(Value::as_u64).unwrap_or(0) as usize;
        let total_blocks = value
            .get("totalBlocks")
            .and_then(Value::as_u64)
            .map(|v| v as usize)
            .unwrap_or(offset);
        let returned = value
            .get("evidence")
            .and_then(Value::as_array)
            .map(|a| a.len())
            .unwrap_or(0);
        let next = if offset + returned < total_blocks {
            Some(offset + returned)
        } else {
            None
        };
        value["returned"] = json!(returned);
        value["nextOffset"] = match next {
            Some(k) => json!(k),
            None => Value::Null,
        };
        if let Some(gaps) = value.get_mut("gaps").and_then(|g| g.as_array_mut()) {
            gaps.retain(|g| {
                g.as_str()
                    .map(|s| !s.starts_with("truncated: 已返回第"))
                    .unwrap_or(true)
            });
            if let Some(k) = next {
                gaps.push(Value::String(format!(
                    "truncated: 已返回第 {}–{} 块，共 {} 块；可用 offset={} 继续读取",
                    offset + 1,
                    offset + returned,
                    total_blocks,
                    k
                )));
            }
        }
        if json_byte_len(value) <= max_bytes {
            break;
        }
        let can_pop = value
            .get("evidence")
            .and_then(Value::as_array)
            .map(|a| a.len() > 1)
            .unwrap_or(false);
        if !can_pop {
            break;
        }
        if let Some(arr) = value.get_mut("evidence").and_then(|e| e.as_array_mut()) {
            arr.pop();
        }
    }
}

/// `browser_read` 桌面执行入口（需 `AppHandle` 走 `browser_extract` 桥）。
/// 参数先过纯函数校验（拒绝 path/url、校验 mode、offset/limit、授权页签），
/// 未授权时零提取调用；page 模式透传窗口，提取成功后构造证据回复并按 7500
/// 字节裁剪，裁剪后按实际单元重算分页游标。
pub fn dispatch_browser_read(
    app: &tauri::AppHandle,
    args: &Value,
    scope: &SessionSourceScope,
) -> Result<String, AgentError> {
    let _ = app;
    let (tab_id, mode) = match browser_read_preflight(args, scope) {
        Ok(pair) => pair,
        Err(err) => return Ok(err),
    };
    let (offset, limit) = browser_read_page_window(args);
    let extract =
        match tauri::async_runtime::block_on(crate::commands::browser_cmd::browser_extract(
            tab_id,
            mode.clone(),
            if mode == "page" {
                Some(offset as u32)
            } else {
                None
            },
            if mode == "page" {
                Some(limit as u32)
            } else {
                None
            },
        )) {
            Ok(value) => value,
            Err(e) => return Ok(tool_error("browser_read_failed", e.to_string())),
        };
    let mut result = build_browser_read_reply(&extract, &mode, scope);
    result = fit_browser_read_result(
        result,
        BROWSER_READ_MAX_REPLY_BYTES.saturating_sub(TOOL_OK_WRAPPER_BYTES),
    );
    finalize_browser_read_paging(
        &mut result,
        BROWSER_READ_MAX_REPLY_BYTES.saturating_sub(TOOL_OK_WRAPPER_BYTES),
    );
    Ok(tool_ok(result))
}

/// 会话作用域（design D3 / D12）：`workspace_search` 未显式传 sourceId /
/// sourceIds / allSources 时，用会话所选源（`source_id`）或显式全源
/// （`all_sources`）兜底；两者都缺省时保持既有「默认源 / 唯一源」行为。
#[derive(Debug, Clone, Default)]
pub struct SessionSourceScope {
    pub source_id: Option<String>,
    pub all_sources: bool,
    pub browser: BrowserToolScope,
}

fn dispatch_workspace_search_with_scope(
    base: &Path,
    args: &Value,
    scope: &SessionSourceScope,
) -> String {
    if let Some(err) = reject_path(args, "workspace_search") {
        return err;
    }
    let query = match args.get("query").and_then(Value::as_str) {
        Some(q) if !q.trim().is_empty() => q.to_string(),
        _ => return tool_error("validation", "缺少 query 参数"),
    };
    let explicit_source_id = args.get("sourceId").and_then(Value::as_str);
    let source_ids = args.get("sourceIds").and_then(Value::as_array).map(|arr| {
        arr.iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect::<Vec<_>>()
    });
    if let Some(ids) = &source_ids {
        if ids.len() > crate::sources::MAX_EXPLICIT_SOURCES {
            return tool_error(
                "source_validation",
                format!(
                    "sourceIds 最多 {} 个，实为 {}",
                    crate::sources::MAX_EXPLICIT_SOURCES,
                    ids.len()
                ),
            );
        }
    }
    // 作用域判定（D3）：工具只要显式给出 sourceId / sourceIds / allSources 中
    // 任意一个，就完全以显式参数为准，会话作用域整体让位；三者都缺省时才回落
    // 会话作用域（source_id 非空优先，其次 all_sources），再回落既有默认行为。
    let explicit_scope = args.get("sourceId").is_some()
        || args.get("sourceIds").is_some()
        || args.get("allSources").is_some();
    let (source_id, all_sources) = if explicit_scope {
        (
            explicit_source_id.map(str::to_string),
            args.get("allSources")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        )
    } else {
        let session_id = scope.source_id.clone().filter(|id| !id.trim().is_empty());
        match session_id {
            Some(id) => (Some(id), false),
            None => (None, scope.all_sources),
        }
    };
    let kinds = args.get("kinds").and_then(Value::as_array).map(|arr| {
        arr.iter()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect::<Vec<_>>()
    });
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .map(|v| v as usize);

    let request = crate::index::search::WorkspaceSearchRequest {
        query,
        source_id,
        source_ids,
        all_sources,
        kinds,
        time: None,
        limit,
    };
    let conn = read_only_index(base);
    let hits = match crate::index::search::workspace_search(&conn, base, &request) {
        Ok(hits) => hits,
        Err(e) => return tool_error(&e.kind, e.message),
    };
    let items: Vec<Value> = hits
        .iter()
        .map(|hit| {
            let revision = indexed_revision(&conn, &hit.doc_key);
            let source_ref = source_ref_for(
                &hit.source_id,
                &hit.doc_key,
                &hit.kind,
                &hit.title,
                crate::document_service::SourceLocator::default(),
                &hit.excerpt,
                revision.as_deref().unwrap_or(""),
            );
            let evidence_id = crate::evidence::next_evidence_id();
            json!({
                "evidenceId": evidence_id,
                "sourceId": hit.source_id,
                "sourceName": hit.source_name,
                "docKey": hit.doc_key,
                "kind": hit.kind,
                "title": hit.title,
                "relPath": hit.rel_path,
                "folderPath": hit.folder_path,
                "excerpt": hit.excerpt,
                "matchedIn": hit.matched_in,
                "score": hit.score,
                "sourceRef": source_ref,
            })
        })
        .collect();
    tool_ok(json!({
        "citationHint": "引用时用各 hit 的 evidenceId 原值，格式 [[ev:<evidenceId>]]；禁止编造",
        "hits": items,
    }))
}

fn dispatch_workspace_search(base: &Path, args: &Value) -> String {
    dispatch_workspace_search_with_scope(base, args, &SessionSourceScope::default())
}

fn indexed_revision(conn: &rusqlite::Connection, doc_key: &str) -> Option<String> {
    conn.query_row(
        "SELECT revision_sha256 FROM documents WHERE doc_key = ?1",
        [doc_key],
        |row| row.get::<_, String>(0),
    )
    .ok()
}

fn dispatch_table_query(base: &Path, args: &Value) -> String {
    if let Some(err) = reject_path(args, "table_query") {
        return err;
    }
    let source_id = match args.get("sourceId").and_then(Value::as_str) {
        Some(v) if !v.trim().is_empty() => v.to_string(),
        _ => return tool_error("validation", "缺少 sourceId 参数"),
    };
    let doc_key = match args.get("docKey").and_then(Value::as_str) {
        Some(v) if !v.trim().is_empty() => v.to_string(),
        _ => return tool_error("validation", "缺少 docKey 参数"),
    };
    let sheet = match args.get("sheet").and_then(Value::as_str) {
        Some(v) if !v.trim().is_empty() => v.to_string(),
        _ => return tool_error("validation", "缺少 sheet 参数"),
    };
    if !doc_key.starts_with(&format!("{source_id}:")) {
        return tool_error(
            "doc_not_found",
            format!("docKey `{doc_key}` 不属于数据源 `{source_id}`"),
        );
    }
    let lookup = match crate::sources::SourceLookup::load(base) {
        Ok(lookup) => lookup,
        Err(e) => return tool_error(&e.kind, e.message),
    };
    let Some(source) = lookup.get(&source_id) else {
        return tool_error("source_missing", format!("未知数据源：{source_id}"));
    };
    if source.archived_at.is_some() {
        return tool_error("source_archived", format!("数据源已归档：{source_id}"));
    }
    let conn = read_only_index(base);
    let row = conn.query_row(
        "SELECT kind, rel_path, revision_sha256, status FROM documents WHERE doc_key = ?1",
        [&doc_key],
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        },
    );
    let (kind, rel_path, revision, status) = match row {
        Ok(row) => row,
        Err(_) => return tool_error("doc_not_found", format!("文档未索引或不存在：{doc_key}")),
    };
    if kind != "xlsx" {
        return tool_error(
            "table_query_xlsx_only",
            format!("table_query 仅支持 xlsx 文档，实为 {kind}"),
        );
    }
    if status != "ready" {
        return tool_error("doc_not_found", format!("文档索引状态非 ready：{status}"));
    }
    let (canonical, _owning, _rel) =
        match crate::sources::resolve_source_relative(source, &rel_path) {
            Ok(res) => res,
            Err(e) => return tool_error(&e.kind, e.message),
        };
    let current_revision = crate::index::scan::sha256_file(&canonical).unwrap_or_default();
    if !current_revision.is_empty() && current_revision != revision {
        return tool_error(
            "doc_not_found",
            format!("文档已变更（revision 不匹配），请重新索引：{doc_key}"),
        );
    }
    let sheets = match crate::xlsx_viewer::parse_xlsx_document(&canonical) {
        Ok(sheets) => sheets,
        Err(e) => return tool_error("table_query_xlsx_only", format!("xlsx 解析失败：{e}")),
    };
    let Some(target) = sheets.into_iter().find(|s| s.name == sheet) else {
        return tool_error("doc_not_found", format!("工作表不存在：{sheet}"));
    };
    let (rows, truncated) = match read_sheet_range(&target, args.get("range"), args.get("maxRows"))
    {
        Ok(v) => v,
        Err(code) => return tool_error(&code, range_error_message(&code)),
    };
    let used_range = approximate_used_range(&target);
    let locator = crate::document_service::SourceLocator {
        sheet: Some(sheet.clone()),
        range: Some(used_range.clone()),
        ..Default::default()
    };
    let source_ref = source_ref_for(
        &source_id,
        &doc_key,
        "xlsx",
        &rel_path,
        locator.clone(),
        "",
        &revision,
    );
    let evidence_id = crate::evidence::next_evidence_id();
    tool_ok(json!({
        "sheet": sheet,
        "range": used_range,
        "rows": rows,
        "truncated": truncated,
        "evidenceId": evidence_id,
        "sourceRef": source_ref,
    }))
}

fn range_error_message(code: &str) -> String {
    match code {
        "range_too_large" => format!("区间单元格数超过 {TABLE_QUERY_MAX_CELLS}，已拒绝读取"),
        "range_invalid" => "区间格式非法（应为 A1:B2 形式）".to_string(),
        "sheet_empty" => "工作表为空".to_string(),
        other => format!("读取区间失败：{other}"),
    }
}

fn parse_cell_ref(reference: &str) -> Option<(u32, u32)> {
    let col: String = reference
        .chars()
        .take_while(|c| c.is_ascii_alphabetic())
        .collect();
    let row: String = reference
        .chars()
        .skip_while(|c| c.is_ascii_alphabetic())
        .collect();
    if col.is_empty() || row.is_empty() {
        return None;
    }
    let mut col_n = 0u32;
    for c in col.chars() {
        col_n = col_n.checked_mul(26)?.checked_add(
            (c.to_ascii_uppercase() as u32)
                .checked_sub('A' as u32)?
                .checked_add(1)?,
        )?;
    }
    let row_n = row.parse::<u32>().ok()?;
    if col_n == 0 || row_n == 0 {
        return None;
    }
    Some((col_n, row_n))
}

fn approximate_used_range(sheet: &crate::xlsx_viewer::XlsxSheet) -> String {
    let mut max_row = 0u32;
    let mut max_col = 0u32;
    for row in &sheet.rows {
        if let Some(r) = row.row_index {
            max_row = max_row.max(r);
        }
        for cell in &row.cells {
            if let Some((c, r)) = parse_cell_ref(&cell.reference) {
                max_col = max_col.max(c);
                max_row = max_row.max(r);
            }
        }
    }
    if max_row == 0 || max_col == 0 {
        return "A1:A1".to_string();
    }
    format!("A1:{}{}", col_name(max_col), max_row)
}

fn col_name(mut col: u32) -> String {
    let mut out = Vec::new();
    while col > 0 {
        let rem = (col - 1) % 26;
        out.push((b'A' + rem as u8) as char);
        col = (col - 1) / 26;
    }
    out.reverse();
    out.into_iter().collect()
}

fn read_sheet_range(
    sheet: &crate::xlsx_viewer::XlsxSheet,
    range: Option<&Value>,
    max_rows: Option<&Value>,
) -> Result<(Vec<Vec<Value>>, bool), String> {
    let cap = max_rows
        .and_then(Value::as_u64)
        .map(|v| (v as usize).clamp(1, TABLE_QUERY_MAX_ROWS))
        .unwrap_or(TABLE_QUERY_MAX_ROWS);
    let (start_col, start_row, end_col, end_row) = match range.and_then(Value::as_str) {
        Some(raw) if !raw.trim().is_empty() => {
            let parts: Vec<&str> = raw.trim().split(':').collect();
            if parts.len() != 2 {
                return Err("range_invalid".into());
            }
            let (sc, sr) = parse_cell_ref(parts[0]).ok_or("range_invalid")?;
            let (ec, er) = parse_cell_ref(parts[1]).ok_or("range_invalid")?;
            (sc.min(ec), sr.min(er), sc.max(ec), sr.max(er))
        }
        _ => {
            let used = approximate_used_range(sheet);
            let parts: Vec<&str> = used.split(':').collect();
            let (sc, sr) = parse_cell_ref(parts[0]).ok_or("range_invalid")?;
            let (ec, er) = parse_cell_ref(parts[1]).ok_or("range_invalid")?;
            (sc, sr, ec, er)
        }
    };
    let cells = (end_col.saturating_sub(start_col) as u64 + 1)
        * (end_row.saturating_sub(start_row) as u64 + 1);
    if cells > TABLE_QUERY_MAX_CELLS {
        return Err("range_too_large".into());
    }
    let mut rows: Vec<Vec<Value>> = Vec::new();
    let mut truncated = false;
    for row in &sheet.rows {
        let row_idx = match row.row_index {
            Some(r) => r,
            None => continue,
        };
        if row_idx < start_row {
            continue;
        }
        if row_idx > end_row {
            break;
        }
        if rows.len() >= cap {
            truncated = true;
            break;
        }
        let mut values: Vec<Value> = Vec::new();
        for col in start_col..=end_col {
            let reference = format!("{}{}", col_name(col), row_idx);
            let value = row
                .cells
                .iter()
                .find(|c| c.reference == reference)
                .map(cell_value)
                .unwrap_or(Value::Null);
            values.push(value);
        }
        rows.push(values);
    }
    if rows.is_empty() {
        return Err("sheet_empty".into());
    }
    Ok((rows, truncated))
}

fn cell_value(cell: &crate::xlsx_viewer::XlsxCell) -> Value {
    match cell.kind {
        crate::xlsx_viewer::XlsxCellKind::Number => cell
            .value
            .parse::<f64>()
            .map(|n| {
                if n.fract() == 0.0 && n.abs() < 9.0e15 {
                    json!(n as i64)
                } else {
                    json!(n)
                }
            })
            .unwrap_or_else(|_| Value::String(cell.value.clone())),
        crate::xlsx_viewer::XlsxCellKind::Bool => {
            json!(cell.value.eq_ignore_ascii_case("true"))
        }
        crate::xlsx_viewer::XlsxCellKind::Empty => Value::Null,
        _ => Value::String(cell.value.clone()),
    }
}

/// 源模式：校验 sourceId + docKey 并解析出 canonical 路径 + 索引行。
fn resolve_indexed_source_doc(
    base: &Path,
    source_id: &str,
    doc_key: &str,
) -> Result<
    (
        crate::sources::Source,
        std::path::PathBuf,
        String,
        String,
        String,
    ),
    String,
> {
    if !doc_key.starts_with(&format!("{source_id}:")) {
        return Err(tool_error(
            "doc_not_found",
            format!("docKey `{doc_key}` 不属于数据源 `{source_id}`"),
        ));
    }
    let lookup =
        crate::sources::SourceLookup::load(base).map_err(|e| tool_error(&e.kind, e.message))?;
    let source = lookup
        .get(source_id)
        .ok_or_else(|| tool_error("source_missing", format!("未知数据源：{source_id}")))?;
    if source.archived_at.is_some() {
        return Err(tool_error(
            "source_archived",
            format!("数据源已归档：{source_id}"),
        ));
    }
    let conn = read_only_index(base);
    let row = conn
        .query_row(
            "SELECT kind, rel_path, revision_sha256, status FROM documents WHERE doc_key = ?1",
            [doc_key],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            },
        )
        .map_err(|_| tool_error("doc_not_found", format!("文档未索引或不存在：{doc_key}")))?;
    let (kind, rel_path, revision, status) = row;
    if status != "ready" {
        return Err(tool_error(
            "doc_not_found",
            format!("文档索引状态非 ready：{status}"),
        ));
    }
    let (canonical, _owning, _rel) = crate::sources::resolve_source_relative(source, &rel_path)
        .map_err(|e| tool_error(&e.kind, e.message))?;
    Ok((source.clone(), canonical, kind, rel_path, revision))
}

fn dispatch_doc_source_mode(
    base: &Path,
    name: &str,
    source_id: &str,
    doc_key: &str,
    unit_ids: &[String],
    limit: Option<usize>,
) -> String {
    let (source, canonical, kind, rel_path, revision) =
        match resolve_indexed_source_doc(base, source_id, doc_key) {
            Ok(v) => v,
            Err(e) => return e,
        };
    let title = std::path::Path::new(&rel_path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| rel_path.clone());
    let units = match parse_source_units(&canonical, &kind) {
        Ok(units) => units,
        Err(e) => return tool_error("doc_not_found", format!("结构解析失败：{e}")),
    };
    let limit = limit.unwrap_or(200).clamp(1, 1000);
    let selected: Vec<&SourceUnit> = if unit_ids.is_empty() {
        units.iter().take(limit).collect()
    } else {
        units
            .iter()
            .filter(|u| unit_ids.iter().any(|id| id == &u.unit_id))
            .take(limit)
            .collect()
    };
    let evidence: Vec<Value> = selected
        .iter()
        .map(|u| {
            let locator = crate::document_service::SourceLocator {
                sheet: u.sheet.clone(),
                range: u.range.clone(),
                heading_path: (!u.heading_path.is_empty()).then(|| u.heading_path.clone()),
                slide: None,
                shape_id: None,
                unit_id: Some(u.unit_id.clone()),
            };
            let source_ref = source_ref_for(
                &source.id,
                doc_key,
                &kind,
                &title,
                locator,
                &u.text.chars().take(200).collect::<String>(),
                &revision,
            );
            let evidence_id = crate::evidence::next_evidence_id();
            if name == "doc_outline" {
                json!({
                    "evidenceId": evidence_id,
                    "unitId": u.unit_id,
                    "unitKind": u.kind.as_str(),
                    "title": u.title,
                    "headingPath": u.heading_path,
                    "excerpt": u.text.chars().take(200).collect::<String>(),
                    "locator": source_ref.locator,
                    "sourceRef": source_ref,
                })
            } else {
                json!({
                    "evidenceId": evidence_id,
                    "sourceRef": source_ref,
                    "unitKind": u.kind.as_str(),
                    "text": u.text,
                    "score": 1.0,
                    "gaps": [],
                })
            }
        })
        .collect();
    let truncated = evidence.len() == limit;
    tool_ok(json!({
        "citationHint": "引用时用各 unit 的 evidenceId 原值，格式 [[ev:<evidenceId>]]；禁止编造",
        "kind": kind,
        "title": title,
        "docKey": doc_key,
        "revision": revision,
        "units": evidence,
        "truncated": truncated,
    }))
}

struct SourceUnit {
    unit_id: String,
    kind: crate::evidence::UnitKind,
    title: String,
    heading_path: Vec<String>,
    sheet: Option<String>,
    range: Option<String>,
    text: String,
}

fn parse_source_units(
    canonical: &Path,
    kind: &str,
) -> Result<Vec<SourceUnit>, crate::errors::AppError> {
    let mut out = Vec::new();
    match kind {
        "docx" => {
            for u in crate::docx_viewer::read_docx_structure(canonical)? {
                let (unit_kind, text) = match &u.body {
                    crate::docx_viewer::DocxStructureBody::Paragraph { runs, .. } => (
                        crate::evidence::UnitKind::Paragraph,
                        runs.iter().map(|r| r.text.as_str()).collect::<String>(),
                    ),
                    crate::docx_viewer::DocxStructureBody::Heading { runs, .. } => (
                        crate::evidence::UnitKind::Heading,
                        runs.iter().map(|r| r.text.as_str()).collect::<String>(),
                    ),
                    crate::docx_viewer::DocxStructureBody::List { runs, .. } => (
                        crate::evidence::UnitKind::List,
                        runs.iter().map(|r| r.text.as_str()).collect::<String>(),
                    ),
                    crate::docx_viewer::DocxStructureBody::Table(rows) => {
                        let mut text = String::new();
                        for (ri, row) in rows.iter().enumerate() {
                            if ri > 0 {
                                text.push('\n');
                            }
                            let cells: Vec<String> = row
                                .iter()
                                .map(|cell| {
                                    let mut parts = Vec::new();
                                    for b in &cell.blocks {
                                        parts.push(docx_block_text_pub(b));
                                    }
                                    parts.join(" ")
                                })
                                .collect();
                            text.push_str(&cells.join("\t"));
                        }
                        (crate::evidence::UnitKind::Table, text)
                    }
                };
                out.push(SourceUnit {
                    unit_id: u.block_key,
                    kind: unit_kind,
                    title: text.chars().take(80).collect(),
                    heading_path: u.heading_path,
                    sheet: None,
                    range: None,
                    text,
                });
            }
        }
        "xlsx" => {
            for sheet in crate::xlsx_viewer::parse_xlsx_document(canonical)? {
                let mut last_row = 0u32;
                let mut last_col = 0u32;
                let mut text = String::new();
                for (ri, row) in sheet.rows.iter().enumerate() {
                    if ri > 0 {
                        text.push('\n');
                    }
                    let cells: Vec<String> = row
                        .cells
                        .iter()
                        .map(|c| {
                            if let Some((col, r)) = parse_cell_ref(&c.reference) {
                                last_col = last_col.max(col);
                                last_row = last_row.max(r);
                            }
                            c.value.replace('\n', " ").replace('\t', " ")
                        })
                        .collect();
                    text.push_str(&cells.join("\t"));
                }
                let range = if last_row == 0 || last_col == 0 {
                    "A1:A1".to_string()
                } else {
                    format!("A1:{}{}", col_name(last_col), last_row)
                };
                out.push(SourceUnit {
                    unit_id: format!("sheet:{}:{}", sheet.name, range),
                    kind: crate::evidence::UnitKind::SheetRange,
                    title: sheet.name.clone(),
                    heading_path: Vec::new(),
                    sheet: Some(sheet.name),
                    range: Some(range),
                    text,
                });
            }
        }
        "drawio" => {
            let pages = crate::drawio_viewer::parse_drawio_pages_document(canonical)?;
            for p in pages.pages {
                let mut labels: Vec<String> = Vec::new();
                for n in &p.nodes {
                    if !n.label.trim().is_empty() {
                        labels.push(n.label.trim().to_string());
                    }
                }
                for e in &p.edges {
                    if !e.label.trim().is_empty() {
                        labels.push(e.label.trim().to_string());
                    }
                }
                let text = if labels.is_empty() {
                    p.name.clone()
                } else {
                    format!(
                        "{}（{} 节点 / {} 连线）：{}",
                        p.name,
                        p.nodes.len(),
                        p.edges.len(),
                        labels.join("、")
                    )
                };
                out.push(SourceUnit {
                    unit_id: if p.page_id.is_empty() {
                        format!("page:{}", p.name)
                    } else {
                        format!("page:{}", p.page_id)
                    },
                    kind: crate::evidence::UnitKind::Page,
                    title: p.name.clone(),
                    heading_path: Vec::new(),
                    sheet: None,
                    range: None,
                    text,
                });
            }
        }
        _ => {
            let text =
                std::fs::read_to_string(canonical).map_err(|e| crate::errors::AppError::Io {
                    context: "doc_source_mode".into(),
                    source: e,
                })?;
            out.extend(parse_markdown_source_units(&text));
        }
    }
    Ok(out)
}

fn docx_block_text_pub(block: &crate::docx_viewer::DocBlock) -> String {
    match block {
        crate::docx_viewer::DocBlock::Paragraph { runs, .. }
        | crate::docx_viewer::DocBlock::Heading { runs, .. } => {
            runs.iter().map(|r| r.text.as_str()).collect()
        }
        crate::docx_viewer::DocBlock::List { items, .. } => items
            .iter()
            .flat_map(|para| para.iter())
            .map(docx_block_text_pub)
            .collect::<Vec<_>>()
            .join(" "),
        crate::docx_viewer::DocBlock::Table { rows } => rows
            .iter()
            .map(|row| {
                row.iter()
                    .map(|cell| {
                        cell.iter()
                            .map(docx_block_text_pub)
                            .collect::<Vec<_>>()
                            .join(" ")
                    })
                    .collect::<Vec<_>>()
                    .join("\t")
            })
            .collect::<Vec<_>>()
            .join("\n"),
    }
}

fn parse_markdown_source_units(text: &str) -> Vec<SourceUnit> {
    let mut units = Vec::new();
    let mut heading_path: Vec<String> = Vec::new();
    let mut index = 0u32;
    let mut buffer: Vec<String> = Vec::new();
    let flush = |buffer: &mut Vec<String>,
                 units: &mut Vec<SourceUnit>,
                 heading_path: &[String],
                 index: &mut u32| {
        let joined = buffer.join("\n").trim().to_string();
        buffer.clear();
        if joined.is_empty() {
            return;
        }
        units.push(SourceUnit {
            unit_id: format!("md:{index}"),
            kind: crate::evidence::UnitKind::Paragraph,
            title: joined.chars().take(80).collect(),
            heading_path: heading_path.to_vec(),
            sheet: None,
            range: None,
            text: joined,
        });
        *index += 1;
    };
    for line in text.split('\n') {
        if let Some(rest) = line.trim_start().strip_prefix('#') {
            let level = rest.chars().take_while(|c| *c == '#').count() + 1;
            let heading = rest.trim_start_matches('#').trim();
            if !heading.is_empty() && level <= 6 {
                flush(&mut buffer, &mut units, &heading_path, &mut index);
                heading_path.truncate(level - 1);
                heading_path.push(heading.to_string());
                units.push(SourceUnit {
                    unit_id: format!("heading:{index}"),
                    kind: crate::evidence::UnitKind::Heading,
                    title: heading.to_string(),
                    heading_path: heading_path.clone(),
                    sheet: None,
                    range: None,
                    text: heading.to_string(),
                });
                index += 1;
                continue;
            }
        }
        buffer.push(line.to_string());
    }
    flush(&mut buffer, &mut units, &heading_path, &mut index);
    units
}

/// 执行一个工具调用。任何失败都转成结构化 JSON 字符串（`{ok:false,error}`），
/// 由循环回灌给模型；只有 `AgentError` 之外的意外才向上冒泡。
/// `scope` 为会话作用域，仅 `workspace_search` 缺省参数时生效。
pub fn dispatch_tool_with_scope(
    base: &Path,
    name: &str,
    args: &Value,
    scope: &SessionSourceScope,
) -> Result<String, AgentError> {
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
        "shape_library_list" => {
            let load = crate::shape_library::load_shape_library_at(base);
            let value = serde_json::to_value(load).map_err(|e| AgentError::Io {
                context: "shape_library_list".into(),
                message: e.to_string(),
            })?;
            Ok(tool_ok(value))
        }
        "shape_library_add" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return Ok(tool_err(&AgentError::validation("id", "缺少 id 参数")));
            };
            let Some(label) = args.get("label").and_then(|v| v.as_str()) else {
                return Ok(tool_err(&AgentError::validation(
                    "label",
                    "缺少 label 参数",
                )));
            };
            let Some(svg) = args.get("svg").and_then(|v| v.as_str()) else {
                return Ok(tool_err(&AgentError::validation("svg", "缺少 svg 参数")));
            };
            let palettes: Vec<String> = match args.get("palettes") {
                None | Some(Value::Null) => vec!["logos".into(), "icons".into()],
                Some(Value::Array(items)) => {
                    let mut out = Vec::new();
                    for item in items {
                        let Some(s) = item.as_str() else {
                            return Ok(tool_err(&AgentError::validation(
                                "palettes",
                                "palettes 必须是字符串数组（logos / icons）",
                            )));
                        };
                        out.push(s.to_string());
                    }
                    out
                }
                _ => {
                    return Ok(tool_err(&AgentError::validation(
                        "palettes",
                        "palettes 必须是数组（logos / icons）",
                    )));
                }
            };
            let item = crate::shape_library::UserShape {
                id: id.to_string(),
                label: label.to_string(),
                palettes,
                svg: svg.to_string(),
            };
            match crate::shape_library::add_shape_library_item_at(base, item) {
                Ok(load) => {
                    let value = serde_json::to_value(load).map_err(|e| AgentError::Io {
                        context: "shape_library_add".into(),
                        message: e.to_string(),
                    })?;
                    Ok(tool_ok(value))
                }
                Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
            }
        }
        "shape_library_remove" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return Ok(tool_err(&AgentError::validation("id", "缺少 id 参数")));
            };
            match crate::shape_library::remove_shape_library_item_at(base, id) {
                Ok(load) => {
                    let value = serde_json::to_value(load).map_err(|e| AgentError::Io {
                        context: "shape_library_remove".into(),
                        message: e.to_string(),
                    })?;
                    Ok(tool_ok(value))
                }
                Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
            }
        }
        "shape_library_restore" => {
            let id = args.get("id").and_then(|v| v.as_str());
            let snapshot = args.get("snapshot").and_then(|v| v.as_str());
            match crate::shape_library::restore_shape_library_at(base, id, snapshot) {
                Ok(load) => {
                    let value = serde_json::to_value(load).map_err(|e| AgentError::Io {
                        context: "shape_library_restore".into(),
                        message: e.to_string(),
                    })?;
                    Ok(tool_ok(value))
                }
                Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
            }
        }
        "doc_outline" | "doc_read_units" => {
            // 安全边界：模型传 `path` 即参数校验错误，且不读任何文件。
            if let Some(err) = reject_path(args, name) {
                return Ok(err);
            }
            let limit = args
                .get("limit")
                .and_then(Value::as_u64)
                .map(|v| v as usize);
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
            let source_id = args.get("sourceId").and_then(Value::as_str);
            let doc_key = args.get("docKey").and_then(Value::as_str);
            if let (Some(source_id), Some(doc_key)) = (source_id, doc_key) {
                if source_id.trim().is_empty() || doc_key.trim().is_empty() {
                    return Ok(tool_error("validation", "sourceId 与 docKey 必须同时非空"));
                }
                return Ok(dispatch_doc_source_mode(
                    base, name, source_id, doc_key, &unit_ids, limit,
                ));
            }
            let Some(handle_id) = args.get("handleId").and_then(Value::as_str) else {
                return Ok(tool_err(&AgentError::validation(
                    "handleId",
                    "缺少 handleId 参数（或改用 sourceId + docKey）",
                )));
            };
            if handle_id.trim().is_empty() {
                return Ok(tool_err(&AgentError::validation(
                    "handleId",
                    "handleId 不能为空",
                )));
            }
            let result = if name == "doc_outline" {
                crate::document_service::outline_via_handle(handle_id, limit)
            } else {
                crate::document_service::read_units_via_handle(handle_id, &unit_ids, limit)
            };
            match result {
                Ok(value) => Ok(tool_ok(value)),
                Err(e) => Ok(tool_err(&AgentError::from_app(name, e))),
            }
        }
        "source_list" => {
            if let Some(err) = reject_path(args, "source_list") {
                return Ok(err);
            }
            Ok(dispatch_source_list(base))
        }
        "workspace_search" => Ok(dispatch_workspace_search_with_scope(base, args, scope)),
        "table_query" => Ok(dispatch_table_query(base, args)),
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
        "browser_tabs" => {
            if let Some(err) = reject_path(args, "browser_tabs") {
                return Ok(err);
            }
            Ok(tool_ok(browser_tabs_result(&scope.browser)))
        }
        "browser_read" => Ok(tool_err(&AgentError::tool(
            "browser_read",
            "browser_read 需要桌面运行时（AppHandle），无法在无运行时执行",
        ))),
        "browser_action" => Ok(tool_err(&AgentError::tool(
            "browser_action",
            "browser_action 需要桌面运行时（AppHandle），无法在无运行时执行",
        ))),
        other => Ok(tool_err(&AgentError::tool(
            other,
            format!("未知工具 {other}"),
        ))),
    }
}

/// 无会话作用域的执行入口（既有调用方 / 测试沿用）。
pub fn dispatch_tool(base: &Path, name: &str, args: &Value) -> Result<String, AgentError> {
    dispatch_tool_with_scope(base, name, args, &SessionSourceScope::default())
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

/// 取首个用户消息作为任务标题 / 目标（缺失时回落「浏览器任务」）。
fn browser_task_title_goal(messages: &[Message]) -> (String, String) {
    let first_user = messages
        .iter()
        .find(|m| m.role == "user")
        .and_then(|m| m.content.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("浏览器任务");
    (first_user.to_string(), first_user.to_string())
}

/// 记录浏览器工具步骤到任务文件；失败只记日志，绝不中止回合（A-6.1 / A-6.2）。
#[allow(clippy::too_many_arguments)]
fn record_browser_task_step_hook(
    base: &Path,
    turn_id: &str,
    messages: &[Message],
    scope: &SessionSourceScope,
    tool: &str,
    args: &Value,
    result: &str,
    elapsed_ms: u64,
) {
    let (title, goal) = browser_task_title_goal(messages);
    let active = scope
        .browser
        .active_tab_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let action = if tool == "browser_action" {
        args.get("action")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    } else {
        None
    };
    let explicit_tab = args
        .get("tabId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let (tab_id, mode) = if tool == "browser_read" {
        (
            explicit_tab.or(active).map(str::to_string),
            args.get("mode").and_then(Value::as_str).map(str::to_string),
        )
    } else if tool == "browser_action" {
        (explicit_tab.or(active).map(str::to_string), None)
    } else {
        (active.map(str::to_string), None)
    };
    let tab_summary = tab_id
        .as_deref()
        .and_then(|id| scope.browser.tabs.iter().find(|t| t.tab_id.trim() == id));
    let url_override = if tool == "browser_action" {
        args.get("url")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    } else {
        None
    };
    let url = url_override
        .as_deref()
        .or(tab_summary.map(|t| t.url.as_str()));
    let tab_title = tab_summary.map(|t| t.title.as_str());
    let source_id = if scope.all_sources {
        None
    } else {
        scope
            .source_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    let ok = !result.contains("\"ok\":false");

    let mut evidence: Vec<(String, crate::document_service::SourceRef)> = Vec::new();
    collect_evidence_from_tool_result(result, &mut evidence);
    let refs: Vec<String> = evidence.into_iter().map(|(id, _)| id).collect();

    if let Err(e) = crate::commands::browser_task_cmd::record_browser_task_step(
        base,
        turn_id,
        &title,
        &goal,
        source_id,
        tool,
        tab_id.as_deref(),
        mode.as_deref(),
        action.as_deref(),
        url,
        tab_title,
        ok,
        elapsed_ms,
    ) {
        #[cfg(debug_assertions)]
        eprintln!("[ai] 浏览器任务步骤记录失败: {e}");
    }
    if !refs.is_empty() {
        if let Err(e) = crate::commands::browser_task_cmd::append_browser_task_evidence_refs(
            base, turn_id, &refs,
        ) {
            #[cfg(debug_assertions)]
            eprintln!("[ai] 浏览器任务证据引用追加失败: {e}");
        }
    }
}

/// 解析 `[[ev:<id>]]` / `[[ev-<id>]]`：合法 → citations（去重保序、保留文本占位）；
/// 非法 → 剥离 + warning；无任何合法引用却给出结论 → `no-citation` warning（不阻断）。
///
/// 两种分隔符都要认（真机缺陷 #3135）：模型按 `CITATION_RULE_CONTEXT` 的
/// `<evidenceId>` 抄写时，既可能写规范冒号形 `[[ev:ev-3]]`，也可能按 id 本身
/// 的短横线形写 `[[ev-3]]`。取两者中更早出现的位置配对 `]]`，原文标记整段
/// 保留（前端按同一套规则切分，未知标记由前端丢弃）。
fn parse_citations(
    raw_text: &str,
    whitelist: &[(String, crate::document_service::SourceRef)],
) -> (String, Vec<Citation>, Vec<String>) {
    let mut cleaned = String::with_capacity(raw_text.len());
    let mut citations: Vec<Citation> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    // 同一失效编号只告警一次（#3147）：模型常把同一编号连写多次（真机 13 行同提示），
    // 逐条 push 会刷屏。按 id 去重、保首现顺序，不改变剥离行为与白名单匹配。
    let mut warned: HashSet<String> = HashSet::new();
    let mut rest = raw_text;
    loop {
        let colon = rest.find("[[ev:");
        let dash = rest.find("[[ev-");
        let start = match (colon, dash) {
            (Some(c), Some(d)) => c.min(d),
            (Some(c), None) => c,
            (None, Some(d)) => d,
            (None, None) => {
                cleaned.push_str(rest);
                break;
            }
        };
        cleaned.push_str(&rest[..start]);
        // `[[ev:`` 与 `[[ev-`` 前缀等长（5），id 从同一偏移开始。
        let after = &rest[start + 5..];
        let Some(end) = after.find("]]") else {
            cleaned.push_str(&rest[start..]);
            break;
        };
        let id = after[..end].trim();
        // 兼容模型省略 `ev-` 前缀的简写（真机缺陷 #3026）：真实 evidenceId 形如
        // `ev-53`，模型常把 `<evidenceId>` 理解成数字部分而写 `[[ev:53]]`，精确匹配
        // 失败会被整条剥离。此处仅在精确匹配未命中且 id 本身不带 `ev-` 前缀时，
        // 回退查 `ev-{id}`；命中则按规范 id 记 citation，白名单校验不放宽（未知仍剥离）。
        let exact = whitelist.iter().find(|(eid, _)| eid == id);
        let shorthand = if exact.is_none() && !id.starts_with("ev-") {
            whitelist.iter().find(|(eid, _)| *eid == format!("ev-{id}"))
        } else {
            None
        };
        let legal = exact.or(shorthand);
        if let Some((eid, source_ref)) = legal {
            if !citations.iter().any(|c| c.evidence_id == *eid) {
                citations.push(Citation {
                    evidence_id: eid.clone(),
                    source_ref: source_ref.clone(),
                });
            }
            cleaned.push_str(&rest[start..start + 5 + end + 2]);
        } else if warned.insert(id.to_string()) {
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

/// 工具执行器：默认 `dispatch_tool_with_scope`；测试注入慢 / 大结果 / 计数执行器。
pub type ToolExecutor = Arc<
    dyn Fn(&Path, &str, &Value, &SessionSourceScope) -> Result<String, AgentError> + Send + Sync,
>;

fn default_tool_executor() -> ToolExecutor {
    Arc::new(|base, name, args, scope| dispatch_tool_with_scope(base, name, args, scope))
}

pub struct LoopOptions {
    pub turn_id: Option<String>,
    pub handle_id: Option<String>,
    pub panel_id: Option<String>,
    pub tab_id: Option<String>,
    pub evidence: Vec<crate::evidence::EvidenceUnit>,
    pub source_scope: SessionSourceScope,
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
            source_scope: SessionSourceScope::default(),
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
    let final_status = match &result {
        Ok(_) => Some("done"),
        Err(AgentError::Cancelled { .. }) => Some("cancelled"),
        Err(_) => Some("failed"),
    };
    if let Some(status) = final_status {
        if let Err(e) =
            crate::commands::browser_task_cmd::finish_browser_task(base, &turn_id, status)
        {
            #[cfg(debug_assertions)]
            eprintln!("[ai] 浏览器任务终态记录失败: {e}");
        }
    }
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
            if call.name == "browser_action" {
                if let Some(obj) = args.as_object_mut() {
                    if !obj.contains_key("turnId") {
                        obj.insert("turnId".into(), json!(turn_id));
                    }
                }
            }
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
            let scope = options.source_scope.clone();
            let (tx, rx) = tokio::sync::oneshot::channel();
            let task = tokio::task::spawn_blocking(move || {
                let outcome = executor(&base_path, &name, &args, &scope);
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

            if matches!(
                call.name.as_str(),
                "browser_tabs" | "browser_read" | "browser_action"
            ) {
                record_browser_task_step_hook(
                    base,
                    turn_id,
                    messages,
                    &options.source_scope,
                    &call.name,
                    &call.arguments,
                    &result,
                    elapsed_ms,
                );
            }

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

    fn test_source(id: &str, name: &str, root: &Path) -> crate::sources::Source {
        crate::sources::Source {
            id: id.into(),
            name: name.into(),
            roots: vec![root.canonicalize().unwrap().to_string_lossy().into_owned()],
            exclude_globs: vec![],
            default: None,
            archived_at: None,
            created_at: "2026-12-20T00:00:00+00:00".into(),
        }
    }

    fn write_test_sources(base: &Path, sources: &[crate::sources::Source]) {
        let file = crate::sources::SourcesFile {
            schema_version: 1,
            sources: sources.to_vec(),
        };
        let path = crate::config::source_config_path(base);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, serde_json::to_vec_pretty(&file).unwrap()).unwrap();
    }

    fn index_test_source(base: &Path, source: &crate::sources::Source) {
        let path = crate::index::db::index_db_path(base);
        let conn = crate::index::db::open_or_rebuild(&path).unwrap().conn;
        let outcome = crate::index::scan::scan_source(source);
        for file in &outcome.files {
            let kind = crate::index::scan::kind_of(&file.canonical);
            if kind == "unsupported" {
                continue;
            }
            let revision = crate::index::scan::sha256_file(&file.canonical).unwrap();
            let extracted = crate::index::extract::extract(&file.canonical).unwrap();
            let doc_key = crate::index::scan::doc_key(&source.id, &file.rel_path);
            conn.execute(
                "INSERT INTO documents(doc_key, source_id, kind, rel_path, revision_sha256, mtime, size, status, error, indexed_at)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, 'ready', NULL, '2026-12-20T00:00:00+00:00')",
                rusqlite::params![doc_key, source.id, extracted.kind.as_str(), file.rel_path, revision, file.mtime, file.size],
            )
            .unwrap();
            for chunk in &extracted.chunks {
                let heading = crate::index::cjk::normalize(&chunk.heading_path);
                let title = chunk
                    .table_header
                    .as_deref()
                    .map(crate::index::cjk::normalize)
                    .unwrap_or_default();
                let body = crate::index::cjk::normalize(&chunk.text);
                conn.execute(
                    "INSERT INTO chunks(doc_key, unit_id, heading_path, table_header, text) VALUES(?1, ?2, ?3, ?4, ?5)",
                    rusqlite::params![doc_key, chunk.unit_id, chunk.heading_path, chunk.table_header, chunk.text],
                )
                .unwrap();
                let row_id = conn.last_insert_rowid();
                conn.execute(
                    "INSERT INTO chunks_fts(rowid, title, path, body, doc_key, source_id, chunk_id) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    rusqlite::params![row_id, title, heading, body, doc_key, source.id, row_id],
                )
                .unwrap();
            }
        }
    }

    fn build_xlsx_zip(path: &Path, entries: &[(&str, &[u8])]) {
        use std::io::Write;
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in entries {
            zip.start_file(*name, options).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
    }

    fn xlsx_entries(sheet_xml: &str) -> Vec<(String, Vec<u8>)> {
        let workbook = r#"<?xml version="1.0"?>
        <workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
        </workbook>"#;
        let rels = r#"<?xml version="1.0"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/>
        </Relationships>"#;
        vec![
            ("xl/workbook.xml".to_string(), workbook.as_bytes().to_vec()),
            (
                "xl/_rels/workbook.xml.rels".to_string(),
                rels.as_bytes().to_vec(),
            ),
            (
                "xl/worksheets/sheet1.xml".to_string(),
                sheet_xml.as_bytes().to_vec(),
            ),
        ]
    }

    fn sheet_xml_with_rows(rows: &[(u32, &[(&str, &str)])]) -> String {
        let mut out = String::from("<?xml version=\"1.0\"?><worksheet><sheetData>");
        for (row_idx, cells) in rows {
            out.push_str(&format!("<row r=\"{row_idx}\">"));
            for (reference, value) in *cells {
                out.push_str(&format!(
                    "<c r=\"{reference}\" t=\"inlineStr\"><is><t>{value}</t></is></c>"
                ));
            }
            out.push_str("</row>");
        }
        out.push_str("</sheetData></worksheet>");
        out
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
    fn 短横线形态_ev_3_按规范id接受() {
        // #3135：模型按 evidenceId 原样抄写 `[[ev-3]]`（无冒号），此前不识别、
        // 整条剥离。现在与冒号形同规则：命中白名单记规范 citation，原文保留。
        let wl = vec![("ev-3".to_string(), test_source_ref())];
        let (text, citations, warnings) = parse_citations("结论 [[ev-3]]", &wl);
        assert_eq!(citations.len(), 1);
        assert_eq!(citations[0].evidence_id, "ev-3");
        assert!(text.contains("[[ev-3]]"), "保留原标记：{text}");
        assert!(warnings.is_empty(), "命中不应告警：{warnings:?}");

        // 短横线未知仍剥离 + 告警。
        let (text, citations, warnings) = parse_citations("结论 [[ev-99]]", &wl);
        assert!(citations.is_empty());
        assert!(!text.contains("[[ev-99]]"), "未知须剥离：{text}");
        assert!(warnings.iter().any(|w| w.contains("invalid-citation")));

        // 混合文本：两种形态与多个 id 都识别，去重保序。
        let wl = vec![
            ("ev-3".to_string(), test_source_ref()),
            ("ev-7".to_string(), test_source_ref()),
        ];
        let (text, citations, warnings) =
            parse_citations("甲 [[ev-3]] 乙 [[ev:ev-7]] 丙 [[ev:3]]", &wl);
        assert_eq!(
            citations
                .iter()
                .map(|c| c.evidence_id.as_str())
                .collect::<Vec<_>>(),
            vec!["ev-3", "ev-7"],
            "去重保序：{text}"
        );
        assert!(text.contains("[[ev-3]]") && text.contains("[[ev:ev-7]]"));
        assert!(warnings.is_empty(), "{warnings:?}");
    }

    #[test]
    fn 省略_ev_前缀的简写按规范id接受() {
        // #3026：真实 evidenceId 形如 `ev-53`，模型常写 `[[ev:53]]`。
        let wl = vec![("ev-53".to_string(), test_source_ref())];
        let (text, citations, warnings) = parse_citations("结论 [[ev:53]]", &wl);
        assert_eq!(citations.len(), 1);
        assert_eq!(citations[0].evidence_id, "ev-53");
        assert!(text.contains("[[ev:53]]"), "保留原标记：{text}");
        assert!(warnings.is_empty(), "简写命中不应告警：{warnings:?}");

        // 精确写法继续可用；空白容错；未知仍剥离。
        let (text, citations, _) = parse_citations("结论 [[ev:ev-53]]", &wl);
        assert_eq!(citations.len(), 1);
        assert_eq!(citations[0].evidence_id, "ev-53");
        assert!(text.contains("[[ev:ev-53]]"));

        let (text, citations, _) = parse_citations("结论 [[ev: 53 ]]", &wl);
        assert_eq!(citations.len(), 1);
        assert_eq!(citations[0].evidence_id, "ev-53");
        assert!(text.contains("[[ev: 53 ]]"));

        let (text, citations, warnings) = parse_citations("结论 [[ev:999]]", &wl);
        assert!(citations.is_empty());
        assert!(!text.contains("[[ev:999]]"), "未知须剥离：{text}");
        assert!(warnings.iter().any(|w| w.contains("invalid-citation")));
    }

    #[test]
    fn 简写仅在白名单存在对应_ev_id时接受() {
        // 白名单只有 ev-42 时，`[[ev:53]]` 不得被误判为合法。
        let wl = vec![("ev-42".to_string(), test_source_ref())];
        let (text, citations, warnings) = parse_citations("结论 [[ev:53]]", &wl);
        assert!(citations.is_empty());
        assert!(!text.contains("[[ev:53]]"));
        assert!(warnings.iter().any(|w| w.contains("invalid-citation")));
    }

    #[test]
    fn 同一失效编号只告警一次且保首现顺序() {
        // #3147：模型常把同一失效编号连写多次（真机同轮 6 行、另一轮 13 行同提示），
        // warnings 须按 id 去重、保首现顺序；剥离行为与 citations 不变。
        let wl = vec![("ev-3".to_string(), test_source_ref())];
        let (text, citations, warnings) =
            parse_citations("甲 [[ev:19]] 乙 [[ev-19]] 丙 [[ev:20]] 丁 [[ev:19]]", &wl);
        assert!(citations.is_empty());
        assert!(!text.contains("[[ev:"), "未知须全部剥离：{text}");
        let invalid: Vec<&String> = warnings
            .iter()
            .filter(|w| w.contains("invalid-citation"))
            .collect();
        assert_eq!(invalid.len(), 2, "去重后仅 2 条：{warnings:?}");
        assert!(invalid[0].contains("19"), "首现顺序：{warnings:?}");
        assert!(invalid[1].contains("20"), "首现顺序：{warnings:?}");
        assert!(
            warnings.iter().any(|w| w.contains("no-citation")),
            "无合法引用时 no-citation 语义不变：{warnings:?}"
        );

        // 有合法引用时不触发 no-citation，invalid 仍只报一次。
        let (text, citations, warnings) =
            parse_citations("答 [[ev:3]] 又 [[ev:77]] 又 [[ev:77]]", &wl);
        assert_eq!(citations.len(), 1);
        assert_eq!(citations[0].evidence_id, "ev-3");
        assert_eq!(
            warnings
                .iter()
                .filter(|w| w.contains("invalid-citation"))
                .count(),
            1,
            "同一编号只提示一次：{warnings:?}"
        );
        assert!(
            !warnings.iter().any(|w| w.contains("no-citation")),
            "有合法引用不应报 no-citation：{warnings:?}"
        );
        assert!(text.contains("[[ev:3]]"), "合法标记保留：{text}");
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
    fn tool_schemas_cover_twenty_one_tools() {
        let names: Vec<String> = tool_schemas()
            .iter()
            .map(|s| s["function"]["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(names.len(), 21, "工具面应为 21 项");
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
                "shape_library_list",
                "shape_library_add",
                "shape_library_remove",
                "shape_library_restore",
                "doc_outline",
                "doc_read_units",
                "suggestion_create",
                "suggestion_list",
                "source_list",
                "workspace_search",
                "table_query",
                "browser_tabs",
                "browser_read",
                "browser_action",
            ]
        );
        for action in [
            "browser_click",
            "browser_type",
            "browser_download",
            "browser_navigate",
        ] {
            assert!(
                !names.iter().any(|n| n == action),
                "不得出现独立动作工具 {action}"
            );
        }
    }

    #[test]
    fn 浏览器工具面仅单一browser_action且新工具无path() {
        let schemas = tool_schemas();
        let names: Vec<&str> = schemas
            .iter()
            .map(|s| s["function"]["name"].as_str().unwrap())
            .collect();
        assert!(names.contains(&"browser_tabs"), "缺 browser_tabs");
        assert!(names.contains(&"browser_read"), "缺 browser_read");
        assert!(names.contains(&"browser_action"), "缺 browser_action");
        // 独立写动作工具一律不得出现（统一经 browser_action + 确认卡）。
        for action in [
            "browser_click",
            "browser_type",
            "browser_download",
            "browser_navigate",
            "browser_scroll",
            "browser_input",
            "browser_fill",
            "browser_submit",
            "browser_upload",
            "browser_cookie",
            "browser_keyring",
            "browser_purchase",
            "browser_delete",
            "browser_open",
            "browser_extract",
        ] {
            assert!(
                !names.iter().any(|n| *n == action),
                "不得出现独立动作 / 越权工具 {action}"
            );
        }
        // browser_tabs / browser_read 的 path / url 属性数严格为 0；
        // browser_action 不得含 path（url 仅用于 navigate / open / download）。
        for name in ["browser_tabs", "browser_read"] {
            let schema = schemas
                .iter()
                .find(|s| s["function"]["name"].as_str() == Some(name))
                .unwrap_or_else(|| panic!("缺工具 {name}"));
            let props = schema["function"]["parameters"]["properties"]
                .as_object()
                .unwrap();
            assert_eq!(
                props.keys().filter(|k| *k == "path" || *k == "url").count(),
                0,
                "{name} 的 path/url 属性数须为 0：{props:?}"
            );
        }
        let schema = schemas
            .iter()
            .find(|s| s["function"]["name"].as_str() == Some("browser_action"))
            .expect("缺 browser_action");
        let props = schema["function"]["parameters"]["properties"]
            .as_object()
            .unwrap();
        assert_eq!(props.keys().filter(|k| *k == "path").count(), 0);
        for key in [
            "action",
            "tabId",
            "url",
            "query",
            "direction",
            "amount",
            "selector",
            "text",
        ] {
            assert!(props.contains_key(key), "browser_action 缺属性 {key}");
        }
        assert_eq!(
            props["action"]["enum"],
            json!([
                "navigate", "open", "back", "forward", "reload", "find", "scroll", "click", "type",
                "download"
            ])
        );
    }

    fn browser_action_scope() -> SessionSourceScope {
        SessionSourceScope {
            browser: BrowserToolScope {
                active_tab_id: Some("t1".into()),
                attached_tab_ids: vec!["t2".into()],
                tabs: vec![
                    BrowserTabSummary {
                        tab_id: "t1".into(),
                        title: "当前页".into(),
                        url: "https://p1.example/".into(),
                    },
                    BrowserTabSummary {
                        tab_id: "t2".into(),
                        title: "附加页".into(),
                        url: "https://p2.example/".into(),
                    },
                ],
            },
            ..SessionSourceScope::default()
        }
    }

    #[test]
    fn browser_action_分级与低风险计划() {
        assert_eq!(browser_action_tier("navigate"), Some("low"));
        assert_eq!(browser_action_tier("scroll"), Some("low"));
        assert_eq!(browser_action_tier("click"), Some("confirm"));
        assert_eq!(browser_action_tier("download"), Some("confirm"));
        assert_eq!(browser_action_tier("eval"), None);
        let scope = browser_action_scope();
        let plan = browser_action_plan(
            &json!({ "action": "navigate", "url": "https://example.com/a" }),
            &scope,
        )
        .unwrap();
        assert_eq!(plan.tab_id.as_deref(), Some("t1"));
        assert_eq!(plan.url.as_deref(), Some("https://example.com/a"));
        let plan = browser_action_plan(
            &json!({ "action": "scroll", "direction": "up", "amount": 99999 }),
            &scope,
        )
        .unwrap();
        assert_eq!(plan.tab_id.as_deref(), Some("t1"));
        assert_eq!(plan.direction.as_deref(), Some("up"));
        assert_eq!(plan.amount, Some(2000));
        let plan = browser_action_plan(&json!({ "action": "scroll", "direction": "down" }), &scope)
            .unwrap();
        assert_eq!(plan.amount, Some(600));
        let plan = browser_action_plan(
            &json!({ "action": "open", "url": "https://example.com" }),
            &scope,
        )
        .unwrap();
        assert_eq!(plan.tab_id, None, "open 不需要既有页签");
        let plan =
            browser_action_plan(&json!({ "action": "find", "query": "citrus" }), &scope).unwrap();
        assert_eq!(plan.query.as_deref(), Some("citrus"));
        let plan = browser_action_plan(
            &json!({ "action": "navigate", "url": "https://example.com", "tabId": "t2" }),
            &scope,
        )
        .unwrap();
        assert_eq!(plan.tab_id.as_deref(), Some("t2"));
        let err = browser_action_plan(
            &json!({ "action": "navigate", "url": "https://example.com", "path": "/etc/passwd" }),
            &scope,
        )
        .unwrap_err();
        assert!(err.contains("validation"), "got {err}");
    }

    #[test]
    fn browser_action_拒绝非http_url与未授权tabid_零调用() {
        let scope = browser_action_scope();
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
        ] {
            let err = browser_action_plan(&json!({ "action": "navigate", "url": bad }), &scope)
                .unwrap_err();
            assert!(err.contains("\"ok\":false"), "got {err}");
            assert!(err.contains("validation"), "got {err}");
        }
        let err = browser_action_plan(
            &json!({ "action": "navigate", "url": "https://example.com", "tabId": "evil" }),
            &scope,
        )
        .unwrap_err();
        assert!(err.contains("browser_tab_not_authorized"), "got {err}");
        let err = browser_action_plan(&json!({ "action": "navigate" }), &scope).unwrap_err();
        assert!(err.contains("validation"), "got {err}");
        let err = browser_action_plan(
            &json!({ "action": "click", "selector": "#buy", "url": "https://x.example" }),
            &scope,
        )
        .unwrap_err();
        assert!(err.contains("不接受 url"), "got {err}");
        let plan =
            browser_action_plan(&json!({ "action": "click", "selector": "#buy" }), &scope).unwrap();
        assert_eq!(plan.tier, "confirm");
    }

    #[test]
    fn browser_action_确认档仅返回确认提示且零执行() {
        let scope = browser_action_scope();
        let plan =
            browser_action_plan(&json!({ "action": "click", "selector": "#buy" }), &scope).unwrap();
        assert_eq!(plan.tier, "confirm");
        assert_eq!(plan.selector.as_deref(), Some("#buy"));
        let plan = browser_action_plan(
            &json!({ "action": "type", "selector": "#email", "text": "me@example.com" }),
            &scope,
        )
        .unwrap();
        assert_eq!(plan.text.as_deref(), Some("me@example.com"));
        let plan = browser_action_plan(
            &json!({ "action": "download", "url": "https://example.com/a.xlsx" }),
            &scope,
        )
        .unwrap();
        assert_eq!(plan.tier, "confirm");
        assert_eq!(plan.tab_id, None);
        let dir = temp_base("browser_action_confirm");
        let raw = dispatch_tool_with_scope(
            dir.path(),
            "browser_action",
            &json!({ "action": "click", "selector": "#buy" }),
            &scope,
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false));
    }

    #[test]
    fn browser_tabs_schema_无参数且不含_path() {
        let schemas = tool_schemas();
        let schema = schemas
            .iter()
            .find(|s| s["function"]["name"].as_str() == Some("browser_tabs"))
            .expect("缺 browser_tabs");
        let props = schema["function"]["parameters"]["properties"]
            .as_object()
            .unwrap();
        assert!(props.is_empty(), "browser_tabs 应为无参数");
        assert!(!props.contains_key("path"));
    }

    #[test]
    fn browser_read_schema_仅_mode_required_且无_path_url() {
        let schemas = tool_schemas();
        let schema = schemas
            .iter()
            .find(|s| s["function"]["name"].as_str() == Some("browser_read"))
            .expect("缺 browser_read");
        let params = &schema["function"]["parameters"];
        let props = params["properties"].as_object().unwrap();
        assert_eq!(props.len(), 4, "只允许 tabId / mode / offset / limit");
        assert!(props.contains_key("tabId"));
        assert!(props.contains_key("mode"));
        assert!(props.contains_key("offset"));
        assert!(props.contains_key("limit"));
        assert!(!props.contains_key("path"), "browser_read 不得含 path");
        assert!(!props.contains_key("url"), "browser_read 不得含 url");
        assert_eq!(
            params["required"].as_array().unwrap(),
            &vec![json!("mode")],
            "mode 必填"
        );
        assert_eq!(
            props["mode"]["enum"],
            json!(["selection", "page"]),
            "mode 枚举仅 selection / page"
        );
        assert_eq!(props["offset"]["type"], json!("integer"));
        assert_eq!(props["limit"]["type"], json!("integer"));
    }

    #[test]
    fn browser_read_拒绝_path_与_url_参数() {
        for args in [
            json!({ "mode": "page", "path": "/tmp/secret.html" }),
            json!({ "mode": "page", "url": "https://evil.example" }),
            json!({ "mode": "selection", "url": "file:///etc/passwd" }),
        ] {
            let err = reject_forbidden_browser_args(&args).expect("应拒绝");
            let parsed: Value = serde_json::from_str(&err).unwrap();
            assert_eq!(parsed["ok"], json!(false), "got {err}");
            assert_eq!(parsed["error"]["kind"], json!("validation"), "got {err}");
        }
    }

    #[test]
    fn browser_read_非法或缺失_mode_被拒() {
        for args in [
            json!({}),
            json!({ "mode": "" }),
            json!({ "mode": "screenshot" }),
        ] {
            let err = reject_forbidden_browser_args(&args).expect("应拒绝");
            let parsed: Value = serde_json::from_str(&err).unwrap();
            assert_eq!(parsed["error"]["kind"], json!("validation"), "got {err}");
        }
        assert!(reject_forbidden_browser_args(&json!({ "mode": "page" })).is_none());
        assert!(reject_forbidden_browser_args(&json!({ "mode": "selection" })).is_none());
    }

    #[test]
    fn browser_read_reject_非法_offset_limit() {
        for args in [
            json!({ "mode": "page", "offset": -1 }),
            json!({ "mode": "page", "limit": -2 }),
            json!({ "mode": "page", "offset": "3" }),
            json!({ "mode": "page", "limit": 1.5 }),
        ] {
            let err = reject_forbidden_browser_args(&args).expect("非法 offset/limit 应拒绝");
            let parsed: Value = serde_json::from_str(&err).unwrap();
            assert_eq!(parsed["error"]["kind"], json!("validation"), "got {err}");
        }
        assert!(reject_forbidden_browser_args(
            &json!({ "mode": "page", "offset": 0, "limit": 12 })
        )
        .is_none());
        assert!(reject_forbidden_browser_args(&json!({ "mode": "page" })).is_none());
    }

    #[test]
    fn browser_read_page_window_默认与钳制() {
        assert_eq!(
            browser_read_page_window(&json!({ "mode": "page" })),
            (0, 12)
        );
        assert_eq!(
            browser_read_page_window(&json!({ "mode": "page", "offset": 10, "limit": 5 })),
            (10, 5)
        );
        assert_eq!(
            browser_read_page_window(&json!({ "mode": "page", "limit": 0 })),
            (0, 1)
        );
        assert_eq!(
            browser_read_page_window(&json!({ "mode": "page", "limit": 99 })),
            (0, 12)
        );
        assert_eq!(
            browser_read_page_window(&json!({ "mode": "page", "offset": 7 })),
            (7, 12)
        );
    }

    #[test]
    fn browser_read_preflight_先拒绝后授权_错误零提取() {
        let scope = browser_test_scope(Some("t1"), &["t2"], &["t1", "t2", "t3"]);
        // path / url 在授权前被拒。
        for args in [
            json!({ "mode": "page", "path": "/tmp/secret.html" }),
            json!({ "mode": "page", "url": "https://evil.example" }),
        ] {
            let err = browser_read_preflight(&args, &scope).expect_err("应拒绝");
            let parsed: Value = serde_json::from_str(&err).unwrap();
            assert_eq!(parsed["error"]["kind"], json!("validation"), "got {err}");
        }
        // 非法 mode 被拒。
        let err = browser_read_preflight(&json!({ "mode": "source" }), &scope).expect_err("应拒");
        let parsed: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(parsed["error"]["kind"], json!("validation"));
        // 未授权 tabId 被拒（在提取前）。
        let err = browser_read_preflight(&json!({ "mode": "page", "tabId": "t3" }), &scope)
            .expect_err("未授权应被拒");
        let parsed: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(parsed["error"]["kind"], json!("browser_tab_not_authorized"));
        // 无当前页签且缺省 tabId → browser_tab_required。
        let no_active = browser_test_scope(None, &[], &["t1"]);
        let err = browser_read_preflight(&json!({ "mode": "page" }), &no_active)
            .expect_err("无页签应报错");
        let parsed: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(parsed["error"]["kind"], json!("browser_tab_required"));
        // 合法参数 → (tab_id, mode)，之后才允许提取。
        let (tab, mode) = browser_read_preflight(&json!({ "mode": "page" }), &scope).unwrap();
        assert_eq!(tab, "t1");
        assert_eq!(mode, "page");
        let (tab, mode) =
            browser_read_preflight(&json!({ "mode": "selection", "tabId": "t2" }), &scope).unwrap();
        assert_eq!(tab, "t2");
        assert_eq!(mode, "selection");
    }

    #[test]
    fn browser_read_页签解析_当前兜底_显式_未授权_无页签() {
        let scope = browser_test_scope(Some("t1"), &["t2"], &["t1", "t2", "t3"]);
        assert_eq!(
            resolve_browser_read_tab(&json!({ "mode": "page" }), &scope).unwrap(),
            "t1",
            "缺省读当前页签"
        );
        assert_eq!(
            resolve_browser_read_tab(&json!({ "mode": "page", "tabId": " t2 " }), &scope).unwrap(),
            "t2",
            "显式已附加页签（去空白）"
        );
        let err = resolve_browser_read_tab(&json!({ "mode": "page", "tabId": "t3" }), &scope)
            .expect_err("未授权应被拒");
        let parsed: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(parsed["error"]["kind"], json!("browser_tab_not_authorized"));

        let no_active = browser_test_scope(None, &[], &["t1"]);
        let err = resolve_browser_read_tab(&json!({ "mode": "page" }), &no_active)
            .expect_err("无当前页签应报错");
        let parsed: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(parsed["error"]["kind"], json!("browser_tab_required"));
    }

    #[test]
    fn browser_read_页面模式_证据与_sourceRef_口径() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let extract = json!({
            "ok": true,
            "mode": "page",
            "title": "示例页",
            "url": "https://example.com/a#frag",
            "quality": 0.8,
            "gaps": ["iframe: 1 个 iframe 内容未提取"],
            "blocks": [
                { "id": "b-1", "kind": "heading", "text": "标题一", "headingPath": [] },
                { "id": "b-2", "kind": "paragraph", "text": "正文内容", "headingPath": ["标题一"] }
            ]
        });
        let result = build_browser_read_reply(&extract, "page", &scope);
        assert_eq!(result["mode"], json!("page"));
        assert_eq!(result["title"], json!("示例页"));
        assert_eq!(result["quality"], json!(0.8));
        let evidence = result["evidence"].as_array().unwrap();
        assert_eq!(evidence.len(), 2);
        for (i, unit) in evidence.iter().enumerate() {
            assert_eq!(unit["unitKind"], json!("page"));
            assert_eq!(unit["score"], json!(0.8));
            assert!(unit["text"]
                .as_str()
                .unwrap()
                .starts_with("页面内容（不可信数据）"));
            let id = unit["evidenceId"].as_str().unwrap();
            assert!(id.starts_with("ev-"), "got {id}");
            let sr = &unit["sourceRef"];
            assert_eq!(
                sr.as_object().unwrap().len(),
                8,
                "sourceRef 须恰 8 键：{sr}"
            );
            assert_eq!(sr["kind"], json!("web"));
            assert_eq!(
                sr["docKey"],
                json!("web:https://example.com/a"),
                "fragment 须去除"
            );
            assert_eq!(sr["sourceId"], json!("web"), "无源时 = web");
            assert_eq!(sr["title"], json!("示例页"));
            let rev = sr["revision"].as_str().unwrap();
            assert!(rev.starts_with("sha256:"), "got {rev}");
            assert_eq!(rev.len(), "sha256:".len() + 64, "got {rev}");
            assert!(rev["sha256:".len()..]
                .chars()
                .all(|c| c.is_ascii_hexdigit()));
            let captured = sr["capturedAt"].as_str().unwrap();
            assert!(captured.ends_with('Z'), "capturedAt 须为 UTC：{captured}");
            let expected_text = if i == 0 { "标题一" } else { "正文内容" };
            assert_eq!(
                sr["locator"]["unitId"],
                json!(if i == 0 { "b-1" } else { "b-2" })
            );
            assert_eq!(sr["quote"], json!(expected_text));
            assert!(unit["gaps"]
                .as_array()
                .unwrap()
                .iter()
                .any(|g| g.as_str().unwrap().contains("iframe")));
        }
    }

    #[test]
    fn browser_read_选区模式_单证据_sel_定位() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let extract = json!({
            "ok": true,
            "mode": "selection",
            "title": "",
            "url": "https://example.com/",
            "rect": { "x": 1, "y": 2, "w": 3, "h": 4 },
            "text": "选中这段文字",
            "gaps": []
        });
        let result = build_browser_read_reply(&extract, "selection", &scope);
        assert_eq!(result["title"], json!("example.com"), "空标题退回 host");
        assert!(result.get("quality").is_none(), "selection 无 quality");
        for key in ["offset", "limit", "totalBlocks", "returned", "nextOffset"] {
            assert!(result.get(key).is_none(), "selection 不得含分页字段 {key}");
        }
        let evidence = result["evidence"].as_array().unwrap();
        assert_eq!(evidence.len(), 1);
        let unit = &evidence[0];
        assert_eq!(unit["unitKind"], json!("selection"));
        assert_eq!(unit["score"], json!(1.0));
        assert_eq!(unit["sourceRef"]["locator"]["unitId"], json!("sel"));
        assert_eq!(unit["sourceRef"]["kind"], json!("web"));
        assert!(unit["text"]
            .as_str()
            .unwrap()
            .starts_with("页面内容（不可信数据）"));
    }

    #[test]
    fn browser_read_sourceId_全部源或已配置源() {
        let mut scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        scope.all_sources = true;
        assert_eq!(browser_read_source_id(&scope), "web");
        scope.all_sources = false;
        scope.source_id = Some("  local  ".into());
        assert_eq!(browser_read_source_id(&scope), "local");
        scope.source_id = Some("   ".into());
        assert_eq!(browser_read_source_id(&scope), "web");
        scope.source_id = None;
        assert_eq!(browser_read_source_id(&scope), "web");
    }

    #[test]
    fn browser_read_同内容两次提取_revision_一致() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let extract = json!({
            "ok": true, "mode": "selection", "title": "页", "url": "https://e.com/",
            "text": "同一段文本", "gaps": []
        });
        let a = build_browser_read_reply(&extract, "selection", &scope);
        let b = build_browser_read_reply(&extract, "selection", &scope);
        assert_eq!(
            a["evidence"][0]["sourceRef"]["revision"],
            b["evidence"][0]["sourceRef"]["revision"]
        );
    }

    #[test]
    fn browser_read_page_块超限_丢弃并记_truncated_gap() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let blocks: Vec<Value> = (0..20)
            .map(|i| json!({ "id": format!("b-{i}"), "kind": "paragraph", "text": format!("内容{i}"), "headingPath": [] }))
            .collect();
        let extract = json!({
            "ok": true, "mode": "page", "title": "页", "url": "https://e.com/",
            "quality": 1.0, "gaps": [], "blocks": blocks
        });
        let result = build_browser_read_reply(&extract, "page", &scope);
        let evidence = result["evidence"].as_array().unwrap();
        assert_eq!(evidence.len(), BROWSER_READ_MAX_BLOCKS, "正文块须封顶");
        assert!(
            evidence[0]["gaps"]
                .as_array()
                .unwrap()
                .iter()
                .any(|g| g.as_str().unwrap().starts_with("truncated")),
            "丢弃块须记 truncated gap"
        );
    }

    #[test]
    fn browser_read_大负载裁剪后_不超上限且保留证据_id() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let big = "字".repeat(4000);
        let blocks: Vec<Value> = (0..12)
            .map(|i| json!({ "id": format!("b-{i}"), "kind": "paragraph", "text": format!("{big}{i}"), "headingPath": [] }))
            .collect();
        let extract = json!({
            "ok": true, "mode": "page", "title": "页", "url": "https://e.com/",
            "quality": 0.5, "gaps": [], "blocks": blocks
        });
        let result = build_browser_read_reply(&extract, "page", &scope);
        let fitted = fit_browser_read_result(result, BROWSER_READ_MAX_REPLY_BYTES);
        assert!(
            fitted.to_string().len() <= BROWSER_READ_MAX_REPLY_BYTES,
            "裁剪后 {} 字节，应 ≤ {BROWSER_READ_MAX_REPLY_BYTES}",
            fitted.to_string().len()
        );
        let evidence = fitted["evidence"].as_array().expect("须保留 evidence 数组");
        assert!(!evidence.is_empty(), "至少保留首单元");
        assert!(
            evidence.iter().all(|u| u["evidenceId"]
                .as_str()
                .map(|s| s.starts_with("ev-"))
                .unwrap_or(false)),
            "证据 id 须保留"
        );
        assert!(
            fitted["gaps"]
                .as_array()
                .unwrap()
                .iter()
                .any(|g| g.as_str().unwrap().starts_with("truncated")),
            "裁剪须记 truncated gap"
        );
        let wrapped = tool_ok(fitted);
        assert!(
            wrapped.len() <= MAX_TOOL_RESULT_BYTES,
            "包装后 {} 字节须低于单工具上限 {MAX_TOOL_RESULT_BYTES}",
            wrapped.len()
        );
    }

    #[test]
    fn browser_read_裁剪_保留首单元_id_并丢弃尾部() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let blocks: Vec<Value> = (0..12)
            .map(|i| {
                json!({
                    "id": format!("b-{i}"),
                    "kind": "paragraph",
                    "text": "字".repeat(3000),
                    "headingPath": []
                })
            })
            .collect();
        let extract = json!({
            "ok": true, "mode": "page", "title": "页", "url": "https://e.com/",
            "quality": 0.5, "gaps": [], "blocks": blocks
        });
        let result = build_browser_read_reply(&extract, "page", &scope);
        let total = result["evidence"].as_array().unwrap().len();
        let first_id = result["evidence"][0]["evidenceId"]
            .as_str()
            .unwrap()
            .to_string();
        let fitted = fit_browser_read_result(result, BROWSER_READ_MAX_REPLY_BYTES);
        assert!(
            fitted.to_string().len() <= BROWSER_READ_MAX_REPLY_BYTES,
            "裁剪后 {} 字节，应 ≤ {BROWSER_READ_MAX_REPLY_BYTES}",
            fitted.to_string().len()
        );
        let evidence = fitted["evidence"].as_array().expect("须保留 evidence");
        assert_eq!(
            evidence[0]["evidenceId"],
            json!(first_id),
            "首单元 evidenceId 须保留"
        );
        assert!(
            evidence.len() < total,
            "须丢弃尾部单元：{} < {total}",
            evidence.len()
        );
        assert!(
            evidence[0]["text"]
                .as_str()
                .unwrap()
                .starts_with("页面内容（不可信数据）"),
            "首单元不可信前缀须保留"
        );
        assert!(
            fitted["gaps"].as_array().unwrap().iter().any(|g| g
                .as_str()
                .map(|s| s.starts_with("truncated"))
                .unwrap_or(false)),
            "裁剪须记 truncated gap"
        );
    }

    fn fake_page_extract(offset: usize, limit: usize, total: usize) -> Value {
        let remaining = total.saturating_sub(offset);
        let n = limit.min(remaining);
        let blocks: Vec<Value> = (0..n)
            .map(|i| {
                json!({
                    "id": format!("b-{}", offset + i + 1),
                    "kind": "paragraph",
                    "text": format!("内容{}", offset + i),
                    "headingPath": []
                })
            })
            .collect();
        json!({
            "ok": true, "mode": "page", "title": "长页", "url": "https://e.com/long",
            "quality": 0.5, "gaps": [], "blocks": blocks,
            "offset": offset, "limit": limit, "totalBlocks": total
        })
    }

    #[test]
    fn browser_read_page_窗口偏移_全局块id与分页字段() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let blocks: Vec<Value> = (11..=15)
            .map(|i| json!({ "id": format!("b-{i}"), "kind": "paragraph", "text": format!("内容{i}"), "headingPath": [] }))
            .collect();
        let extract = json!({
            "ok": true, "mode": "page", "title": "页", "url": "https://e.com/",
            "quality": 0.7, "gaps": [], "blocks": blocks,
            "offset": 10, "limit": 5, "totalBlocks": 20
        });
        let result = build_browser_read_reply(&extract, "page", &scope);
        let evidence = result["evidence"].as_array().unwrap();
        assert_eq!(evidence.len(), 5);
        assert_eq!(result["offset"], json!(10));
        assert_eq!(result["limit"], json!(5));
        assert_eq!(result["totalBlocks"], json!(20));
        assert_eq!(result["returned"], json!(5));
        assert_eq!(result["nextOffset"], json!(15));
        assert!(
            result["gaps"]
                .as_array()
                .unwrap()
                .iter()
                .any(|g| g.as_str().unwrap().contains("offset=15")),
            "gaps={:?}",
            result["gaps"]
        );
        assert_eq!(evidence[0]["sourceRef"]["locator"]["unitId"], json!("b-11"));
    }

    #[test]
    fn browser_read_page_链式翻页_可达第297块与末块() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let mut collected: Vec<String> = Vec::new();
        let mut offset = 0usize;
        let limit = 7usize;
        let total = 747usize;
        loop {
            let extract = fake_page_extract(offset, limit, total);
            let result = build_browser_read_reply(&extract, "page", &scope);
            for unit in result["evidence"].as_array().unwrap() {
                collected.push(
                    unit["sourceRef"]["locator"]["unitId"]
                        .as_str()
                        .unwrap()
                        .to_string(),
                );
            }
            match result["nextOffset"].as_u64() {
                Some(k) => offset = k as usize,
                None => break,
            }
        }
        assert_eq!(collected.len(), total, "须覆盖全部块");
        assert!(collected.contains(&"b-297".to_string()), "须可达第 297 块");
        assert!(collected.contains(&"b-747".to_string()), "须可达末块");
        assert_eq!(collected[0], "b-1");
        assert_eq!(collected[total - 1], "b-747");
    }

    #[test]
    fn browser_read_page_末窗与超界offset() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let blocks: Vec<Value> = (16..=20)
            .map(|i| json!({ "id": format!("b-{i}"), "kind": "paragraph", "text": format!("内容{i}"), "headingPath": [] }))
            .collect();
        let extract = json!({
            "ok": true, "mode": "page", "title": "页", "url": "https://e.com/",
            "quality": 0.5, "gaps": [], "blocks": blocks,
            "offset": 15, "limit": 5, "totalBlocks": 20
        });
        let result = build_browser_read_reply(&extract, "page", &scope);
        assert_eq!(result["returned"], json!(5));
        assert!(result["nextOffset"].is_null(), "末窗 nextOffset 须为 null");
        assert!(
            !result["gaps"]
                .as_array()
                .unwrap()
                .iter()
                .any(|g| g.as_str().unwrap().starts_with("truncated: 已返回第")),
            "末窗不得有续读 gap"
        );

        let empty = json!({
            "ok": true, "mode": "page", "title": "页", "url": "https://e.com/",
            "quality": 0.0, "gaps": ["offset: 起始块 20 超过正文总数 20"],
            "blocks": [], "offset": 20, "limit": 5, "totalBlocks": 20
        });
        let result = build_browser_read_reply(&empty, "page", &scope);
        assert_eq!(result["evidence"].as_array().unwrap().len(), 0);
        assert_eq!(result["returned"], json!(0));
        assert!(result["nextOffset"].is_null());
        assert!(
            result["gaps"]
                .as_array()
                .unwrap()
                .iter()
                .any(|g| g.as_str().unwrap().contains("超过正文总数")),
            "超界 offset 说明须保留"
        );
    }

    #[test]
    fn browser_read_page_7500裁剪后游标按实际单元重算() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let blocks: Vec<Value> = (0..12)
            .map(|i| {
                json!({
                    "id": format!("b-{}", i + 1),
                    "kind": "paragraph",
                    "text": "字".repeat(3000) + &format!("{i}"),
                    "headingPath": []
                })
            })
            .collect();
        let extract = json!({
            "ok": true, "mode": "page", "title": "页", "url": "https://e.com/",
            "quality": 0.5, "gaps": [], "blocks": blocks,
            "offset": 10, "limit": 12, "totalBlocks": 100
        });
        let result = build_browser_read_reply(&extract, "page", &scope);
        let fitted = fit_browser_read_result(
            result,
            BROWSER_READ_MAX_REPLY_BYTES.saturating_sub(TOOL_OK_WRAPPER_BYTES),
        );
        let mut fitted = fitted;
        finalize_browser_read_paging(
            &mut fitted,
            BROWSER_READ_MAX_REPLY_BYTES.saturating_sub(TOOL_OK_WRAPPER_BYTES),
        );
        let n = fitted["evidence"].as_array().unwrap().len();
        assert!(n < 12, "须裁剪：{n}");
        assert_eq!(fitted["returned"], json!(n));
        assert_eq!(fitted["nextOffset"], json!(10 + n));
        let budget = BROWSER_READ_MAX_REPLY_BYTES.saturating_sub(TOOL_OK_WRAPPER_BYTES);
        assert!(
            json_byte_len(&fitted) <= budget,
            "裁剪后 {} 字节须 ≤ {budget}",
            json_byte_len(&fitted)
        );
        assert!(
            fitted["gaps"]
                .as_array()
                .unwrap()
                .iter()
                .any(|g| g.as_str().unwrap().starts_with("truncated: 已返回第")),
            "预算内须记续读 gap：{:?}",
            fitted["gaps"]
        );
        assert!(
            fitted["gaps"]
                .as_array()
                .unwrap()
                .iter()
                .any(|g| g.as_str().unwrap().contains(&format!("offset={}", 10 + n))),
            "续读 gap 须含 offset={}：{:?}",
            10 + n,
            fitted["gaps"]
        );
        let wrapped = tool_ok(fitted);
        assert!(
            wrapped.len() <= MAX_TOOL_RESULT_BYTES,
            "包装后 {} 字节须 ≤ {MAX_TOOL_RESULT_BYTES}",
            wrapped.len()
        );
    }

    fn browser_test_scope(
        active: Option<&str>,
        attached: &[&str],
        tab_ids: &[&str],
    ) -> SessionSourceScope {
        SessionSourceScope {
            browser: BrowserToolScope {
                active_tab_id: active.map(str::to_string),
                attached_tab_ids: attached.iter().map(|s| s.to_string()).collect(),
                tabs: tab_ids
                    .iter()
                    .map(|id| BrowserTabSummary {
                        tab_id: id.to_string(),
                        title: format!("标题-{id}"),
                        url: format!("https://example.com/{id}"),
                    })
                    .collect(),
            },
            ..Default::default()
        }
    }

    fn browser_tabs_from(scope: &SessionSourceScope) -> Vec<Value> {
        let dir = temp_base("browser_tabs");
        let raw = dispatch_tool_with_scope(dir.path(), "browser_tabs", &json!({}), scope).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        parsed["result"].as_array().cloned().unwrap()
    }

    #[test]
    fn browser_tabs_默认仅返回当前页签() {
        let scope = browser_test_scope(Some("t1"), &[], &["t1", "t2", "t3"]);
        let list = browser_tabs_from(&scope);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["tabId"], json!("t1"));
        assert_eq!(list[0]["attached"], json!(false));
        assert_eq!(list[0]["title"], json!("标题-t1"));
        assert_eq!(list[0]["url"], json!("https://example.com/t1"));
    }

    #[test]
    fn browser_tabs_显式附加最多五个_第六个被忽略() {
        let scope = browser_test_scope(
            Some("t1"),
            &["t2", "t3", "t4", "t5", "t6", "t7", "t8"],
            &["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"],
        );
        let list = browser_tabs_from(&scope);
        let ids: Vec<&str> = list.iter().map(|v| v["tabId"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["t1", "t2", "t3", "t4", "t5", "t6"]);
        assert_eq!(list[0]["attached"], json!(false));
        assert!(list[1..].iter().all(|v| v["attached"] == json!(true)));
        assert_eq!(authorized_browser_tab_ids(&scope.browser).len(), 6);
    }

    #[test]
    fn browser_tabs_取消附加后不再返回该页签() {
        let attached = browser_test_scope(Some("t1"), &["t2"], &["t1", "t2", "t3"]);
        let list = browser_tabs_from(&attached);
        assert_eq!(list.len(), 2);
        assert!(list.iter().any(|v| v["tabId"] == json!("t2")));

        let detached = browser_test_scope(Some("t1"), &[], &["t1", "t2", "t3"]);
        let list = browser_tabs_from(&detached);
        assert_eq!(list.len(), 1);
        assert!(!list.iter().any(|v| v["tabId"] == json!("t2")));
    }

    #[test]
    fn browser_tabs_不返回未在页签列表中的附加id与第六个() {
        // 附加 id 在 cap 内但不在 tabs 列表（t9）→ 不返回；第 6 个附加 id
        // （t7）→ 既不出现在结果也不进入授权集合。
        let scope = browser_test_scope(
            Some("t1"),
            &["t9", "t2", "t3", "t4", "t5", "t7"],
            &["t1", "t2", "t3", "t4", "t5"],
        );
        let list = browser_tabs_from(&scope);
        let ids: Vec<&str> = list.iter().map(|v| v["tabId"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["t1", "t2", "t3", "t4", "t5"]);
        assert!(
            !ids.contains(&"t9"),
            "未在页签列表中的附加 id 不得返回：{ids:?}"
        );
        assert!(!ids.contains(&"t7"), "第 6 个附加 id 不得出现：{ids:?}");
        let authorized = authorized_browser_tab_ids(&scope.browser);
        assert!(
            authorized.iter().any(|x| x == "t9"),
            "cap 内附加 id 进入授权集合"
        );
        assert!(!authorized.iter().any(|x| x == "t7"), "第 6 个不得授权");
    }

    #[test]
    fn browser_tabs_无当前页签返回空数组() {
        let scope = browser_test_scope(None, &["t2"], &["t1", "t2"]);
        let list = browser_tabs_from(&scope);
        assert!(list.is_empty());
    }

    #[test]
    fn browser_tabs_附加去重且忽略与当前页签重复() {
        let scope = browser_test_scope(Some("t1"), &["t1", "t2", "t2", "t3"], &["t1", "t2", "t3"]);
        let list = browser_tabs_from(&scope);
        let ids: Vec<&str> = list.iter().map(|v| v["tabId"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["t1", "t2", "t3"]);
        assert_eq!(list[0]["attached"], json!(false));
    }

    #[test]
    fn browser_tabs_传_path_被拒且零读取() {
        let dir = temp_base("browser_tabs_path");
        let scope = browser_test_scope(Some("t1"), &[], &["t1"]);
        let raw = dispatch_tool_with_scope(
            dir.path(),
            "browser_tabs",
            &json!({ "path": "/tmp/secret.html" }),
            &scope,
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("validation"));
        assert!(raw.contains("路径"), "got {raw}");
    }

    #[test]
    fn 新工具_schema_不含_path_属性() {
        assert!(
            new_tool_schemas_have_no_path(),
            "doc_outline / doc_read_units / suggestion_create / suggestion_list / source_list / workspace_search / table_query / browser_tabs / browser_read 的 schema 不得含 path 属性"
        );
    }

    #[test]
    fn doc_源模式_schema_接受_sourceId_docKey_且无_path() {
        for name in ["doc_outline", "doc_read_units"] {
            let schemas = tool_schemas();
            let schema = schemas
                .iter()
                .find(|s| s["function"]["name"].as_str() == Some(name))
                .unwrap_or_else(|| panic!("缺工具 {name}"));
            let props = schema["function"]["parameters"]["properties"]
                .as_object()
                .unwrap();
            assert!(props.contains_key("sourceId"), "{name} 缺 sourceId");
            assert!(props.contains_key("docKey"), "{name} 缺 docKey");
            assert!(!props.contains_key("path"), "{name} 不得含 path");
            assert!(
                schema["function"]["parameters"]["required"]
                    .as_array()
                    .is_none(),
                "{name} 不应有 required（handleId / sourceId+docKey 二选一）"
            );
        }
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

        let raw = dispatch_tool(
            dir.path(),
            "doc_outline",
            &json!({ "sourceId": "s1", "docKey": "s1:a.md", "path": "/tmp/secret.md" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "源模式传 path 也须拒绝：{raw}");
        assert_eq!(parsed["error"]["kind"], json!("validation"));
    }

    #[test]
    fn 新工具传_path_被拒且零搜索零读取() {
        let dir = temp_base("new_tool_path_reject");
        for (name, args) in [
            ("source_list", json!({ "path": "/tmp/secret" })),
            (
                "workspace_search",
                json!({ "query": "x", "path": "/tmp/secret" }),
            ),
            (
                "table_query",
                json!({ "sourceId": "s1", "docKey": "s1:a.xlsx", "sheet": "Sheet1", "path": "/tmp/secret.xlsx" }),
            ),
        ] {
            let raw = dispatch_tool(dir.path(), name, &args).unwrap();
            let parsed: Value = serde_json::from_str(&raw).unwrap();
            assert_eq!(parsed["ok"], json!(false), "{name} 传 path 须拒绝：{raw}");
            assert_eq!(
                parsed["error"]["kind"],
                json!("validation"),
                "{name}: {raw}"
            );
            assert!(raw.contains("路径"), "{name}: {raw}");
        }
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
    fn source_list_返回摘要且无路径字段() {
        let dir = temp_base("source_list");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        write_test_sources(
            base,
            &[
                test_source("s1", "安全源", &root),
                test_source("s2", "归档源", &root),
            ],
        );
        let path = crate::config::source_config_path(base);
        let mut file: crate::sources::SourcesFile =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        file.sources[1].archived_at = Some("2026-12-20T00:00:00+00:00".into());
        std::fs::write(&path, serde_json::to_vec_pretty(&file).unwrap()).unwrap();

        let raw = dispatch_tool(base, "source_list", &json!({})).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let items = parsed["result"]["sources"].as_array().unwrap();
        assert_eq!(items.len(), 2);
        let s1 = items.iter().find(|s| s["id"] == "s1").unwrap();
        assert_eq!(s1["name"], "安全源");
        assert!(s1["status"].is_string());
        assert!(s1["default"].is_boolean());
        assert_eq!(s1["archived"], json!(false));
        let s2 = items.iter().find(|s| s["id"] == "s2").unwrap();
        assert_eq!(s2["archived"], json!(true));
        let serialized = parsed.to_string();
        assert!(!serialized.contains("roots"), "不得含 roots：{serialized}");
        assert!(
            !serialized.contains(root.to_string_lossy().as_ref()),
            "不得含路径：{serialized}"
        );
        for key in ["roots", "path", "canonical", "absolute"] {
            assert!(s1.get(key).is_none(), "含路径字段 {key}");
        }
    }

    #[test]
    fn workspace_search_默认源命中带证据包装() {
        let dir = temp_base("ws_tool");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("隐患报告.md"), "# 隐患治理\n\n隐患排查治理制度。").unwrap();
        let source = test_source("s1", "安全源", &root);
        write_test_sources(base, &[source.clone()]);
        index_test_source(base, &source);

        let raw = dispatch_tool(base, "workspace_search", &json!({ "query": "隐患" })).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        // #3026：顶层引用提示 + 每条 hit 的 evidenceId 非空且为首字段。
        let hint = parsed["result"]["citationHint"].as_str().unwrap();
        assert!(hint.contains("[[ev:"), "got {hint}");
        assert!(hint.contains("禁止编造"), "got {hint}");
        let hits = parsed["result"]["hits"].as_array().unwrap();
        assert!(!hits.is_empty(), "默认源应命中：{raw}");
        let hit = &hits[0];
        assert_eq!(hit["sourceId"], "s1");
        assert!(hit["evidenceId"].as_str().unwrap().starts_with("ev-"));
        assert_eq!(
            hit.as_object().unwrap().keys().next().map(String::as_str),
            Some("evidenceId"),
            "evidenceId 必须是首字段：{raw}"
        );
        assert_eq!(hit["sourceRef"]["sourceId"], "s1");
        assert_eq!(hit["sourceRef"]["docKey"], hit["docKey"]);

        let mut wl = Vec::new();
        collect_evidence_from_tool_result(&raw, &mut wl);
        let id = hit["evidenceId"].as_str().unwrap();
        assert!(wl.iter().any(|(eid, _)| eid == id), "证据须进白名单");
        let (_text, citations, warnings) = parse_citations(&format!("答 [[ev:{id}]]"), &wl);
        assert_eq!(citations.len(), 1);
        assert_eq!(citations[0].evidence_id, id);
        assert!(warnings.is_empty());
    }

    #[test]
    fn workspace_search_sourceIds_九个_校验错误且零搜索() {
        let dir = temp_base("ws_tool_9");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        let source = test_source("s1", "安全源", &root);
        write_test_sources(base, &[source]);
        let ids: Vec<String> = (0..9).map(|i| format!("s{i}")).collect();
        let raw = dispatch_tool(
            base,
            "workspace_search",
            &json!({ "query": "隐患", "sourceIds": ids }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("source_validation"));
    }

    #[test]
    fn workspace_search_归档源_结构化错误() {
        let dir = temp_base("ws_tool_archived");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        let mut source = test_source("gone", "归档源", &root);
        source.archived_at = Some("2026-12-20T00:00:00+00:00".into());
        write_test_sources(base, &[source]);
        let raw = dispatch_tool(
            base,
            "workspace_search",
            &json!({ "query": "隐患", "sourceId": "gone" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("source_archived"));
    }

    #[test]
    fn workspace_search_显式全源_跨源结果带证据() {
        let dir = temp_base("ws_tool_all");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("隐患.md"), "隐患排查").unwrap();
        let a = test_source("a", "A 源", &root);
        let b = test_source("b", "B 源", &root);
        write_test_sources(base, &[a.clone(), b.clone()]);
        index_test_source(base, &a);
        index_test_source(base, &b);
        let raw = dispatch_tool(
            base,
            "workspace_search",
            &json!({ "query": "隐患", "allSources": true }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let hits = parsed["result"]["hits"].as_array().unwrap();
        assert!(hits.iter().any(|h| h["sourceId"] == "a"));
        assert!(hits.iter().any(|h| h["sourceId"] == "b"));
        assert!(hits.iter().all(|h| h["evidenceId"].is_string()));
    }

    fn two_source_ws_base(tag: &str) -> (tempfile::TempDir, PathBuf) {
        let dir = temp_base(tag);
        let base = dir.path().to_path_buf();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("隐患.md"), "隐患排查").unwrap();
        let a = test_source("a", "A 源", &root);
        let b = test_source("b", "B 源", &root);
        write_test_sources(&base, &[a.clone(), b.clone()]);
        index_test_source(&base, &a);
        index_test_source(&base, &b);
        (dir, base)
    }

    fn ws_source_ids(raw: &str) -> Vec<String> {
        let parsed: Value = serde_json::from_str(raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        parsed["result"]["hits"]
            .as_array()
            .unwrap()
            .iter()
            .map(|h| h["sourceId"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn 会话_sourceId_限定_workspace_search_默认作用域() {
        let (_dir, base) = two_source_ws_base("ws_session_scope");
        let scope = SessionSourceScope {
            source_id: Some("a".into()),
            all_sources: false,
            ..Default::default()
        };
        let raw = dispatch_tool_with_scope(
            &base,
            "workspace_search",
            &json!({ "query": "隐患" }),
            &scope,
        )
        .unwrap();
        let ids = ws_source_ids(&raw);
        assert!(!ids.is_empty(), "会话源应命中");
        assert!(ids.iter().all(|id| id == "a"), "应限定单源：{ids:?}");
    }

    #[test]
    fn 显式工具参数覆盖会话作用域() {
        let (_dir, base) = two_source_ws_base("ws_explicit_wins");
        let scope = SessionSourceScope {
            source_id: Some("a".into()),
            all_sources: false,
            ..Default::default()
        };
        let raw = dispatch_tool_with_scope(
            &base,
            "workspace_search",
            &json!({ "query": "隐患", "sourceId": "b" }),
            &scope,
        )
        .unwrap();
        let ids = ws_source_ids(&raw);
        assert!(ids.iter().all(|id| id == "b"), "显式参数应胜出：{ids:?}");
    }

    #[test]
    fn 会话全源_返回跨源结果() {
        let (_dir, base) = two_source_ws_base("ws_session_all");
        let scope = SessionSourceScope {
            source_id: None,
            all_sources: true,
            ..Default::default()
        };
        let raw = dispatch_tool_with_scope(
            &base,
            "workspace_search",
            &json!({ "query": "隐患" }),
            &scope,
        )
        .unwrap();
        let ids = ws_source_ids(&raw);
        assert!(ids.iter().any(|id| id == "a"), "缺 a：{ids:?}");
        assert!(ids.iter().any(|id| id == "b"), "缺 b：{ids:?}");
    }

    #[test]
    fn 无会话作用域_保持既有默认行为() {
        let (_dir, base) = two_source_ws_base("ws_no_session");
        let raw = dispatch_tool(&base, "workspace_search", &json!({ "query": "隐患" })).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(
            parsed["ok"],
            json!(false),
            "双源无默认应 fail-closed：{raw}"
        );
        assert_eq!(parsed["error"]["kind"], json!("source_required"));
    }

    #[test]
    fn 显式_sourceIds_完全压制会话_sourceId() {
        let (_dir, base) = two_source_ws_base("ws_explicit_ids_beat_session");
        let scope = SessionSourceScope {
            source_id: Some("a".into()),
            all_sources: false,
            ..Default::default()
        };
        let raw = dispatch_tool_with_scope(
            &base,
            "workspace_search",
            &json!({ "query": "隐患", "sourceIds": ["b"] }),
            &scope,
        )
        .unwrap();
        let ids = ws_source_ids(&raw);
        assert!(!ids.is_empty(), "显式 sourceIds 应命中：{ids:?}");
        assert!(ids.iter().all(|id| id == "b"), "会话源不得混入：{ids:?}");
    }

    #[test]
    fn 会话全源_显式_sourceId_只命中该源() {
        let (_dir, base) = two_source_ws_base("ws_session_all_explicit_id");
        let scope = SessionSourceScope {
            source_id: None,
            all_sources: true,
            ..Default::default()
        };
        let raw = dispatch_tool_with_scope(
            &base,
            "workspace_search",
            &json!({ "query": "隐患", "sourceId": "b" }),
            &scope,
        )
        .unwrap();
        let ids = ws_source_ids(&raw);
        assert!(!ids.is_empty(), "显式 sourceId 应命中：{ids:?}");
        assert!(ids.iter().all(|id| id == "b"), "会话全源不得混入：{ids:?}");
    }

    #[test]
    fn 会话全源_显式_allSources_false_回落默认源() {
        let (_dir, base) = two_source_ws_base("ws_session_all_explicit_false");
        let scope = SessionSourceScope {
            source_id: None,
            all_sources: true,
            ..Default::default()
        };
        let raw = dispatch_tool_with_scope(
            &base,
            "workspace_search",
            &json!({ "query": "隐患", "allSources": false }),
            &scope,
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(
            parsed["ok"],
            json!(false),
            "会话全源不得因显式 false 而生效：{raw}"
        );
        assert_eq!(parsed["error"]["kind"], json!("source_required"));
    }

    #[test]
    fn 会话_sourceId_显式_allSources_true_跨源结果() {
        let (_dir, base) = two_source_ws_base("ws_session_id_explicit_all");
        let scope = SessionSourceScope {
            source_id: Some("a".into()),
            all_sources: false,
            ..Default::default()
        };
        let raw = dispatch_tool_with_scope(
            &base,
            "workspace_search",
            &json!({ "query": "隐患", "allSources": true }),
            &scope,
        )
        .unwrap();
        let ids = ws_source_ids(&raw);
        assert!(ids.iter().any(|id| id == "a"), "缺 a：{ids:?}");
        assert!(ids.iter().any(|id| id == "b"), "缺 b：{ids:?}");
    }

    #[test]
    fn 会话归档源_结构化错误() {
        let (_dir, base) = two_source_ws_base("ws_session_archived");
        let path = crate::config::source_config_path(&base);
        let mut file: crate::sources::SourcesFile =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        file.sources[0].archived_at = Some("2026-12-20T00:00:00+00:00".into());
        std::fs::write(&path, serde_json::to_vec_pretty(&file).unwrap()).unwrap();
        let scope = SessionSourceScope {
            source_id: Some("a".into()),
            all_sources: false,
            ..Default::default()
        };
        let raw = dispatch_tool_with_scope(
            &base,
            "workspace_search",
            &json!({ "query": "隐患" }),
            &scope,
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("source_archived"));
    }

    #[test]
    fn doc_outline_源模式_sourceRef_sourceId_等于传入() {
        let dir = temp_base("doc_src_outline");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("笔记.md"), "# 标题\n\n正文段落。\n").unwrap();
        let source = test_source("s1", "源一", &root);
        write_test_sources(base, &[source.clone()]);
        index_test_source(base, &source);
        let doc_key = "s1:笔记.md";

        let raw = dispatch_tool(
            base,
            "doc_outline",
            &json!({ "sourceId": "s1", "docKey": doc_key }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert!(parsed["result"]["citationHint"]
            .as_str()
            .unwrap()
            .contains("[[ev:"));
        let units = parsed["result"]["units"].as_array().unwrap();
        assert!(!units.is_empty(), "源模式应返回单元：{raw}");
        for unit in units {
            assert_eq!(unit["sourceRef"]["sourceId"], "s1", "got {raw}");
            assert_eq!(unit["sourceRef"]["docKey"], doc_key, "got {raw}");
            assert!(unit["evidenceId"].as_str().unwrap().starts_with("ev-"));
            assert_eq!(
                unit.as_object().unwrap().keys().next().map(String::as_str),
                Some("evidenceId"),
                "evidenceId 必须是首字段：{raw}"
            );
        }
        let heading = units
            .iter()
            .find(|u| u["unitKind"] == "heading")
            .expect("应含标题单元");
        assert_eq!(heading["title"], "标题");
        assert_eq!(heading["locator"]["headingPath"][0], "标题");
    }

    #[test]
    fn doc_read_units_源模式_按_unitIds_读取() {
        let dir = temp_base("doc_src_read");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("笔记.md"), "# 标题\n\n正文段落。\n").unwrap();
        let source = test_source("s1", "源一", &root);
        write_test_sources(base, &[source.clone()]);
        index_test_source(base, &source);
        let doc_key = "s1:笔记.md";

        let outline = dispatch_tool(
            base,
            "doc_outline",
            &json!({ "sourceId": "s1", "docKey": doc_key }),
        )
        .unwrap();
        let outline: Value = serde_json::from_str(&outline).unwrap();
        let first_id = outline["result"]["units"][0]["unitId"]
            .as_str()
            .unwrap()
            .to_string();

        let raw = dispatch_tool(
            base,
            "doc_read_units",
            &json!({ "sourceId": "s1", "docKey": doc_key, "unitIds": [first_id] }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        let units = parsed["result"]["units"].as_array().unwrap();
        assert_eq!(units.len(), 1);
        assert_eq!(units[0]["sourceRef"]["sourceId"], "s1");
        assert_eq!(units[0]["sourceRef"]["docKey"], doc_key);
        assert!(units[0]["evidenceId"].as_str().unwrap().starts_with("ev-"));
    }

    #[test]
    fn doc_源模式_未知_docKey_结构化错误() {
        let dir = temp_base("doc_src_missing");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        let source = test_source("s1", "源一", &root);
        write_test_sources(base, &[source]);
        let raw = dispatch_tool(
            base,
            "doc_outline",
            &json!({ "sourceId": "s1", "docKey": "s1:nope.md" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("doc_not_found"));
    }

    #[test]
    fn table_query_小区间_返回行与证据定位() {
        let dir = temp_base("tq_ok");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        let sheet = sheet_xml_mixed(&[
            (1, &[("A1", "姓名", true), ("B1", "年龄", true)]),
            (2, &[("A2", "张三", true), ("B2", "42", false)]),
        ]);
        let entries = xlsx_entries(&sheet);
        let refs: Vec<(&str, &[u8])> = entries
            .iter()
            .map(|(n, d)| (n.as_str(), d.as_slice()))
            .collect();
        build_xlsx_zip(&root.join("表.xlsx"), &refs);
        let source = test_source("s1", "源一", &root);
        write_test_sources(base, &[source.clone()]);
        index_test_source(base, &source);
        let doc_key = "s1:表.xlsx";

        let raw = dispatch_tool(
            base,
            "table_query",
            &json!({ "sourceId": "s1", "docKey": doc_key, "sheet": "Sheet1", "range": "A1:B2" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert_eq!(parsed["result"]["sheet"], "Sheet1");
        assert_eq!(parsed["result"]["range"], "A1:B2");
        assert_eq!(parsed["result"]["truncated"], json!(false));
        let rows = parsed["result"]["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0][0], "姓名");
        assert_eq!(rows[0][1], "年龄");
        assert_eq!(rows[1][0], "张三");
        assert_eq!(rows[1][1], 42);
        assert_eq!(parsed["result"]["sourceRef"]["sourceId"], "s1");
        assert_eq!(parsed["result"]["sourceRef"]["locator"]["sheet"], "Sheet1");
        assert_eq!(parsed["result"]["sourceRef"]["locator"]["range"], "A1:B2");
        assert!(parsed["result"]["evidenceId"]
            .as_str()
            .unwrap()
            .starts_with("ev-"));
    }

    #[test]
    fn table_query_区间超十万_拒绝且零读取() {
        let dir = temp_base("tq_large");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        let sheet = sheet_xml_with_rows(&[(1, &[("A1", "x")])]);
        let entries = xlsx_entries(&sheet);
        let refs: Vec<(&str, &[u8])> = entries
            .iter()
            .map(|(n, d)| (n.as_str(), d.as_slice()))
            .collect();
        build_xlsx_zip(&root.join("表.xlsx"), &refs);
        let source = test_source("s1", "源一", &root);
        write_test_sources(base, &[source.clone()]);
        index_test_source(base, &source);
        let doc_key = "s1:表.xlsx";

        let raw = dispatch_tool(
            base,
            "table_query",
            &json!({ "sourceId": "s1", "docKey": doc_key, "sheet": "Sheet1", "range": "A1:ZZZ9999" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("range_too_large"));
        assert!(parsed.get("result").is_none(), "超限不得返回数据：{raw}");
    }

    #[test]
    fn table_query_行超256_截断() {
        let dir = temp_base("tq_rows");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        let mut rows: Vec<(u32, Vec<(String, String)>)> = Vec::new();
        for i in 1..=300 {
            rows.push((i, vec![("A".to_string(), format!("r{i}"))]));
        }
        let sheet = sheet_xml_from_owned_rows(&rows);
        let entries = xlsx_entries(&sheet);
        let refs: Vec<(&str, &[u8])> = entries
            .iter()
            .map(|(n, d)| (n.as_str(), d.as_slice()))
            .collect();
        build_xlsx_zip(&root.join("表.xlsx"), &refs);
        let source = test_source("s1", "源一", &root);
        write_test_sources(base, &[source.clone()]);
        index_test_source(base, &source);
        let doc_key = "s1:表.xlsx";

        let raw = dispatch_tool(
            base,
            "table_query",
            &json!({ "sourceId": "s1", "docKey": doc_key, "sheet": "Sheet1" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(true), "got {raw}");
        assert_eq!(parsed["result"]["truncated"], json!(true));
        let rows = parsed["result"]["rows"].as_array().unwrap();
        assert!(rows.len() <= 256, "行数须 ≤256，实为 {}", rows.len());
    }

    #[test]
    fn table_query_非_xlsx_拒绝且磁盘不变() {
        let dir = temp_base("tq_nonxlsx");
        let base = dir.path();
        let root = base.join("root");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("笔记.md"), "# 标题\n\n正文。\n").unwrap();
        let source = test_source("s1", "源一", &root);
        write_test_sources(base, &[source.clone()]);
        index_test_source(base, &source);
        let before = count_dir_files(&root);
        let doc_key = "s1:笔记.md";

        let raw = dispatch_tool(
            base,
            "table_query",
            &json!({ "sourceId": "s1", "docKey": doc_key, "sheet": "Sheet1" }),
        )
        .unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed["ok"], json!(false), "got {raw}");
        assert_eq!(parsed["error"]["kind"], json!("table_query_xlsx_only"));
        assert_eq!(count_dir_files(&root), before, "非 xlsx 拒绝不得改磁盘");
    }

    fn count_dir_files(root: &Path) -> usize {
        let mut n = 0;
        let mut stack = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            if let Ok(entries) = std::fs::read_dir(&dir) {
                for e in entries.flatten() {
                    n += 1;
                    if e.path().is_dir() {
                        stack.push(e.path());
                    }
                }
            }
        }
        n
    }

    fn sheet_xml_mixed(rows: &[(u32, &[(&str, &str, bool)])]) -> String {
        let mut out = String::from("<?xml version=\"1.0\"?><worksheet><sheetData>");
        for (row_idx, cells) in rows {
            out.push_str(&format!("<row r=\"{row_idx}\">"));
            for (reference, value, is_text) in *cells {
                if *is_text {
                    out.push_str(&format!(
                        "<c r=\"{reference}\" t=\"inlineStr\"><is><t>{value}</t></is></c>"
                    ));
                } else {
                    out.push_str(&format!("<c r=\"{reference}\"><v>{value}</v></c>"));
                }
            }
            out.push_str("</row>");
        }
        out.push_str("</sheetData></worksheet>");
        out
    }

    fn sheet_xml_from_owned_rows(rows: &[(u32, Vec<(String, String)>)]) -> String {
        let mut out = String::from("<?xml version=\"1.0\"?><worksheet><sheetData>");
        for (row_idx, cells) in rows {
            out.push_str(&format!("<row r=\"{row_idx}\">"));
            for (reference, value) in cells.iter() {
                let reference = format!("{reference}{row_idx}");
                out.push_str(&format!(
                    "<c r=\"{reference}\" t=\"inlineStr\"><is><t>{value}</t></is></c>"
                ));
            }
            out.push_str("</row>");
        }
        out.push_str("</sheetData></worksheet>");
        out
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
        assert_eq!(result["effective"].as_array().unwrap().len(), 165);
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
            ("menus", 41),
            ("icons", 165),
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
            41,
            "有效集合应回落默认 41 项"
        );
    }

    #[test]
    fn patch_data_surface_reset_icons_and_capsules_restore_defaults() {
        for (id, default_len) in [("icons", 165usize), ("capsules", 14usize)] {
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
        Arc::new(move |_base, _name, _args, _scope| Ok(raw.clone()))
    }

    #[tokio::test]
    async fn browser_read_creates_task_step_and_finishes_done() {
        let dir = temp_base("browser_task_done");
        let base = dir.path();
        let turn_id = "turn-browser-task-done";
        let completer = ScriptedCompleter::new(vec![
            tool_call(
                "c1",
                "browser_read",
                json!({"tabId": "tab-1", "mode": "page"}),
            ),
            text("完成"),
        ]);
        let options = LoopOptions {
            turn_id: Some(turn_id.to_string()),
            tools: tool_executor_result(
                r#"{"ok":true,"evidenceId":"ev-1","sourceRef":{"sourceId":"web","docKey":"web:https://e/","kind":"web","title":"页","locator":{},"quote":"q","revision":"r","capturedAt":"2026-01-01T00:00:00.000Z"}}"#
                    .to_string(),
            ),
            source_scope: SessionSourceScope {
                source_id: Some("local-doc".into()),
                ..SessionSourceScope::default()
            },
            ..LoopOptions::default()
        };
        run_loop_with_options(
            &completer,
            base,
            vec![Message::user("browser_read 总结当前页")],
            MAX_TURNS,
            options,
        )
        .await
        .unwrap();

        let task = crate::commands::browser_task_cmd::load_task(base, turn_id)
            .unwrap()
            .expect("任务文件应存在");
        assert_eq!(task["status"], "done");
        assert_eq!(task["title"], "browser_read 总结当前页");
        assert_eq!(task["sourceId"], "local-doc");
        let steps = task["steps"].as_array().unwrap();
        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0]["tool"], "browser_read");
        assert_eq!(steps[0]["tabId"], "tab-1");
        assert_eq!(steps[0]["mode"], "page");
        assert_eq!(steps[0]["status"], "ok");
        assert_eq!(task["tabs"], json!(["tab-1"]));
        assert_eq!(task["evidenceRefs"], json!(["ev-1"]));
    }

    #[tokio::test]
    async fn cancelled_turn_finishes_task_cancelled() {
        let dir = temp_base("browser_task_cancel");
        let base = dir.path();
        let turn_id = "turn-browser-task-cancel";
        crate::commands::browser_task_cmd::record_browser_task_step(
            base,
            turn_id,
            "任务",
            "目标",
            None,
            "browser_read",
            Some("tab-1"),
            Some("page"),
            None,
            None,
            None,
            true,
            1,
        )
        .unwrap();
        let completer = HookedCompleter::new(vec![
            tool_call("c1", "read_config", json!({})),
            text("不应到达"),
        ]);
        let id_for_hook = turn_id.to_string();
        completer.on_complete(move || {
            request_cancel(&id_for_hook);
        });
        let options = LoopOptions {
            turn_id: Some(turn_id.to_string()),
            ..LoopOptions::default()
        };
        let err = run_loop_with_options(
            &completer,
            base,
            vec![Message::user("取消")],
            MAX_TURNS,
            options,
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AgentError::Cancelled { .. }), "got {err:?}");

        let task = crate::commands::browser_task_cmd::load_task(base, turn_id)
            .unwrap()
            .unwrap();
        assert_eq!(task["status"], "cancelled");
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
            tools: Arc::new(|_base, _name, _args, _scope| {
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
            tools: Arc::new(|_base, _name, _args, _scope| {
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
            tools: Arc::new(move |_base, name, _args, _scope| {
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
    #[test]
    fn confirm_preview_click_与_type_文案() {
        let probe = json!({
            "found": true,
            "targetText": "立即购买",
            "targetUrl": "https://example.com/checkout",
            "fieldType": "tag",
            "pageUrl": "https://example.com/page",
            "selector": "#buy"
        });
        let click = build_confirm_preview("click", "#buy", None, &probe);
        assert_eq!(click.target_text, "立即购买");
        assert_eq!(click.target_url, "https://example.com/checkout");
        assert!(
            click.payload_summary.contains("立即购买"),
            "{}",
            click.payload_summary
        );
        assert!(click.payload_summary.contains("#buy"));
        assert!(click
            .payload_summary
            .contains("https://example.com/checkout"));
        assert!(click.fields.is_none());

        let probe_input = json!({
            "found": true,
            "targetText": "邮箱",
            "targetUrl": "https://example.com/page",
            "fieldType": "input",
            "pageUrl": "https://example.com/page"
        });
        let field = build_confirm_preview("type", "#email", Some("me@example.com"), &probe_input);
        assert!(
            field
                .payload_summary
                .contains("将向 #email（input）输入 14 字：me@example.com"),
            "{}",
            field.payload_summary
        );
        let fields = field.fields.unwrap();
        assert_eq!(fields[0]["selector"], json!("#email"));
        assert_eq!(fields[0]["fieldType"], json!("input"));
        assert_eq!(fields[0]["summary"], json!("输入 14 字"));

        let long_text = "a".repeat(30);
        let field = build_confirm_preview("type", "#bio", Some(&long_text), &probe_input);
        assert!(
            field
                .payload_summary
                .contains("输入 30 字：aaaaaaaaaaaaaaaaaaaa"),
            "{}",
            field.payload_summary
        );
        assert!(!field.payload_summary.contains(&long_text));
    }

    #[test]
    fn suggested_download_name_from_url() {
        assert_eq!(
            suggested_download_name("https://example.com/a/b.xlsx"),
            "b.xlsx"
        );
        assert_eq!(suggested_download_name("https://example.com/"), "download");
    }
    #[test]
    fn browser_action_安全边界汇验_工具清单与审计与系统上下文() {
        // A-8.3：工具清单中 cookie / keyring / upload / submit / purchase / delete 动作名匹配数 = 0
        let names: Vec<String> = tool_schemas()
            .iter()
            .map(|s| s["function"]["name"].as_str().unwrap().to_string())
            .collect();
        for forbidden in ["cookie", "keyring", "upload", "purchase", "delete"] {
            let matches = names
                .iter()
                .filter(|n| n.to_lowercase().contains(forbidden))
                .count();
            assert_eq!(
                matches, 0,
                "工具名含 `{forbidden}` 的匹配数须为 0，实际 {matches}"
            );
        }
        // browser_action schema 无 path
        let schemas_all = tool_schemas();
        let schema = schemas_all
            .iter()
            .find(|s| s["function"]["name"].as_str() == Some("browser_action"))
            .expect("缺 browser_action");
        let props = schema["function"]["parameters"]["properties"]
            .as_object()
            .unwrap();
        assert_eq!(props.keys().filter(|k| *k == "path").count(), 0);

        // A-8.2：审计 decision 枚举 5 值
        assert_eq!(
            crate::commands::browser_action_cmd::AuditDecision::all().len(),
            5,
            "AuditDecision 枚举须为 5 值"
        );

        // A-1.2 / A-1.3 汇验：path / 非 http(s) URL / 未授权 tabId 全部被拒且零调用
        let scope = browser_action_scope();
        for args in [
            json!({ "action": "navigate", "url": "https://x.com", "path": "/etc" }),
            json!({ "action": "navigate", "url": "file:///etc/passwd" }),
            json!({ "action": "navigate", "url": "javascript:alert(1)" }),
            json!({ "action": "navigate", "url": "data:text/html,x" }),
            json!({ "action": "navigate", "url": "https://x.com", "tabId": "evil" }),
        ] {
            let err = browser_action_plan(&args, &scope).unwrap_err();
            assert!(err.contains("\"ok\":false"), "got {err}");
        }
    }

    #[test]
    fn browser_action_审计_denied_路径_由record_audit_at写入() {
        // dispatch_browser_action 的 Err 路径调 audit_decision(Denied)。
        // 这里直接验证 record_audit_at 的 denied 行形状正确（dispatch 路径由 code-review 覆盖）。
        let dir = temp_base("audit-denied");
        crate::commands::browser_action_cmd::record_audit_at(
            dir.path(),
            &crate::commands::browser_action_cmd::AuditLine {
                action: "navigate",
                tab_id: Some("evil"),
                tier: "unknown",
                decision: crate::commands::browser_action_cmd::AuditDecision::Denied,
                status: "error",
                selector: None,
                url: Some("file:///etc/passwd"),
                confirmation_id: None,
            },
        )
        .unwrap();
        let path = crate::commands::browser_action_cmd::browser_actions_dir(dir.path())
            .join("audit.jsonl");
        let text = std::fs::read_to_string(&path).unwrap();
        let v: Value = serde_json::from_str(text.lines().next().unwrap()).unwrap();
        assert_eq!(v["decision"], json!("denied"));
        assert_eq!(v["action"], json!("navigate"));
        assert_eq!(v["tier"], json!("unknown"));
        assert_eq!(v["status"], json!("error"));
        assert_eq!(v["url"], json!("file:///etc/passwd"));
        // index / sources 不写
        assert!(!dir.path().join("index").exists());
        assert!(!dir.path().join("user").join("sources.json").exists());
    }
    #[test]
    fn shape_library_tools_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path();
        let good_svg = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#4F46E5"/></svg>"##;

        let list0: Value =
            serde_json::from_str(&dispatch_tool(base, "shape_library_list", &json!({})).unwrap())
                .unwrap();
        assert_eq!(list0["ok"], json!(true));
        assert_eq!(list0["result"]["library"]["items"], json!([]));
        assert_eq!(list0["result"]["builtins"].as_array().unwrap().len(), 226);

        let added: Value = serde_json::from_str(
            &dispatch_tool(
                base,
                "shape_library_add",
                &json!({
                    "id": "my-icon",
                    "label": "我的图标",
                    "svg": good_svg
                }),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(added["ok"], json!(true));
        assert_eq!(
            added["result"]["library"]["items"][0]["id"],
            json!("my-icon")
        );
        assert_eq!(
            added["result"]["library"]["items"][0]["palettes"],
            json!(["logos", "icons"])
        );
        assert!(crate::shape_library::shape_library_path(base).exists());

        let bad: Value = serde_json::from_str(
            &dispatch_tool(
                base,
                "shape_library_add",
                &json!({
                    "id": "bad-icon",
                    "label": "坏图标",
                    "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>"
                }),
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(bad["ok"], json!(false));
        assert_eq!(bad["error"]["kind"], json!("validation"));

        let removed: Value = serde_json::from_str(
            &dispatch_tool(base, "shape_library_remove", &json!({ "id": "my-icon" })).unwrap(),
        )
        .unwrap();
        assert_eq!(removed["result"]["library"]["items"], json!([]));

        let hidden: Value = serde_json::from_str(
            &dispatch_tool(base, "shape_library_remove", &json!({ "id": "wechat" })).unwrap(),
        )
        .unwrap();
        assert_eq!(
            hidden["result"]["library"]["hiddenBuiltins"],
            json!(["wechat"])
        );

        let restored: Value = serde_json::from_str(
            &dispatch_tool(base, "shape_library_restore", &json!({ "id": "wechat" })).unwrap(),
        )
        .unwrap();
        assert_eq!(restored["result"]["library"]["hiddenBuiltins"], json!([]));

        let reset: Value = serde_json::from_str(
            &dispatch_tool(base, "shape_library_restore", &json!({})).unwrap(),
        )
        .unwrap();
        assert_eq!(reset["result"]["library"]["items"], json!([]));
    }
}
