import { View, Text, Input, Switch } from "@tarojs/components";
import { useEffect, useState } from "react";
import Taro from "@tarojs/taro";
import { club, warn } from "../../services/club";
import { type Focus, type Shift, money } from "../../services/shift";
export function Extra({ mode }: { mode: string }) {
  const [f, set] = useState<Focus>(),
    [s, update] = useState<Shift>({ start: 0, end: 24, days: [], products: [] }),
    [length, range] = useState(7),
    [info, read] = useState<{ featured: boolean; training: string; news: string }>();
  useEffect(() => {
    void club<Focus>("worker-focus")
      .then((d) => {
        set(d);
        if (d.shift) update(d.shift);
      })
      .catch(warn);
    void club<NonNullable<typeof info>>("worker-resources").then(read).catch(warn);
  }, []);
  if (!f) return <View>同步中…</View>;
  const period = f.trend.slice(-length),
    income = period.reduce((n, x) => n + x.income, 0),
    minutes = period.reduce((n, x) => n + x.minutes, 0),
    max = Math.max(1, ...period.map((d) => d.income));
  if (mode === "learn")
    return (
      <>
        <View className="flow-card">
          内部公告<View style={{ whiteSpace: "pre-wrap" }}>{info?.news || "暂无公告"}</View>
        </View>
        <View className="flow-card">
          培训中心<View style={{ whiteSpace: "pre-wrap" }}>{info?.training || "暂无课程"}</View>
        </View>
      </>
    );
  if (mode === "insights")
    return (
      <>
        <View className="flow-card">
          <View className="flow-links">
            {[7, 30].map((n) => (
              <Text key={n} className={length === n ? "flow-active" : ""} onClick={() => range(n)}>
                近{n}天
              </Text>
            ))}
          </View>
          <View className="flow-title">
            所得 {money(income)} · {period.reduce((n, x) => n + x.count, 0)} 单
          </View>
          <View className="flow-copy">
            服务 {Math.round(minutes)} 分钟 ·{" "}
            {minutes ? "平均 " + money((income * 60) / minutes) + "/时" : "暂无时薪"}
          </View>
          {period
            .slice()
            .reverse()
            .map((d) => (
              <View key={d.day} className="flow-links">
                <Text>{d.day.slice(5)}</Text>
                <View style={{ flex: 1 }}>
                  <View
                    style={{
                      width: (d.income / max) * 100 + "%",
                      background: "#b899ff",
                      height: "8px",
                      borderRadius: "5px"
                    }}
                  />
                </View>
                <Text>{money(d.income)}</Text>
              </View>
            ))}
        </View>
        <View className="flow-card">
          合作 {f.clients} 人 · 回头客 {f.repeat} 人 · 复购率{" "}
          {f.clients ? Math.round((f.repeat / f.clients) * 100) : 0}%
          <View className="flow-copy">
            累计被指定并派单 {f.chosen} 次 · 今日派单 {f.assigned} 次 · 近30天接单率{" "}
            {f.acceptance === null ? "暂无" : f.acceptance + "%"}
          </View>
        </View>
        <View className="flow-card">
          服务周报 · 近7天
          <View className="flow-copy">
            完成 {f.trend.slice(-7).reduce((n, x) => n + x.count, 0)} 单，所得{" "}
            {money(f.trend.slice(-7).reduce((n, x) => n + x.income, 0))}
          </View>
          {info?.featured ? "★ 优秀打手认证　" : ""}
          {f.repeat > 0 ? "★ 回头客认可　" : ""}
          {f.trend.some((x) => x.count) ? "★ 近期完单" : "完成首单解锁徽章"}
        </View>
      </>
    );
  return (
    <>
      <View className="flow-card">
        {f.available ? "当前可接单" : "检查在线状态、时段或授权"} · 资料完整度 {f.complete}%
        <View className="flow-copy">
          授权商品 {f.products.length} 个 · 未授权 {f.missing.join("、") || "无"}
        </View>
      </View>
      <View className="flow-card">
        接单时段 · 北京时间
        <View className="flow-links">
          {Array.from("日一二三四五六").map((v, i) => (
            <Text
              key={i}
              style={{ color: s.days.includes(i) ? "#76edb1" : "#bbb" }}
              onClick={() =>
                update({
                  ...s,
                  days: s.days.includes(i) ? s.days.filter((x) => x !== i) : [...s.days, i]
                })
              }
            >
              {v}
            </Text>
          ))}
        </View>
        <View className="flow-copy">不选表示每天，整点时段 0–24</View>
        <View className="flow-links">
          {(["start", "end"] as const).map((k) => (
            <Input
              key={k}
              className="flow-field"
              style={{ width: "36%" }}
              value={String(s[k])}
              type="number"
              onInput={(e) => update({ ...s, [k]: Number(e.detail.value) })}
            />
          ))}
        </View>
        <Input
          className="flow-field"
          value={s.free || ""}
          placeholder="预计空闲时间，例如 18:30"
          onInput={(e) => update({ ...s, free: e.detail.value })}
        />
        {(
          [
            ["leave", "临时请假"],
            ["noBooking", "暂停预约"],
            ["finish", "接完当前订单后下线"]
          ] as const
        ).map(([k, label]) => (
          <View key={k} className="flow-links">
            {label}
            <Switch checked={!!s[k]} onChange={(e) => update({ ...s, [k]: e.detail.value })} />
          </View>
        ))}
      </View>
      <View className="flow-card">
        接单商品 · 不选表示全部已授权
        {f.products.map((p) => (
          <View
            className="flow-links"
            key={p.id}
            onClick={() =>
              update({
                ...s,
                products: s.products.includes(p.id)
                  ? s.products.filter((id) => id !== p.id)
                  : [...s.products, p.id]
              })
            }
          >
            {p.name} {s.products.includes(p.id) ? "✓" : "○"}
          </View>
        ))}
      </View>
      <View
        className="flow-action"
        onClick={() =>
          void club("shift", s)
            .then(() => {
              void Taro.showToast({ title: "已保存" });
              void club<Focus>("worker-focus").then(set).catch(warn);
            })
            .catch(warn)
        }
      >
        保存排班
      </View>
    </>
  );
}
