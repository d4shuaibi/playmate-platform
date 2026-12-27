import { useDidHide, useDidShow } from "@tarojs/taro";
import { useEffect, useRef } from "react";
import { getRole } from "../utils/role";
import { subscribeLedger, currentLedgerVersion } from "../services/worker-access";

// 切回页面立即读取。前台停留时只在账目版本变化后重读，慢请求期间合并刷新。
export function useWorkerRefresh(load: (silent: boolean) => Promise<void | boolean>, key = "") {
  const latest = useRef(load);
  latest.current = load;
  const visible = useRef(true);
  const refresh = useRef(() => {});
  useDidHide(() => {
    visible.current = false;
  });
  useDidShow(() => {
    if (!visible.current) {
      visible.current = true;
      refresh.current();
    }
  });
  useEffect(() => {
    let active = true,
      running = false,
      queued = false;
    let applied: string | undefined;
    let first = true;
    const run = async () => {
      if (!active || !visible.current || getRole() !== "worker") return;
      if (running) {
        queued = true;
        return;
      }
      running = true;
      const version = currentLedgerVersion();
      try {
        const ok = await latest.current(!first);
        if (ok !== false) {
          applied = version;
          first = false;
        } else applied = undefined;
      } finally {
        running = false;
        if (queued) {
          queued = false;
          void run();
        }
      }
    };
    refresh.current = () => void run();
    const unsubscribe = subscribeLedger((version) => {
      if (version !== applied) void run();
    });
    void run();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [key]);
}
