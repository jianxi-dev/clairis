/**
 * 视频随机播放的「取下一项」纯决策（从 `VideoPlayer.tsx` 抽出）。
 *
 * `VideoPlayer.tsx` 含组件，混出非组件导出会触发
 * `react-refresh/only-export-components`（fast refresh 要求组件文件只导出组件）。
 * 逻辑逐字沿用原实现，单测见 `__tests__/videoShuffleNext.test.ts`。
 */

/** 「取下一项」决策的输入：随机池语义只依赖长度与已播集合，故收敛为纯数据。 */
export interface NextIndexInput {
  listLength: number;
  currentIndex: number;
  played: ReadonlySet<number>;
}

/**
 * 随机模式「取下一项」决策：从本轮未播池取，排除当前项；一轮播完重开且排除当前项
 * （不连续同一项）。顺序档由 nextIndexByMode 的环绕与 video:ended 既有规则承担，不在本函数内。
 */
export function decideNextIndex(input: NextIndexInput): number {
  const { listLength, currentIndex, played } = input;
  if (listLength <= 0) return -1;
  if (listLength === 1) return 0;
  let pool = Array.from({ length: listLength }, (_, i) => i).filter(
    (i) => i !== currentIndex && !played.has(i),
  );
  if (pool.length === 0) {
    // 一轮播完：排除当前项重开一轮，避免连续两次同一首。
    pool = Array.from({ length: listLength }, (_, i) => i).filter(
      (i) => i !== currentIndex,
    );
  }
  if (pool.length === 0) return currentIndex;
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * 轮次重置探测：一轮播完 = 列表除去当前项后全部已播（即 decideNextIndex 会走重开池）。
 * 此时须清零已播集合，否则 played 恒为全集、之后每次都走重开分支，一轮内不重复失效。
 * 单项 / 空列表无可选池，不重置（由 decideNextIndex 兜底返回当前项）。
 */
export function shuffleRoundNeedsReset(
  listLength: number,
  currentIndex: number,
  played: ReadonlySet<number>,
): boolean {
  if (listLength <= 1) return false;
  for (let i = 0; i < listLength; i++) {
    if (i !== currentIndex && !played.has(i)) return false;
  }
  return true;
}
