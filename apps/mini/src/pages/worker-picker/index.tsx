import { View, Image, Text } from "@tarojs/components";
import Taro, { useRouter, useReachBottom } from "@tarojs/taro";
import { useState, useEffect, useRef } from "react";
import { miniImageSrc } from "../../services/mini-me";
import { listAvailableWorkers, type AvailableWorker } from "../../services/orders";

export default function WorkerPicker() {
  const { key, selected, productId } = useRouter().params;
  const [items, setItems] = useState<AvailableWorker[]>([]);
  const [more, setMore] = useState(true);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const busy = useRef(false);
  async function load(after = "") {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError(false);
    try {
      const page = await listAvailableWorkers(productId ?? "", after);
      setItems((old) => (after ? [...old, ...page.items] : page.items));
      setMore(page.hasMore);
    } catch {
      setError(true);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  function next() {
    if (more) void load(items[items.length - 1]?.id);
  }
  useReachBottom(next);
  function choose(worker?: AvailableWorker) {
    Taro.eventCenter.trigger("worker-choice-" + key, worker);
    void Taro.navigateBack();
  }
  return (
    <View className="flow-page">
      <View className="flow-title">选择在线打手</View>
      <View className="flow-copy">仅展示可服务该商品的在线打手。</View>
      <View className="flow-links">
        <Text onClick={() => choose()}>改由客服派单</Text>
        <Text onClick={() => void load()}>刷新列表</Text>
      </View>
      {items.map((w) => (
        <View key={w.id} className="flow-card" onClick={() => choose(w)}>
          <View style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            {w.avatarUrl ? (
              <Image
                style={{ width: "46px", height: "46px", borderRadius: "50%" }}
                mode="aspectFill"
                src={miniImageSrc(w.avatarUrl)}
              />
            ) : (
              <View
                style={{
                  width: "46px",
                  lineHeight: "46px",
                  textAlign: "center",
                  background: "#453960",
                  borderRadius: "50%"
                }}
              >
                {Array.from(w.name)[0]}
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ fontWeight: 700, fontSize: "16px" }}>{w.name}</View>
              {w.workerCode && !w.name.endsWith(w.workerCode) && (
                <View style={{ color: "#aca5ba", fontSize: "12px" }}>{w.workerCode}</View>
              )}
              <Text style={{ color: "#68dfb0", fontSize: "12px" }}>
                {w.grade === "top" ? "顶级" : "普通"} · {w.busy || "空闲"}
              </Text>
            </View>
            <Text style={{ color: "#d7bfff" }}>{w.id === selected ? "已选" : "选择 ›"}</Text>
          </View>
          <View
            style={{
              marginTop: "12px",
              borderTop: "1px solid #393842",
              paddingTop: "10px",
              display: "flex",
              justifyContent: "space-between",
              fontSize: "13px"
            }}
          >
            <Text style={{ color: w.rating ? "#ffd689" : "#aaa5b6" }}>
              {w.rating ? "★ " + w.rating.toFixed(1) + "（" + w.reviews + " 条评价）" : "暂无评分"}
            </Text>
            <Text>已完成 {w.completed} 单</Text>
          </View>
          <View className="flow-links">
            <Text>{w.average != null ? "平均等待 " + w.average + " 分钟" : "暂无等待统计"}</Text>
            <Text
              onClick={(e) => {
                e.stopPropagation();
                void Taro.navigateTo({
                  url: "/pages/workers/index?id=" + encodeURIComponent(w.id)
                });
              }}
            >
              主页与评价 ›
            </Text>
          </View>
          {w.bio && <View className="flow-copy">{w.bio}</View>}
        </View>
      ))}
      {loading ? (
        <View>加载中…</View>
      ) : error ? (
        <View className="flow-action" onClick={next}>
          加载失败，点击重试
        </View>
      ) : !items.length ? (
        <View className="flow-card">暂无在线打手，可稍后刷新或选择客服派单。</View>
      ) : more ? (
        <View className="flow-copy" onClick={next}>
          加载更多
        </View>
      ) : null}
    </View>
  );
}
