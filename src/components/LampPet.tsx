import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useAiEntryStore } from "../hooks/useAiEntry";
import { log } from "../utils/log";
import type { LampPetAsset, LampPetContent } from "../lib/extensions/bundle";
import { linesForState, resolveLampAsset } from "../lib/lampPet";
import type { LampStateKey } from "../lib/lampPet";

const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_TOLERANCE_PX = 8;

export interface LampPetProps {
  state: LampStateKey;
  assets: LampPetAsset[];
  content: LampPetContent[];
  enabled: boolean;
  motionEnabled: boolean;
  skinId: string | null;
  longPressMs?: number;
}

interface RiddleQuestion {
  id: string;
  question: string;
  hint: string | null;
}

interface RiddleJudgeResult {
  id: string;
  correct: boolean;
  score: number;
  answeredCorrectly: boolean;
}

export function LampPet({
  state,
  assets,
  content,
  enabled,
  motionEnabled,
  skinId,
  longPressMs = LONG_PRESS_MS,
}: LampPetProps) {
  const [riddle, setRiddle] = useState<RiddleQuestion | null>(null);
  const [riddleAnswer, setRiddleAnswer] = useState("");
  const [riddleResult, setRiddleResult] = useState<string | null>(null);
  const [riddleScore, setRiddleScore] = useState(0);
  const [riddleIndex, setRiddleIndex] = useState(0);
  const [lineState, setLineState] = useState<{
    state: LampStateKey;
    text: string | null;
  }>({ state, text: null });
  const line = lineState.state === state ? lineState.text : null;
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressOrigin = useRef<{ x: number; y: number } | null>(null);
  const longPressed = useRef(false);

  const asset = useMemo(
    () => resolveLampAsset(state, skinId, assets),
    [state, skinId, assets],
  );
  const lines = useMemo(() => linesForState(state, content), [state, content]);

  useEffect(() => {
    return () => {
      if (pressTimer.current) clearTimeout(pressTimer.current);
    };
  }, []);

  const pickLine = useCallback(() => {
    if (lines.length === 0) return;
    const seed = Date.now() ^ (line ? line.length : 0);
    setLineState({ state, text: lines[seed % lines.length] });
  }, [lines, line, state]);

  const openAi = useCallback(() => {
    useAiEntryStore.getState().openAgentSidebar();
  }, []);

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      longPressed.current = false;
      pressOrigin.current = { x: event.clientX, y: event.clientY };
      if (pressTimer.current) clearTimeout(pressTimer.current);
      pressTimer.current = setTimeout(() => {
        longPressed.current = true;
        pressTimer.current = null;
        openAi();
      }, longPressMs);
    },
    [openAi, longPressMs],
  );

  const cancelPress = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (pressTimer.current) {
      clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    const origin = pressOrigin.current;
    if (!origin) return;
    const moved = Math.hypot(
      event.clientX - origin.x,
      event.clientY - origin.y,
    );
    if (moved > LONG_PRESS_MOVE_TOLERANCE_PX) {
      pressOrigin.current = null;
    }
  }, []);

  const onClick = useCallback(() => {
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    pickLine();
  }, [pickLine]);

  const nextRiddle = useCallback(async () => {
    setRiddleResult(null);
    try {
      const question = await invoke<RiddleQuestion>("festival_riddle_next", {
        index: riddleIndex,
      });
      setRiddle(question);
      setRiddleAnswer("");
      setRiddleIndex((i) => i + 1);
    } catch (e) {
      log.warn("LampPet", "灯谜出题失败", e);
      setRiddle(null);
      setRiddleResult("暂无灯谜题目");
    }
  }, [riddleIndex]);

  const judgeRiddle = useCallback(async () => {
    if (!riddle) return;
    const answer = riddleAnswer.trim();
    if (answer === "") return;
    try {
      const result = await invoke<RiddleJudgeResult>("festival_riddle_judge", {
        input: { index: riddleIndex - 1, answer, priorScore: riddleScore },
      });
      setRiddleScore(result.score);
      setRiddleResult(result.correct ? "答对了" : "答错了，再想想");
    } catch (e) {
      log.warn("LampPet", "灯谜判分失败", e);
      setRiddleResult("判分失败，请稍后再试");
    }
  }, [riddle, riddleAnswer, riddleIndex, riddleScore]);

  if (!enabled) return null;

  const assetSrc = asset ? convertFileSrc(asset.path) : null;

  return createPortal(
    <div
      className="lamp-pet-layer"
      data-lamp-pet
      data-lamp-state={state}
      data-motion={motionEnabled ? "on" : "off"}
      data-pointer-events="none"
    >
      {line ? (
        <div className="lamp-pet-bubble" data-lamp-line>
          {line}
        </div>
      ) : null}

      {riddle || riddleResult ? (
        <div
          className="lamp-pet-riddle"
          data-lamp-riddle
          role="dialog"
          aria-label="灯谜"
        >
          <div className="lamp-pet-riddle__head">
            <span className="lamp-pet-riddle__title">灯谜</span>
            <button
              type="button"
              className="lamp-pet-riddle__close"
              aria-label="关闭灯谜"
              onClick={() => {
                setRiddle(null);
                setRiddleResult(null);
                setRiddleAnswer("");
              }}
            >
              ×
            </button>
          </div>
          {riddle ? (
            <>
              <p className="lamp-pet-riddle__question">{riddle.question}</p>
              {riddle.hint ? (
                <p className="lamp-pet-riddle__hint">提示：{riddle.hint}</p>
              ) : null}
              <div className="lamp-pet-riddle__row">
                <input
                  className="lamp-pet-riddle__input"
                  data-lamp-riddle-input
                  value={riddleAnswer}
                  placeholder="写下谜底"
                  onChange={(e) => setRiddleAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void judgeRiddle();
                    }
                  }}
                />
                <button
                  type="button"
                  className="lamp-pet-riddle__submit"
                  data-lamp-riddle-submit
                  onClick={() => void judgeRiddle()}
                >
                  判分
                </button>
              </div>
            </>
          ) : null}
          {riddleResult ? (
            <p className="lamp-pet-riddle__result" data-lamp-riddle-result>
              {riddleResult}
              {riddle ? `（已答对 ${riddleScore} 题）` : ""}
            </p>
          ) : null}
          <button
            type="button"
            className="lamp-pet-riddle__next"
            data-lamp-riddle-next
            onClick={() => void nextRiddle()}
          >
            换一题
          </button>
        </div>
      ) : null}

      <button
        type="button"
        className="lamp-pet"
        data-lamp-trigger
        data-pointer-events="auto"
        aria-label="灯宠（点击查看台词，长按唤起 AI）"
        title="点灯问智"
        onPointerDown={onPointerDown}
        onPointerMove={cancelPress}
        onPointerUp={cancelPress}
        onPointerCancel={() => {
          if (pressTimer.current) {
            clearTimeout(pressTimer.current);
            pressTimer.current = null;
          }
          pressOrigin.current = null;
        }}
        onClick={onClick}
        onContextMenu={(e) => e.preventDefault()}
      >
        <span className="lamp-pet__halo" aria-hidden="true" data-lamp-halo />
        {assetSrc ? (
          <img
            className="lamp-pet__asset"
            data-lamp-asset
            src={assetSrc}
            alt=""
            draggable={false}
          />
        ) : (
          <span
            className="lamp-pet__fallback"
            data-lamp-fallback
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
              <path d="M12 2c1.8 2.4 3 4.4 3 6.2A3 3 0 0 1 12 11a3 3 0 0 1-3-2.8C9 6.4 10.2 4.4 12 2Z" />
              <path d="M7 13h10l-1.2 7.2a2 2 0 0 1-2 1.8h-3.6a2 2 0 0 1-2-1.8L7 13Z" />
            </svg>
          </span>
        )}
      </button>

      <button
        type="button"
        className="lamp-pet-riddle-entry"
        data-lamp-riddle-entry
        aria-label="出灯谜"
        title="灯谜"
        onClick={() => void nextRiddle()}
      >
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          <path d="M5 5h14v11H5z" />
          <path d="M8 9h8M8 12h5" />
        </svg>
      </button>
    </div>,
    document.body,
  );
}

export default LampPet;
