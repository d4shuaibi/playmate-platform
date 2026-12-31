import { Input, ScrollView, Text, View } from "@tarojs/components";
import { useRef, useState } from "react";
import { LoginModal } from "../../components/login-modal/LoginModal";
import { getToken } from "../../utils/session";
import { askCustomerAgent, type AgentChatResult } from "../../services/customer-service";

const topics = [
  [
    "下单前需要确认什么？",
    "付款后怎么派单？",
    "打手迟到了，可以换人吗？",
    "退款需要满足哪些条件？"
  ],
  ["物资搜撤的物资归属怎么算？", "炸单了怎么办？", "怎么申请售后？", "订单验收规则是什么？"]
];

type Turn = {
  question: string;
  productId?: string;
  label?: string;
  result?: AgentChatResult | "failed";
};

export function AgentChat({ onHuman }: { onHuman: () => void }) {
  const [draft, setDraft] = useState("");
  const [batch, setBatch] = useState(0);
  const [login, setLogin] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const sending = useRef(false);
  const pending = turns.length > 0 && !turns[turns.length - 1].result;

  // 选择平台时重新提交原问题和商品 ID，不能拿输入框里下一条消息去匹配。
  async function send({ question, productId, label }: Turn, fromInput = false) {
    question = question.trim();
    if (!question || sending.current) return;
    if (!getToken()) {
      if (!draft) setDraft(question);
      setLogin(true);
      return;
    }
    sending.current = true;
    if (fromInput) setDraft("");
    const turn = { question, productId, label };
    setTurns((previous) => [...previous, turn]);
    try {
      const result = await askCustomerAgent(question, productId);
      setTurns((previous) => [...previous.slice(0, -1), { ...turn, result }]);
    } catch {
      setTurns((previous) => [...previous.slice(0, -1), { ...turn, result: "failed" }]);
    } finally {
      sending.current = false;
    }
  }

  const submit = () => void send({ question: draft }, true);
  const anchor = "turn-" + turns.length + (pending ? "-loading" : "-done");
  return (
    <>
      <ScrollView className="lc-scroll" scrollY scrollIntoView={turns.length ? anchor : undefined}>
        {!turns.length ? (
          <View className="lc-intro">
            <View className="lc-hero" />
            <View className="lc-title">
              你好，我是<Text>小澜</Text>
            </View>
            <View className="lc-sub">澜动电竞 AI 助手 · 有什么可以帮你？</View>
            <View className="lc-topics">
              <View className="lc-row">
                大家都在问
                <Text className="lc-switch" onClick={() => setBatch(1 - batch)}>
                  ⟳ 换一批
                </Text>
              </View>
              {topics[batch].map((question, i) => (
                <View className="lc-topic" key={question} onClick={() => void send({ question })}>
                  <Text className="lc-num">0{i + 1}</Text>
                  {question}
                  <View className="lc-chevron" />
                </View>
              ))}
            </View>
          </View>
        ) : (
          turns.map((turn, index) => {
            const r = turn.result;
            return (
              <View className="lc-turn" key={index}>
                <View className="lc-mine">{turn.label || turn.question}</View>
                <View className="lc-reply">
                  <View className="lc-avatar" />
                  <View className="lc-bubble">
                    {!r ? (
                      "正在查找相关规则…"
                    ) : r === "failed" ? (
                      <>
                        暂时没能获取回答，请稍后再试。
                        <View className="lc-link" onClick={() => void send(turn)}>
                          重新发送
                        </View>
                      </>
                    ) : r.kind === "answer" ? (
                      <>
                        {r.product && (
                          <View className="lc-scope">
                            {r.product.mode} · {r.product.platform}
                          </View>
                        )}
                        {r.answer}
                        {r.evidence.length > 0 && <Sources items={r.evidence} />}
                      </>
                    ) : r.kind === "ambiguous" ? (
                      <>
                        {r.candidates.length ? "你想问的是哪一款？" : "请一次只问一种商品。"}
                        {r.candidates.map((p) => {
                          const label = p.mode + " · " + p.platform;
                          return (
                            <View
                              className="lc-link"
                              key={p.id}
                              onClick={() =>
                                void send({ question: turn.question, productId: p.id, label })
                              }
                            >
                              {label}
                            </View>
                          );
                        })}
                      </>
                    ) : r.kind === "handoff" ? (
                      r.answer
                    ) : r.kind === "conflict" ? (
                      "问题和所选商品不一致，请重新描述一下。"
                    ) : (
                      "请带上商品名和平台再问一次，比如「端游任务协作怎么收费？」"
                    )}
                    {(r === "failed" || r?.kind === "handoff") && (
                      <View className="lc-link" onClick={onHuman}>
                        联系人工客服
                      </View>
                    )}
                  </View>
                </View>
              </View>
            );
          })
        )}
        <View id={anchor} style={{ height: "1px" }} />
      </ScrollView>
      <View className="lc-footer">
        <View className="lc-input">
          <Input
            value={draft}
            maxlength={200}
            confirmType="send"
            placeholder="输入你想咨询的问题…"
            placeholderStyle="color:#9493a6"
            onInput={(e) => setDraft(e.detail.value)}
            onConfirm={submit}
          />
          <View
            aria-label="发送"
            className={"lc-send" + (draft.trim() && !pending ? " ready" : "")}
            onClick={submit}
          >
            <View />
          </View>
        </View>
        <View className="lc-note">回答由 AI 生成，具体以商品详情和店规为准</View>
      </View>
      {login && <LoginModal visible onClose={() => setLogin(false)} />}
    </>
  );
}

function Sources({ items }: { items: { title: string; text: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <View className="lc-link" onClick={() => setOpen(!open)}>
        {open ? "收起原文" : "查看规则原文"}
      </View>
      {open &&
        items.map((item, i) => (
          <View className="lc-source" key={i}>
            {item.title}
            {"\n"}
            {item.text}
          </View>
        ))}
    </>
  );
}
