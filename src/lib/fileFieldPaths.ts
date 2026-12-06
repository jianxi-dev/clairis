/**
 * 文件和媒体字段（file）的路径归一化（doc-property-field-types D4 / 1.5）。
 *
 * 存储口径：文档有绝对路径时，字段值存「相对文档目录的 POSIX 路径」，
 * 跨机 / 移动库后仍可用；文档未落盘（无路径）时按原样存返回值。
 * 显示与打开时再把相对值解析回绝对路径。
 *
 * 分隔符兼容 `/` 与 `\`：Windows 对话框可能返回反斜杠绝对路径，
 * 归一/取末段时统一按 POSIX 处理；跨盘符不做相对化，保留原值。
 */

/** 反斜杠视作分隔符，便于统一取末段 / 目录。 */
function toPosix(path: string): string {
  return path.replace(/\\/g, "/");
}

/** Windows 盘符绝对路径（`C:/...`，已归一为 `/`）。 */
function hasDrive(path: string): boolean {
  return /^[A-Za-z]:\//.test(path);
}

/** 绝对路径：POSIX `/` 或 Windows 盘符。入参须已归一为 POSIX。 */
function isAbsolutePosix(path: string): boolean {
  return path.startsWith("/") || hasDrive(path);
}

/** 路径末段（文件名）；无分隔符时返回原串。 */
export function fileBaseName(path: string): string {
  const parts = toPosix(path).split("/");
  return parts[parts.length - 1] || path;
}

/** 路径所在目录（不含末尾分隔符，POSIX 形态）；无分隔符时返回空串。 */
export function fileDirName(path: string): string {
  const posix = toPosix(path);
  const i = posix.lastIndexOf("/");
  return i >= 0 ? posix.slice(0, i) : "";
}

/**
 * 绝对路径 → 相对 `baseDir` 的 POSIX 路径。
 *
 * - 同目录：只留文件名；
 * - `baseDir` 为空、路径非绝对或跨盘符：原样返回；
 * - 跨目录：以 `../` 前缀回溯到 `baseDir`，再拼接剩余段。
 */
export function toRelativePath(path: string, baseDir: string): string {
  const p = toPosix(path);
  const base = toPosix(baseDir).replace(/\/+$/, "");
  if (!base || !isAbsolutePosix(p)) return path;
  if (hasDrive(p) !== hasDrive(base)) return path;
  if (hasDrive(p) && p.slice(0, 2).toLowerCase() !== base.slice(0, 2).toLowerCase()) {
    return path;
  }
  if (p === base) return fileBaseName(p);
  const prefix = `${base}/`;
  if (p.startsWith(prefix)) return p.slice(prefix.length);

  const baseParts = base.split("/").filter(Boolean);
  const pathParts = p.split("/").filter(Boolean);
  let common = 0;
  while (
    common < baseParts.length &&
    common < pathParts.length &&
    baseParts[common] === pathParts[common]
  ) {
    common += 1;
  }
  const up = baseParts.length - common;
  const rest = pathParts.slice(common);
  const segments = [...Array(up).fill(".."), ...rest];
  return segments.join("/");
}

/**
 * 字段值 → 打开用的绝对路径。
 *
 * - `http(s)` / 已是绝对路径 / 无文档目录：原样返回；
 * - 其余（相对路径）：拼到文档目录上（输出 POSIX 形态，Rust 侧可读）。
 */
export function resolveFilePath(value: string, docPath: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  const p = toPosix(value);
  if (isAbsolutePosix(p)) return value;
  const dir = docPath ? fileDirName(docPath) : "";
  if (!dir) return value;
  return `${dir.replace(/\/+$/, "")}/${p}`;
}
