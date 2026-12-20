import { View, Image } from "@tarojs/components";
import Taro, { useRouter } from "@tarojs/taro";
import { useState, useEffect } from "react";
import { fetchMiniNotices, peekMiniNotices, type MiniNotice } from "../../services/home-content";

const filterNotices = (rows: MiniNotice[], id?: string) =>
  rows.filter((row) => !id || row.id === id);

export default function News() {
  const id = useRouter().params.id;
  const cached = peekMiniNotices();
  const [items, set] = useState<MiniNotice[]>(() => (cached ? filterNotices(cached, id) : []));
  const [hint, msg] = useState(() => {
    if (!cached) return "加载中…";
    return filterNotices(cached, id).length ? "" : "暂无公告";
  });

  useEffect(() => {
    fetchMiniNotices()
      .then((rows) => {
        const next = filterNotices(rows, id);
        set(next);
        msg(next.length ? "" : "暂无公告");
      })
      .catch(() => {
        if (!peekMiniNotices()) msg("加载失败，请稍后重试");
      });
  }, [id]);

  return (
    <View className="flow-page">
      {items.length
        ? items.map((r) => (
            <View key={r.id} className="flow-card">
              <View className="flow-copy">{r.content}</View>
              {r.imageUrl && (
                <Image
                  mode="widthFix"
                  style={{ width: "100%" }}
                  src={r.imageUrl}
                  onClick={() => Taro.previewImage({ urls: [r.imageUrl!] })}
                />
              )}
            </View>
          ))
        : hint}
    </View>
  );
}
