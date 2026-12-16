import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { isTauriEnv } from "../../utils/tauri";
import { log } from "../../utils/log";

/**
 * xmind 只读查看（format-readonly-diagrams task2）。
 *
 * 后端 `read_xmind_document` 把 `content.json` 解析为受控大纲节点
 * （sheet 的 `rootTopic` 树：`title` + 递归 `children`），本组件直接渲染为
 * 只读大纲 / 树视图：
 * - 不进 CM6、不经 Markdown 中间表示、不注入任意 HTML（零执行）；
 * - 无 contenteditable、无编辑 / 保存入口；
 * - 子主题可折叠展开；样式走独立只读作用域（.viewer-scope，见 styles/viewers.css），
 *   不依赖 Markdown 预览的 .preview-content 通用排版。
 */

/** 受控大纲节点：标题 + 子主题树（与 Rust `OutlineTopic` camelCase 对齐）。 */
export interface OutlineTopic {
  title: string;
  children: OutlineTopic[];
}

interface XmindViewerProps {
  /** xmind 绝对路径；为空时显示占位。 */
  filePath: string | null;
}

/** 单个 topic 节点：标题 + 可折叠子树。 */
function TopicNode({
  topic,
  depth,
  path,
}: {
  topic: OutlineTopic;
  depth: number;
  path: string;
}) {
  const [open, setOpen] = useState(depth < 2);
  const hasChildren = topic.children.length > 0;
  const key = `${path}-${depth}`;

  return (
    <li className="xmind-topic" data-testid="xmind-topic" data-depth={depth}>
      <div className="xmind-topic-row">
        {hasChildren ? (
          <button
            type="button"
            className="xmind-toggle"
            aria-expanded={open ? "true" : "false"}
            aria-label={open ? "折叠子主题" : "展开子主题"}
            data-testid="xmind-toggle"
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "▾" : "▸"}
          </button>
        ) : (
          <span className="xmind-toggle xmind-toggle-leaf" aria-hidden="true">
            ·
          </span>
        )}
        <span
          className="xmind-topic-title"
          data-testid="xmind-topic-title"
          data-depth={depth}
        >
          {topic.title || "（无标题）"}
        </span>
      </div>
      {hasChildren && open ? (
        <ul className="xmind-topic-children">
          {topic.children.map((child, i) => (
            <TopicNode
              key={`${key}-${i}`}
              topic={child}
              depth={depth + 1}
              path={`${key}-${i}`}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export default function XmindViewer({ filePath }: XmindViewerProps) {
  const [topics, setTopics] = useState<OutlineTopic[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!filePath) {
      setTopics([]);
      setError(null);
      return;
    }
    if (!isTauriEnv()) {
      setError("无法预览：非桌面环境");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    invoke<OutlineTopic[]>("read_xmind_document", { path: filePath })
      .then((result) => {
        if (cancelled) return;
        setTopics(result ?? []);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.warn("XmindViewer", "读取 xmind 失败", e);
        setError(typeof e === "string" ? e : "无法预览：思维导图读取失败");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  if (!filePath) {
    return (
      <div className="preview-shell" data-testid="xmind-viewer">
        <div
          className="viewer-scope xmind-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          无法预览：文件路径缺失
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="preview-shell" data-testid="xmind-viewer">
        <div
          className="viewer-scope xmind-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--viewer-ink-3)",
          }}
        >
          正在读取 XMind 思维导图…
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="preview-shell" data-testid="xmind-viewer">
        <div
          className="viewer-scope xmind-readonly"
          style={{
            padding: "24px",
            textAlign: "center",
            color: "var(--app-danger)",
          }}
        >
          {error}
        </div>
      </div>
    );
  }

  return (
    <div className="preview-shell" data-testid="xmind-viewer">
      <div
        className="viewer-scope xmind-readonly"
        data-testid="xmind-viewer-content"
      >
        {topics.length === 0 ? (
          <p style={{ color: "var(--viewer-ink-3)" }}>（空思维导图）</p>
        ) : (
          <ul className="xmind-outline">
            {topics.map((topic, i) => (
              <TopicNode key={i} topic={topic} depth={0} path={`s${i}`} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
