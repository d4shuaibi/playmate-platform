import { Button, Text, Textarea, View } from "@tarojs/components";
import { useState } from "react";
import { askCustomerAgent, type AgentChatResult } from "../../services/customer-service";

export const AgentChat = () => {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AgentChatResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const submit = async (productId?: string) => {
    const value = question.trim();
    if (pending || !value) return;
    setPending(true);
    setError("");
    setResult(null);
    try {
      setResult(await askCustomerAgent(value, productId));
    } catch {
      setError("暂时无法回答，请联系人工客服");
    } finally {
      setPending(false);
    }
  };

  return (
    <View className="agentChat">
      <Text className="agentChat__title">智能客服</Text>
      <Text className="agentChat__tip">咨询商品规则，无法确认时请联系人工客服</Text>
      <Textarea
        className="agentChat__input"
        value={question}
        maxlength={200}
        disabled={pending}
        placeholder="请输入商品或玩法问题"
        onInput={(event) => {
          setQuestion(event.detail.value);
          setResult(null);
          setError("");
        }}
      />
      <Button
        className="agentChat__submit"
        disabled={pending || !question.trim()}
        onClick={() => void submit()}
      >
        {pending ? "查询中…" : "提问"}
      </Button>
      {error && <Text className="agentChat__message">{error}</Text>}
      {result?.kind === "ambiguous" && (
        <View className="agentChat__result">
          <Text>{result.candidates.length ? "请选择商品平台" : "请一次只询问一种商品"}</Text>
          {result.candidates.map((product) => (
            <Button key={product.id} disabled={pending} onClick={() => void submit(product.id)}>
              {product.mode} · {product.platform}
            </Button>
          ))}
        </View>
      )}
      {result?.kind === "answer" && (
        <View className="agentChat__result">
          {result.product ? (
            <Text>
              匹配商品：{result.product.mode} · {result.product.platform}
            </Text>
          ) : (
            <Text>通用店规</Text>
          )}
          <Text className="agentChat__answer">{result.answer}</Text>
          <Text>参考原文（向量检索）</Text>
          {result.evidence.map((hit, index) => (
            <View className="agentChat__evidence" key={index}>
              <Text>{hit.title}</Text>
              <Text>{hit.text}</Text>
            </View>
          ))}
        </View>
      )}
      {result?.kind === "handoff" && <Text className="agentChat__message">{result.answer}</Text>}
      {result?.kind === "conflict" && (
        <Text className="agentChat__message">问题与所选商品不一致，请重新提问</Text>
      )}
      {(result?.kind === "invalid" || result?.kind === "unresolved") && (
        <Text className="agentChat__message">请说明要咨询的商品或玩法</Text>
      )}
    </View>
  );
};
