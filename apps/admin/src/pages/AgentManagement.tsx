import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  Collapse,
  Input,
  Popconfirm,
  Row,
  Space,
  Tag,
  Typography,
  message
} from "antd";
import { agentRequest } from "../services/customer-service/api";

type Status = {
  database: boolean;
  vector: boolean;
  documents: number | null;
  chunks: number | null;
  bundled: number | null;
};
type Probe = { model: string; ms: number; dimensions?: number };
type Result = {
  kind: string;
  answer?: string;
  product?: { mode: string; platform: string };
  candidates?: { id: string; mode: string; platform: string }[];
  evidence?: { title: string; text: string; matchedBy: string }[];
};
type Model = "deepseek" | "embedding";
const failure = (err: unknown) => (err instanceof Error ? err.message : "请求失败，请稍后刷新");
const badge = (ok?: boolean) =>
  ok === undefined ? (
    <Tag>未检测</Tag>
  ) : ok ? (
    <Tag color="success">正常</Tag>
  ) : (
    <Tag color="error">异常</Tag>
  );
const samples = ["端游物资搜撤的目标物资归谁？", "手游航天探路有什么保障？", "退款需要哪些凭证？"];

export function AgentManagement() {
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [diagnostics, setDiagnostics] = useState<Partial<Record<Model, string>>>({});
  const [models, setModels] = useState<Partial<Record<Model, Probe | null>>>({});
  const [question, setQuestion] = useState(samples[0]);
  const [result, setResult] = useState<Result>();
  const refresh = useCallback(async () => {
    setBusy("status");
    setError("");
    try {
      setStatus(await agentRequest<Status>("status"));
    } catch (e) {
      setStatus(undefined);
      setError(failure(e));
    } finally {
      setBusy("");
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const probe = async (target: Model) => {
    setBusy(target);
    setDiagnostics((prev) => ({ ...prev, [target]: undefined }));
    setModels((prev) => ({ ...prev, [target]: undefined }));
    setError("");
    try {
      const data = await agentRequest<Probe>("probe", { target });
      setModels((prev) => ({ ...prev, [target]: data }));
    } catch (e) {
      setModels((prev) => ({ ...prev, [target]: null }));
      setDiagnostics((prev) => ({
        ...prev,
        [target]: e instanceof TypeError ? "浏览器无法访问后台，请检查网络后重试" : failure(e)
      }));
    } finally {
      setBusy("");
    }
  };
  const publish = async () => {
    setBusy("publish");
    setError("");
    try {
      const data = await agentRequest<{ documents: number; chunks: number }>("publish", {
        confirm: true
      });
      message.success("已导入 " + data.documents + " 条知识，共 " + data.chunks + " 个片段");
      setResult(undefined);
      await refresh();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy("");
    }
  };
  const ask = async (productId?: string) => {
    setBusy("ask");
    setResult(undefined);
    setError("");
    try {
      setResult(await agentRequest<Result>("preview", { question: question.trim(), productId }));
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy("");
    }
  };
  const change = (value: string) => {
    setQuestion(value);
    setResult(undefined);
  };
  const locked = Boolean(busy);
  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Row align="middle" justify="space-between">
        <Typography.Title level={3} style={{ margin: 0 }}>
          AI 客服管理
        </Typography.Title>
        <Button loading={busy === "status"} disabled={locked} onClick={() => void refresh()}>
          重新检测数据库
        </Button>
      </Row>
      <Typography.Text type="secondary">
        打开页面仅检测数据库。手动检测模型、导入知识和测试问答会使用模型额度。
      </Typography.Text>
      {error && <Alert showIcon type="error" message={error} />}
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={12}>
          <Card title="知识库" extra={<Tag>本版资料 {status?.bundled ?? "—"} 条</Tag>}>
            <Space direction="vertical" size={14}>
              <Space>
                PostgreSQL {badge(status?.database)} pgvector{" "}
                {badge(status?.database ? status.vector : undefined)}
              </Space>
              <Typography.Title level={4} style={{ margin: 0 }}>
                {status?.documents ?? "—"} 条知识 · {status?.chunks ?? "—"} 个片段
              </Typography.Title>
              {status && !status.database && (
                <Alert type="warning" message="检查数据库连接地址、VPC 和安全组。" />
              )}
              {status?.database && !status.vector && (
                <Alert type="warning" message="请在客服库启用 vector 扩展并检查权限。" />
              )}
              {status?.vector && status.documents === null && (
                <Alert type="info" message="知识表尚未建立或当前账号无读取权限。" />
              )}
              {status?.bundled === null && (
                <Alert type="error" message="无法读取当前版本的知识库文件" />
              )}
              <Typography.Text type="secondary">
                使用随版本发布的店规和商品资料，不会自动同步商品后台。
              </Typography.Text>
              <Popconfirm
                title="确认导入并更新知识库？"
                description="将重新生成全部向量，覆盖同编号资料，移除本入口上次导入但本版已取消的条目。"
                okText="确认导入"
                cancelText="取消"
                onConfirm={() => void publish()}
              >
                <Button
                  type="primary"
                  loading={busy === "publish"}
                  disabled={locked || !status?.vector || !status.bundled}
                >
                  导入 / 更新知识库
                </Button>
              </Popconfirm>
            </Space>
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card title="模型检测">
            <Space direction="vertical" size={24} style={{ width: "100%" }}>
              {(["deepseek", "embedding"] as const).map((key) => {
                const info = models[key];
                const title = key === "deepseek" ? "DeepSeek 对话" : "百炼向量";
                return (
                  <div key={key}>
                    <Row justify="space-between" align="middle">
                      <Space>
                        <b>{title}</b>
                        {badge(info === undefined ? undefined : !!info)}
                      </Space>
                      <Button
                        disabled={locked}
                        loading={busy === key}
                        onClick={() => void probe(key)}
                      >
                        检测{title}
                      </Button>
                    </Row>
                    {diagnostics[key] ? (
                      <Alert
                        style={{ marginTop: 10, overflowWrap: "anywhere" }}
                        showIcon
                        type="error"
                        message={title + "检测失败"}
                        description={diagnostics[key]}
                      />
                    ) : (
                      <Typography.Text type="secondary">
                        {info
                          ? [
                              info.model,
                              info.ms + " ms",
                              info.dimensions ? info.dimensions + " 维" : ""
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          : key === "deepseek"
                            ? "发送一条简短测试消息"
                            : "将一条测试文字转换为向量"}
                      </Typography.Text>
                    )}
                  </div>
                );
              })}
            </Space>
          </Card>
        </Col>
      </Row>
      <Card title="问答测试" extra="使用顾客端检索和回答流程">
        <Space direction="vertical" style={{ width: "100%" }} size={12}>
          <Space wrap>
            {samples.map((s) => (
              <Button size="small" disabled={locked} key={s} onClick={() => change(s)}>
                {s}
              </Button>
            ))}
          </Space>
          <Input.TextArea
            value={question}
            disabled={locked}
            onChange={(e) => change(e.target.value)}
            rows={3}
            maxLength={200}
            showCount
            placeholder="输入店规或商品问题，请勿填写客户隐私"
          />
          <Button
            type="primary"
            disabled={locked || !question.trim()}
            loading={busy === "ask"}
            onClick={() => void ask()}
          >
            发送测试
          </Button>
          {result?.answer && (
            <Alert
              type={result.kind === "answer" ? "success" : "warning"}
              message={
                result.product
                  ? result.product.platform + " · " + result.product.mode
                  : result.kind === "answer"
                    ? "通用店规"
                    : "建议联系人工客服"
              }
              description={result.answer}
            />
          )}
          {result && !result.answer && (
            <Space wrap>
              {result.candidates?.length
                ? "请选择商品"
                : "请明确一个商品和游戏平台，或询问通用店规。"}
              {result.candidates?.map((p) => (
                <Button key={p.id} disabled={locked} onClick={() => void ask(p.id)}>
                  {p.platform} · {p.mode}
                </Button>
              ))}
            </Space>
          )}
          {!!result?.evidence?.length && (
            <Collapse
              items={result.evidence.map((hit, i) => ({
                key: String(i),
                label: hit.title + (hit.matchedBy === "both" ? " · 关键词与向量" : " · 向量"),
                children: <div style={{ whiteSpace: "pre-wrap" }}>{hit.text}</div>
              }))}
            />
          )}
        </Space>
      </Card>
    </Space>
  );
}
