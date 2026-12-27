import { readProof } from "../../utils/read-proof";
import { Extra } from "./Extra";
import { View, Text, Input, Textarea, Picker, Image } from "@tarojs/components";
import Taro, { useRouter, useDidShow } from "@tarojs/taro";
import { useState, useRef } from "react";
import { club, warn, go } from "../../services/club";
import { uploadAvatar } from "../../services";
import { getRole } from "../../utils/role";
import "./index.scss";
const names: Record<string, string> = {
  salary: "月度账单",
  quality: "服务质量",
  profile: "公开资料",
  promotion: "晋级考核",
  cases: "申请记录",
  exit: "退出退押",
  appeal: "评价申诉",
  incident: "订单申诉",
  decline: "拒单复核",
  push: "消息订阅",
  shift: "我的排班",
  insights: "收入与周报",
  learn: "公告与培训",
  feedback: "满意度反馈",
  recheck: "申请复核"
};
const states: Record<string, string> = {
  pending: "待审核",
  payable: "待退押",
  approved: "已通过",
  rejected: "未通过",
  paid: "已退押",
  valid: "有效",
  held: "冻结",
  reversed: "冲回"
};
const labels = {
  workerNickname: "打手昵称",
  bio: "个人介绍",
  skills: "擅长技能",
  maps: "熟悉地图",
  voice: "语音风格",
  experience: "战绩与经验",
  serviceHours: "可服务时间"
};
type Profile = Partial<Record<keyof typeof labels | "workerAvatar", string>> & { album?: string[] };
type Line = {
  title: string;
  orderNo: string;
  gross: number;
  fee: number;
  deposit: number;
  net: number;
  state: string;
  inMonth: boolean;
  reversed: boolean;
};
type Hub = {
  month: string;
  stats: {
    recent: number;
    total: number;
    positive: number;
    issues: number;
    rated: number;
    qualified: boolean;
    policy: { jobs: number; positive: number };
  };
  favorites: number;
  accepted: number;
  declined: number;
  profile?: Profile;
  paid: number;
  recovered: number;
  amount: number;
  debt: number;
  deposit: number;
  blocked: boolean;
  grade: string;
  exitState: string;
  template: string;
  push: string;
  lines: Line[];
  reviews: { id: string; serviceTitle: string; rating: number; review: string }[];
  cases: {
    id: string;
    kind: string;
    status: string;
    result: string;
    createdAt: string;
    payload: { text: string; orderNo?: string; amount?: number };
  }[];
};
const money = (n: number) => "¥" + (n / 100).toFixed(2);
export default function WorkerHub() {
  const params = useRouter().params;
  const [score, rate] = useState(0);
  const [mode, tab] = useState(params.mode || "salary"),
    [data, set] = useState<Hub>(),
    [form, edit] = useState<Profile>({}),
    [text, note] = useState(""),
    [picture, attach] = useState(""),
    [busy, lock] = useState(false);
  const version = useRef(0),
    ready = useRef(false);
  async function load(month = "") {
    const key = ++version.current;
    try {
      if (getRole() !== "worker") throw Error("请切换到打手端");
      const h = await club<Hub>("worker-hub?month=" + month);
      if (key !== version.current) return;
      set(h);
      if (!ready.current) {
        edit(h.profile || {});
        ready.current = true;
      }
    } catch (e) {
      warn(e);
    }
  }
  useDidShow(() => {
    void load(data?.month);
  });
  async function choose(kind: string, caseId?: string) {
    try {
      const path = (await Taro.chooseImage({ count: 1, sizeType: ["compressed"] }))
        .tempFilePaths[0];
      if (!path) return;
      if (kind === "proof") {
        const image = await readProof(path);
        if (caseId) {
          await club("more-proof", { id: caseId, image });
          void Taro.showToast({ title: "已补充凭证" });
          return;
        }
        attach(image);
        return;
      }
      const url = await uploadAvatar(path);
      edit((prev) =>
        kind === "album"
          ? { ...prev, album: [...(prev.album || []), url] }
          : { ...prev, workerAvatar: url }
      );
    } catch (e) {
      warn(e);
    }
  }
  async function submit() {
    if (busy) return;
    lock(true);
    try {
      if (
        mode === "exit" &&
        !(
          await Taro.showModal({
            title: "暂停接单并申请退出？",
            content: "当前订单仍需处理，可继续提现。退押完成后将关闭打手权限。"
          })
        ).confirm
      )
        return;
      await club("worker-case", {
        ...(mode === "profile" ? form : {}),
        kind: mode,
        score,
        text,
        id: params.id,
        image: picture
      });
      tab("cases");
      note("");
      attach("");
      await load();
      void Taro.showToast({ title: "已提交" });
    } catch (e) {
      warn(e);
    } finally {
      lock(false);
    }
  }
  async function subscribe(template: string) {
    if (process.env.TARO_ENV === "h5")
      return void Taro.showToast({ title: "网页版请查看站内消息", icon: "none" });
    try {
      const response = await Taro.requestSubscribeMessage({
        tmplIds: [template]
      } as Taro.requestSubscribeMessage.Option);
      await club("worker-push", {
        template,
        accept: (response as unknown as Record<string, string>)[template] === "accept"
      });
      await load();
    } catch (e) {
      warn(e);
    }
  }
  if (!data)
    return (
      <View className="flow-page" onClick={() => void load()}>
        正在获取打手资料 · 点击重试
      </View>
    );
  const { stats: s, lines } = data;
  const sum = (key: "gross" | "fee" | "net" | "deposit") =>
    lines.reduce((a, l) => a + (l.inMonth ? l[key] : 0), 0);
  return (
    <View className="flow-page workerHub">
      <View className="flow-links">
        {[
          "salary",
          "quality",
          "profile",
          "promotion",
          "push",
          "insights",
          "shift",
          "learn",
          "feedback",
          "cases",
          "exit"
        ].map((k) => (
          <Text
            key={k}
            className={mode === k ? "flow-active" : ""}
            onClick={() => {
              tab(k);
              note("");
              attach("");
            }}
          >
            {names[k]}
          </Text>
        ))}
      </View>
      <View className="flow-title">{names[mode]}</View>
      {["shift", "insights", "learn"].includes(mode) && <Extra key={mode} mode={mode} />}
      {mode === "feedback" && (
        <View className="flow-copy">
          请评价平台并填写建议
          <View className="flow-links">
            {[1, 2, 3, 4, 5].map((n) => (
              <Text key={n} onClick={() => rate(n)}>
                {score >= n ? "★" : "☆"} {n}分
              </Text>
            ))}
          </View>
        </View>
      )}
      {mode === "salary" && (
        <>
          <View className="flow-card">
            <Picker
              mode="date"
              fields="month"
              value={data.month}
              onChange={(e) => void load(String(e.detail.value))}
            >
              <View className="flow-title">{data.month} ▾ · 按北京时间</View>
            </Picker>
            <View>结算原价 {money(sum("gross"))}</View>
            <View className="flow-copy">
              平台抽成 −{money(sum("fee"))} · 单抵 −{money(sum("deposit"))}
            </View>
            <View>结单净额 {money(sum("net"))}</View>
            <View className="flow-copy">
              本月冲回净额 −{money(lines.reduce((n, l) => n + (l.reversed ? l.net : 0), 0))} ·
              已追偿 {money(data.recovered)}
            </View>
            <View>本月实际发放 {money(data.paid)}</View>
          </View>
          <View className="flow-card">
            当前押金 {money(data.deposit)} · 欠款 {money(data.debt)}
            <View className="flow-action" onClick={() => go("/pages/withdraw/index")}>
              {data.blocked ? "暂停提现 · 查看明细" : "可提现 " + money(data.amount) + " ›"}
            </View>
          </View>
          {!lines.length && <View className="flow-copy">本月暂无结算或冲回</View>}
          {lines.map((l) => (
            <View className="flow-card" key={l.orderNo}>
              {l.title} · {states[l.state]}
              <View className="flow-copy">
                {l.orderNo} {l.inMonth ? "" : "跨月冲回"}
                <View>
                  原价 {money(l.gross)} − 抽成 {money(l.fee)} − 单抵 {money(l.deposit)}
                </View>
              </View>
              净额 {money(l.net)}
            </View>
          ))}
        </>
      )}
      {["quality", "promotion"].includes(mode) && (
        <View className="flow-card">
          {data.grade === "top" ? "顶级 · 15%" : "普通 · 20%"} · {data.favorites} 人收藏
          <View className="flow-copy">
            累计完成 {s.total} · 接单 {data.accepted} · 计入拒单 {data.declined} · 核实投诉{" "}
            {s.issues}
            <View>
              近30天完成 {s.recent} 单 ·{" "}
              {s.rated ? s.positive + "% 好评（" + s.rated + " 条）" : "暂无评分"}
            </View>
          </View>
          {mode === "promotion" && (
            <View>
              近30天至少 {s.policy.jobs} 单，好评率 ≥ {s.policy.positive}% ·{" "}
              {s.qualified
                ? "可提交人工审核"
                : "还差 " +
                  Math.max(0, s.policy.jobs - s.recent) +
                  " 单 · 好评率差 " +
                  Math.max(0, s.policy.positive - s.positive) +
                  " 个百分点"}
              <View style={{ height: "8px", background: "#42424b", margin: "12px 0" }}>
                <View
                  style={{
                    height: "8px",
                    background: "#bd98ff",
                    width:
                      Math.min(
                        100,
                        s.policy.jobs ? (s.recent * 100) / s.policy.jobs : 100,
                        s.policy.positive ? (s.positive * 100) / s.policy.positive : 100
                      ) + "%"
                  }}
                />
              </View>
              {data.grade !== "top" && (
                <View>
                  晋级后抽成降至15%，按所选月原价估算可多得 {money(Math.round(sum("gross") * 0.05))}
                </View>
              )}
            </View>
          )}
        </View>
      )}
      {mode === "quality" &&
        data.reviews.map((v) => (
          <View className="flow-card" key={v.id}>
            {v.serviceTitle} · {v.rating} 星
            <View className="flow-copy">{v.review || "未填写文字"}</View>
            <Text
              onClick={() =>
                go("/pages/worker-hub/index?mode=appeal&id=" + encodeURIComponent(v.id))
              }
            >
              申请复核 ›
            </Text>
          </View>
        ))}
      {mode === "push" && (
        <View className="flow-card">
          派单、消息、预约、验收、结算、退款和发放均可在站内查看。
          {process.env.TARO_ENV === "h5"
            ? "关注澜动电竞club 后可接收已开通的派单提醒，请以工作台为准。"
            : "微信每次授权仅提醒下一笔新派单。"}
          <View className="flow-copy">
            {process.env.TARO_ENV === "h5"
              ? null
              : data.template
                ? data.push || "未授权"
                : "微信模板尚未配置"}
          </View>
          {process.env.TARO_ENV !== "h5" && data.template && (
            <View className="flow-action" onClick={() => void subscribe(data.template)}>
              订阅下一笔新派单
            </View>
          )}
          <View className="flow-links" onClick={() => go("/pages/inbox/index")}>
            查看站内消息 ›
          </View>
        </View>
      )}
      {mode === "profile" && (
        <View className="flow-card">
          审核通过后公开展示
          {Object.entries(labels).map(([k, label]) => (
            <Input
              key={k}
              className="flow-field"
              placeholder={label}
              value={form[k as keyof typeof labels] || ""}
              onInput={(e) => edit({ ...form, [k]: e.detail.value })}
            />
          ))}
          <View className="flow-links">
            <Text onClick={() => void choose("avatar")}>更换头像</Text>
            {form.workerAvatar && <Image src={form.workerAvatar} />}
          </View>
          <View className="flow-links">
            {(form.album || []).map((url, i) => (
              <Image
                key={url + i}
                src={url}
                onClick={() => edit({ ...form, album: form.album?.filter((_, n) => n !== i) })}
              />
            ))}
            {(form.album?.length || 0) < 9 && (
              <Text onClick={() => void choose("album")}>添加相册 · 点图移除</Text>
            )}
          </View>
        </View>
      )}
      {mode === "cases" &&
        (!data.cases.length ? (
          <View>暂无申请</View>
        ) : (
          data.cases.map((c) => (
            <View key={c.id} className="flow-card">
              {names[c.kind]} · {states[c.status]}
              <View className="flow-copy">
                {new Date(c.createdAt).toLocaleString()} {c.payload.orderNo} {c.payload.text}{" "}
                {c.payload.amount != null ? money(c.payload.amount) : ""}
              </View>
              {c.result}
              {c.status === "pending" && ["incident", "appeal", "recheck"].includes(c.kind) && (
                <View className="flow-links" onClick={() => void choose("proof", c.id)}>
                  补充凭证 ›
                </View>
              )}
              {c.status === "pending" && (
                <View className="flow-copy">
                  {Date.now() - Date.parse(c.createdAt) > 86400000
                    ? "超过24小时 · 已提示客服"
                    : "平台受理中 · 目标24小时内处理"}
                </View>
              )}
              {c.status === "rejected" && ["incident", "appeal", "decline"].includes(c.kind) && (
                <View
                  className="flow-links"
                  onClick={() => go("/pages/worker-hub/index?mode=recheck&id=" + c.id)}
                >
                  申请复核 ›
                </View>
              )}
            </View>
          ))
        ))}
      {mode === "exit" && (
        <View className="flow-card">
          当前押金 {money(data.deposit)} · {states[data.exitState] || "未申请"}
          <View className="flow-copy">
            申请后暂停新派单。结清在途订单、申诉、欠款和待发收益后，财务核对最终金额，人工退押并登记凭证。
          </View>
        </View>
      )}
      {(["incident", "appeal", "profile", "recheck", "feedback"].includes(mode) ||
        (mode === "promotion" && s.qualified && data.grade !== "top") ||
        (mode === "exit" && !data.exitState)) && (
        <View className="flow-card">
          <Textarea
            className="flow-field multi"
            value={text}
            maxlength={500}
            placeholder={params.id ? "说明遇到的问题和诉求" : "补充说明（选填）"}
            onInput={(e) => note(e.detail.value)}
          />
          {["incident", "appeal"].includes(mode) && (
            <View className="flow-links" onClick={() => void choose("proof")}>
              {picture ? "已选截图 · 重新选择" : "添加举证截图"}
            </View>
          )}
          <View className="flow-action" onClick={() => void submit()}>
            {busy ? "提交中…" : "提交审核"}
          </View>
        </View>
      )}
    </View>
  );
}
