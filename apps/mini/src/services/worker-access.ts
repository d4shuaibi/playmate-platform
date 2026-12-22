import { apiPaths } from "./api-paths";
import { request } from "./http";
import { getRole, subscribeRoleChange } from "../utils/role";
import { getToken } from "../utils/session";

export async function checkWorkerAccess() {
  const response = await request<{ allowed: boolean }>(apiPaths.workerAccess);
  if (!getToken() || response.data?.allowed !== true) throw new Error("无法确认打手权限，请重试");
}

// 后端每次请求均鉴权。这里只负责让停留在旧页面的用户也能收到禁用通知。
export function watchWorkerAccess() {
  let timer: ReturnType<typeof setInterval> | undefined;
  let pending = false;
  const check = () => {
    if (pending || getRole() !== "worker") return;
    pending = true;
    // 网络异常不等于禁用，只有明确的拒绝才由 HTTP 层退出打手端。
    void checkWorkerAccess()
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
    if (getRole() === "worker") timer = setInterval(check, 15000);
  };
  const unsubscribe = subscribeRoleChange(sync);
  sync();
  check();
  return () => {
    stop();
    unsubscribe();
  };
}
