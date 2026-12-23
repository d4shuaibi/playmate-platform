import { apiPaths } from "./api-paths";
import { request } from "./http";
import { getRole, subscribeRoleChange } from "../utils/role";
import { getToken } from "../utils/session";

type Listener = (version: string) => void;
const listeners = new Set<Listener>();
let latest: string | undefined;
export const currentLedgerVersion = () => latest;
export function subscribeLedger(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export async function checkWorkerAccess() {
  const response = await request<{ allowed: boolean; ledgerRevision?: number }>(
    apiPaths.workerAccess
  );
  if (!getToken() || response.data?.allowed !== true) throw new Error("无法确认打手权限，请重试");
  return response.data.ledgerRevision;
}

// 复用前台权限检查，无需逐页轮询全量订单。
export function watchWorkerAccess() {
  let timer: ReturnType<typeof setInterval> | undefined;
  let pending = false;
  let disposed = false;
  const check = () => {
    if (pending || getRole() !== "worker") return;
    pending = true;
    const token = getToken();
    // 网络异常不等于禁用，只有明确的拒绝才由 HTTP 层退出打手端。
    void checkWorkerAccess()
      .then((revision) => {
        if (disposed || token !== getToken() || getRole() !== "worker") return;
        const day = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
        const version = day + ":" + (revision ?? Math.floor(Date.now() / 30000));
        latest = version;
        listeners.forEach((listener) => listener(version));
      })
      .catch(() => undefined)
      .finally(() => {
        pending = false;
      });
  };
  const stop = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const sync = () => {
    stop();
    if (getRole() === "worker") {
      timer = setInterval(check, 10000);
      check();
    } else latest = undefined;
  };
  const unsubscribe = subscribeRoleChange(sync);
  sync();
  return () => {
    stop();
    disposed = true;
    unsubscribe();
  };
}
