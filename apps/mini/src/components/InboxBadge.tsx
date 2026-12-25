import { Text } from "@tarojs/components";
import { useDidShow } from "@tarojs/taro";
import { useState } from "react";
import { useVisibleRefresh } from "../hooks/useVisibleRefresh";
import { getToken } from "../utils/session";
import { club, go } from "../services/club";
export function InboxBadge({ worker = false }: { worker?: boolean }) {
  const [count, show] = useState(0);
  async function load() {
    const token = getToken();
    if (!token) return show(0);
    const data = await club<{ unread: number }>(
      "inbox?count=1&side=" + (worker ? "worker" : "user")
    );
    if (token === getToken()) show(data.unread);
  }
  useDidShow(() => void load().catch(() => undefined));
  useVisibleRefresh(true, load, 30000);
  return (
    <Text
      style={{ color: "#ddcaff", fontSize: "13px" }}
      onClick={() => {
        if (worker) go("/pages/inbox/index");
      }}
    >
      {worker ? "消息 " : ""}
      {count > 0 ? (count > 99 ? "99+" : count) : ""}
    </Text>
  );
}
