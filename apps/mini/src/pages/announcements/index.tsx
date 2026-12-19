import { View, Image } from "@tarojs/components";
import Taro, { useRouter } from "@tarojs/taro";
import { useState, useEffect } from "react";
import { fetchMiniNotices, type MiniNotice } from "../../services/home-content";
export default function News() {
  const id = useRouter().params.id;
  const [items, set] = useState<MiniNotice[]>([]),
    [hint, msg] = useState("加载中…");
  useEffect(() => {
    fetchMiniNotices()
      .then((rows) => {
        set(rows.filter((r) => !id || r.id === id));
        msg("暂无公告");
      })
      .catch(() => msg("加载失败，请稍后重试"));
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
