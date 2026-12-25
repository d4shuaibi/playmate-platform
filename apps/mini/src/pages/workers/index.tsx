import { View, Text, Input, Image } from "@tarojs/components";
import Taro, { useRouter, useDidShow } from "@tarojs/taro";
import { useState, useRef } from "react";
import {
  club,
  go,
  warn,
  favorite,
  type Worker,
  type Roster,
  type Review
} from "../../services/club";
import { miniImageSrc } from "../../services/mini-me";
import { getToken } from "../../utils/session";
import "./index.scss";

function Face({ w }: { w: Worker }) {
  return (
    <View className="roster-head">
      {w.avatarUrl ? (
        <Image className="roster-avatar" src={miniImageSrc(w.avatarUrl)} mode="aspectFill" />
      ) : (
        <View className="roster-avatar">{Array.from(w.name)[0]}</View>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <View className="roster-name">{w.name}</View>
        <Text className="roster-sub">
          {w.workerCode} · {w.grade === "top" ? "顶级" : "普通"}
        </Text>
      </View>
      <Text style={{ color: w.online ? "#68e0ae" : "#acabbc" }}>
        {w.online ? "● 在线" : "休息中"}
      </Text>
    </View>
  );
}
const modes = [
  ["all", "全部"],
  ["online", "在线"],
  ["favorites", "已收藏"],
  ["recent", "最近合作"]
];
export default function Workers() {
  const { id = "", mode: initial = "all" } = useRouter().params;
  const [mode, setMode] = useState(initial),
    [keyword, search] = useState(""),
    [items, set] = useState<Worker[]>([]),
    [reviews, comments] = useState<Review[]>([]),
    [more, showMore] = useState(false),
    [error, fail] = useState(""),
    [loading, busy] = useState(true);
  const seq = useRef(0);
  async function load(nextMode = mode, append = false, query = keyword) {
    const n = ++seq.current;
    busy(true);
    fail("");
    try {
      const result = await club<Roster>(
        "workers?id=" +
          encodeURIComponent(id) +
          "&mode=" +
          nextMode +
          "&keyword=" +
          encodeURIComponent(query) +
          "&offset=" +
          (append && !id ? items.length : 0) +
          "&reviewOffset=" +
          (append && id ? reviews.length : 0)
      );
      if (n !== seq.current) return;
      set((old) => (append && !id ? [...old, ...result.items] : result.items));
      comments((old) => (append ? [...old, ...result.reviews] : result.reviews));
      showMore(id ? result.reviews.length === 20 : result.more);
    } catch (e) {
      if (n === seq.current) fail(e instanceof Error ? e.message : "加载失败");
    } finally {
      if (n === seq.current) busy(false);
    }
  }
  useDidShow(() => {
    if (getToken()) void load();
    else {
      busy(false);
      fail("请先登录");
    }
  });
  const w = items[0];
  return (
    <View className="flow-page roster">
      {!id && (
        <>
          <View className="flow-title">找打手</View>
          <View className="flow-links">
            {modes.map(([value, label]) => (
              <Text
                key={value}
                className={mode === value ? "flow-active" : ""}
                onClick={() => {
                  setMode(value);
                  search("");
                  set([]);
                  void load(value, false, "");
                }}
              >
                {label}
              </Text>
            ))}
          </View>
          {mode !== "recent" && (
            <View className="roster-head">
              <Input
                className="flow-field"
                style={{ flex: 1 }}
                placeholder="昵称或打手编号"
                confirmType="search"
                value={keyword}
                onInput={(e) => search(e.detail.value)}
                onConfirm={(e) => void load(mode, false, e.detail.value)}
              />
              <Text onClick={() => void load()}>搜索</Text>
            </View>
          )}
        </>
      )}
      {items.map((a) => (
        <View
          className="flow-card"
          key={a.id}
          onClick={() => {
            if (!id) go("/pages/workers/index?id=" + a.id);
          }}
        >
          <Face w={a} />
          <View className="flow-links">
            <Text style={{ color: "#f8cf83" }}>
              {a.rating ? "★ " + a.rating.toFixed(1) + " · " + a.reviews + " 条评价" : "暂无评分"}
            </Text>
            <Text>已完成 {a.completed} 单</Text>
          </View>
          {a.bio && <View className="flow-copy">{a.bio}</View>}
          {!id && (
            <View className="flow-links">
              <Text>
                {Array.from(
                  new Set(a.products.map((p) => (p.platform === "pc" ? "端游" : "手游")))
                ).join(" / ") || "暂无上架服务"}
              </Text>
              <Text style={{ color: "#d8bbff" }}>查看详情 ›</Text>
            </View>
          )}
        </View>
      ))}
      {id && w && (
        <>
          <View
            className="flow-action"
            onClick={() =>
              void favorite("worker", w.id, !w.favorite)
                .then((on) => set([{ ...w, favorite: on }]))
                .catch(warn)
            }
          >
            {w.favorite ? "★ 已收藏 · 取消" : "☆ 收藏打手"}
          </View>
          {!!w.album.length && (
            <View className="flow-card">
              <View className="flow-title">个人相册</View>
              <View className="roster-album">
                {w.album.map((url, i) => (
                  <Image
                    key={i}
                    src={miniImageSrc(url)}
                    mode="aspectFill"
                    onClick={() =>
                      void Taro.previewImage({
                        urls: w.album.map((u) => miniImageSrc(u)),
                        current: miniImageSrc(url)
                      })
                    }
                  />
                ))}
              </View>
            </View>
          )}
          <View className="flow-card">
            <View className="flow-title">可选服务</View>
            {!w.online && <View className="flow-copy">打手正在休息，可先收藏。</View>}
            {!w.products.length && <View>暂无可选商品</View>}
            {w.products.map((p) => (
              <View className="roster-product" key={p.id}>
                <View
                  style={{ flex: 1 }}
                  onClick={() => go("/pages/goods-detail/index?id=" + encodeURIComponent(p.id))}
                >
                  {p.name} ›
                  <View className="roster-sub">
                    {p.gameName} · {p.platform === "pc" ? "端游" : "手游"} · ¥{p.price.toFixed(2)}
                  </View>
                </View>
                {w.online && (
                  <Text
                    className="roster-pick"
                    onClick={() =>
                      go("/pages/checkout/index?id=" + encodeURIComponent(p.id) + "&worker=" + w.id)
                    }
                  >
                    选他下单
                  </Text>
                )}
              </View>
            ))}
          </View>
          <View className="flow-title">老板评价 · {w.reviews}</View>
          {reviews.map((r, i) => (
            <View key={i} className="flow-card">
              <Text style={{ color: "#f8cf83" }}>{"★".repeat(r.rating)}</Text>
              <View>{r.review}</View>
              <View className="roster-sub">
                {r.serviceTitle} · {r.completedAt.slice(0, 10)}
              </View>
            </View>
          ))}
        </>
      )}
      {loading ? (
        <View>加载中…</View>
      ) : error ? (
        <View
          className="flow-action"
          onClick={() =>
            getToken() ? void load() : void Taro.switchTab({ url: "/pages/me/index" })
          }
        >
          {error} · {getToken() ? "重试" : "去登录"}
        </View>
      ) : !items.length ? (
        <View className="flow-card">{id ? "打手目前不可用" : "暂无符合条件的打手"}</View>
      ) : more ? (
        <View className="flow-action" onClick={() => void load(mode, true)}>
          加载更多
        </View>
      ) : null}
    </View>
  );
}
