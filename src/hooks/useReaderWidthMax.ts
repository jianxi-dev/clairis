import { useEffect, useState } from "react";
import { resolveReaderWidthMax } from "../lib/readerWidth";

/** 页面宽度滑块上限：跟随窗口宽度放大到满屏宽（resize 时更新）。 */
export function useReaderWidthMax(): number {
  const [max, setMax] = useState(() => resolveReaderWidthMax());
  useEffect(() => {
    const onResize = () => setMax(resolveReaderWidthMax());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return max;
}
