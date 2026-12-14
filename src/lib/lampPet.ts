import type { LampPetAsset, LampPetContent } from "./extensions/bundle";

export type LampStateKey =
  "reading" | "ai" | "writing" | "media" | "web" | "festival" | "idle";

export const DEFAULT_LAMP_ASSET_ID = "builtin-lamp";

export const STATE_ASSET_ID: Record<LampStateKey, string> = {
  reading: "lamp-reading",
  ai: "lamp-ai",
  writing: "lamp-writing",
  media: "lamp-media",
  web: "lamp-web",
  festival: "lamp-festival",
  idle: "lamp-idle",
};

export const STATE_LINES: Record<LampStateKey, string[]> = {
  reading: ["青灯伴卷，静阅时光"],
  ai: ["一灯启思，为你寻光"],
  writing: ["灯前落笔，静待灵感"],
  media: ["灯火相伴，且听且看"],
  web: ["循光而往，遍览知闻"],
  festival: ["灯火良宵，共赴佳期"],
  idle: ["灯息暂歇，静待唤我"],
};

/** 动画频率上限的宿主常量（Hz）。与 Rust `MAX_MOTION_FREQUENCY` 同值；
 *  灯宠呼吸光周期取 3s（≈0.33Hz），远低于上限，无频闪。 */
export const LAMP_MOTION_MAX_FREQUENCY_HZ = 5;

function normalizeState(value: string): LampStateKey {
  return value in STATE_ASSET_ID ? (value as LampStateKey) : "idle";
}

export function deriveLampState(input: {
  aiOpen: boolean;
  mediaVisible: boolean;
  fileKind: string | null;
  editorMode: string | null;
}): LampStateKey {
  if (input.aiOpen) return "ai";
  if (input.mediaVisible) return "media";
  if (!input.fileKind) return "idle";
  if (input.fileKind === "markdown" || input.fileKind === "html") {
    return input.editorMode === "edit" ? "writing" : "reading";
  }
  if (input.fileKind === "video" || input.fileKind === "audio") return "media";
  return "reading";
}

export function resolveLampAsset(
  state: LampStateKey,
  skinId: string | null,
  assets: LampPetAsset[],
): LampPetAsset | null {
  const wanted = skinId?.trim()
    ? [skinId, STATE_ASSET_ID[state]]
    : [STATE_ASSET_ID[state]];
  for (const id of wanted) {
    const hit = assets.find((asset) => asset.id === id);
    if (hit) return hit;
  }
  return null;
}

export function linesForState(
  state: LampStateKey,
  content: LampPetContent[],
): string[] {
  const pool = content
    .filter(
      (item) => item.type === "line" && normalizeState(item.state) === state,
    )
    .map((item) => String(item.payload.text ?? "").trim())
    .filter((text) => text !== "");
  return pool.length > 0 ? pool : STATE_LINES[state];
}
