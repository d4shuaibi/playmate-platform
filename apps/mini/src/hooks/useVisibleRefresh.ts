import { useDidHide, useDidShow } from "@tarojs/taro";
import { useEffect, useRef, useState } from "react";
// 仅在前台轮询，上一轮完成前不再发请求。
export function useVisibleRefresh(enabled: boolean, run: () => Promise<unknown>, delay = 10000) {
  const [visible, show] = useState(true);
  const task = useRef(run);
  task.current = run;
  useDidShow(() => show(true));
  useDidHide(() => show(false));
  useEffect(() => {
    if (!enabled || !visible) return;
    let stopped = false;
    let timer = setTimeout(refresh, delay);
    async function refresh() {
      try {
        await task.current();
      } catch {
        /* 页面保留上一次成功数据 */
      } finally {
        if (!stopped) timer = setTimeout(refresh, delay);
      }
    }
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [enabled, visible, delay]);
}
