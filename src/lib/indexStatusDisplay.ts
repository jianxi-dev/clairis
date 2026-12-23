import type { IndexStatusError } from "./dataSources";

// 索引状态错误的展示格式（#3155）：`path · reason · detail`。
// 容错剥掉后端/旧数据重复拼进 message 的 reason 前缀（`corrupt:corrupt: …`）。
export function formatIndexError(err: IndexStatusError): string {
  const reason = (err.reason ?? "").trim();
  let message = (err.message ?? "").trim();
  if (reason) {
    for (;;) {
      if (message === reason) {
        message = "";
        break;
      }
      const prefix = `${reason}:`;
      if (message.startsWith(prefix)) {
        message = message.slice(prefix.length).trim();
        continue;
      }
      break;
    }
  }
  return [err.relPath?.trim() ?? "", reason, message]
    .filter((part) => part.length > 0)
    .join(" · ");
}

const ERROR_PATH_MAX = 48;

// 长路径居中截断：保留文件名（尾部）与目录头，避免错误行整墙铺开。
export function shortPath(path: string): string {
  if (path.length <= ERROR_PATH_MAX) return path;
  const keep = ERROR_PATH_MAX - 1;
  const head = Math.ceil(keep / 2);
  return `${path.slice(0, head)}\u2026${path.slice(path.length - (keep - head))}`;
}

// ISO 时间戳 → 本地可读时间（`YYYY-MM-DD HH:mm`）；无法解析时原样返回。
export function formatLocalTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
