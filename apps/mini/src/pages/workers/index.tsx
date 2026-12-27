import { browse } from "../../services/club";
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
        {w.away ? "暂离" : w.online ? w.busy || "● 空闲" : "离线"}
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
  const [map, setMap] = useState(""),
    [platform, platformOf] = useState(""),
    [service, setService] = useState("");
  const seq = useRef(0);
  async function load(nextMode = mode, append = false, query = keyword) {
    const n = ++seq.current;
    busy(true);
    fail("");
    try {
      if (!getToken() && ["favorites", "recent"].includes(nextMode)) throw Error("请先登录");
      const result = await (getToken() ? club<Roster> : browse<Roster>)(
        "workers?id=" +
          encodeURIComponent(id) +
          "&platform=" +
          platform +
          "&map=" +
          encodeURIComponent(map) +
          "&service=" +
          encodeURIComponent(service) +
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
    void load();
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
            <View className="flow-card">
              <View className="flow-links">
                {[
                  ["", "全部平台"],
                  ["pc", "端游"],
                  ["mobile", "手游"]
                ].map(([k, l]) => (
                  <Text key={l} onClick={() => platformOf(k)}>
                    {platform === k ? "● " : ""}
                    {l}
                  </Text>
                ))}
              </View>
              <Input
                className="flow-field"
                placeholder="擅长地图，如航天"
                value={map}
                onInput={(e) => setMap(e.detail.value)}
              />
              <Input
                className="flow-field"
                placeholder="服务关键词，如护航"
                value={service}
                onInput={(e) => setService(e.detail.value)}
              />
            </View>
          )}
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
          {a.quality && (
            <View className="flow-copy">
              <View>
                近30天完成 {a.quality.recent} 单 · 好评{" "}
                {a.quality.good == null ? "暂无评分" : a.quality.good + "%"}
              </View>
              <View>
                累计服务 {a.quality.hours} 小时 · 回头客{" "}
                {a.quality.repeat == null ? "暂无" : a.quality.repeat + "%"} · 核实投诉{" "}
                {a.quality.issues} 件
              </View>
            </View>
          )}
          {!!a.certifications?.length && (
            <View style={{ color: "#73eac2" }}>平台认证 · {a.certifications.join(" / ")}</View>
          )}
          {a.acceptance != null && (
            <View className="flow-copy">接单率 {a.acceptance}% · 仅统计已响应派单</View>
          )}
          {[a.serviceHours, a.maps, a.skills, a.voice, a.experience].some(Boolean) && (
            <View className="flow-copy">
              个人自述 ·{" "}
              {[a.serviceHours, a.maps, a.skills, a.voice, a.experience]
                .filter(Boolean)
                .join(" · ")}
            </View>
          )}
          {a.average != null && <View>近期平均等待 {a.average} 分钟</View>}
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
              !getToken()
                ? void Taro.switchTab({ url: "/pages/me/index" })
                : void favorite("worker", w.id, !w.favorite)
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
                      !getToken()
                        ? void Taro.switchTab({ url: "/pages/me/index" })
                        : go(
                            "/pages/checkout/index?id=" +
                              encodeURIComponent(p.id) +
                              "&worker=" +
                              w.id
                          )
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
        <View className="flow-skeleton" aria-label="加载中" />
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
