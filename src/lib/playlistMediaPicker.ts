/**
 * 播放列表「+ 添加文件」——只走 Tauri 原生对话框，返回绝对路径（不导入 assets）。
 *
 * 与 `mediaPicker.ts` 的「导入到文档 assets」语义并存、互不影响：这里取到的
 * 路径直接进播放列表，由 media 协议按绝对路径注册播放。
 *
 * 为什么没有浏览器 `<input type="file">` 兜底：选择器在 `await import()` 之后
 * 才触发，用户激活已丢失，Chromium 会立刻判成取消（见 mediaPicker.ts 同款
 * 注释）。浏览器里没有这个能力，就明说没有。
 */
import { open } from "@tauri-apps/plugin-dialog";
import { isTauriEnv } from "../utils/tauri";
import { AUDIO_EXT, VIDEO_EXT } from "./mediaUrl";

/**
 * 弹系统文件选择框，返回选中的绝对路径数组；用户取消或环境不支持返回 null。
 * 只保留扩展名属于视频/音频的路径。
 */
export async function pickMediaPaths(): Promise<string[] | null> {
  if (!isTauriEnv()) {
    console.warn(
      "[playlist] 浏览器环境没有文件选择能力，添加文件仅在桌面端可用",
    );
    return null;
  }

  const picked = await open({
    multiple: true,
    directory: false,
    title: "添加媒体文件",
    filters: [{ name: "媒体", extensions: [...VIDEO_EXT, ...AUDIO_EXT] }],
  });

  if (picked === null) return null;
  const list = Array.isArray(picked) ? picked : [picked];
  return list.filter((path) => {
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    return VIDEO_EXT.has(ext) || AUDIO_EXT.has(ext);
  });
}
