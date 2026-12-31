import { ReadOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import { useState, useEffect, useCallback, useRef } from "react";
import {
  Alert,
  Button,
  Card,
  Input,
  Modal,
  Popconfirm,
  Space,
  Switch,
  Table,
  Tag,
  Tabs,
  Typography,
  message
} from "antd";
import { agentRequest } from "../services/customer-service/api";

type Rule = {
  id?: string;
  title: string;
  content: string;
  enabled?: boolean;
  revision?: number;
  source?: string;
  updatedAt?: string;
};
type Catalog = {
  enabled: boolean;
  pending: boolean;
  publishedAt?: string;
  error?: string;
  rules: Rule[];
  products: Rule[];
};
export function KnowledgePanel({ version }: { version: number }) {
  const [data, setData] = useState<Catalog>();
  const [draft, setDraft] = useState<Rule>();
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("rules");
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++seq.current;
    try {
      const result = await agentRequest<Catalog>("knowledge");
      if (request === seq.current) {
        setData(result);
        setError("");
      }
    } catch {
      if (request === seq.current) setError("无法读取知识库，请检查登录状态和接口版本");
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 30000);
    return () => clearInterval(timer);
  }, [refresh, version]);

  async function change(action: string, row?: Rule) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await agentRequest<{ count: number }>("knowledge", { action, ...row });
      setDraft(undefined);
      message.success(
        action === "seed"
          ? "新增 " + result.count + " 条草稿"
          : action === "delete"
            ? "已删除"
            : "已保存"
      );
      await refresh();
    } catch (e) {
      message.error(e instanceof Error ? e.message : "操作失败，请刷新重试");
    } finally {
      setBusy(false);
    }
  }
  const products = tab === "products";
  const rows = (products ? data?.products : data?.rules) ?? [];
  const filtered = rows.filter((r) =>
    [r.title, r.content, r.source, r.id].join(" ").includes(search.trim())
  );
  return (
    <Card
      title={
        <>
          <ReadOutlined />
          知识库管理
        </>
      }
    >
      <Space direction="vertical" style={{ width: "100%" }} size={14}>
        {error && <Alert type="error" message={error} />}
        {data && (
          <Alert
            showIcon
            type={data.error ? "error" : !data.enabled || data.pending ? "warning" : "success"}
            message={
              data.error ||
              (!data.enabled
                ? "尚未启用自动同步。核对资料后，在上方点击「启用自动同步」。"
                : data.pending
                  ? "有变更待同步，期间客服会提示联系人工。"
                  : "当前店规和商品资料已同步")
            }
            description={
              data.publishedAt
                ? "最近成功同步于 " + new Date(data.publishedAt).toLocaleString()
                : "首次同步会替换原来由后台导入的知识。只有已启用的店规和在售商品会发布。"
            }
          />
        )}
        <Tabs
          activeKey={tab}
          onChange={(key) => {
            setTab(key);
            setSearch("");
          }}
          items={[
            { key: "rules", label: "通用店规 (" + (data?.rules.length ?? 0) + ")" },
            { key: "products", label: "商品知识 (" + (data?.products.length ?? 0) + ")" }
          ]}
        />
        <Space wrap>
          <Input.Search
            allowClear
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索标题、正文或编号"
          />
          <Button icon={<ReloadOutlined />} onClick={() => void refresh()}>
            刷新
          </Button>
          {!products && (
            <>
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => setDraft({ title: "", content: "", enabled: false })}
              >
                新增店规
              </Button>
              <Popconfirm
                title="加载内置通用店规为草稿？"
                description="不会覆盖已有同编号店规，请逐条审核后启用。"
                onConfirm={() => void change("seed")}
              >
                <Button disabled={busy}>加载示例草稿</Button>
              </Popconfirm>
            </>
          )}
        </Space>
        <Typography.Text type="secondary">
          {products
            ? "从商品管理读取公开详情、服务规格、注意事项和售后保障。请在商品管理修改；售罄、下架、删除或分类停用后自动移除。"
            : "启用的规则对顾客公开。请勿填写密码、私人联系方式和内部资料。"}
        </Typography.Text>
        <Table<Rule>
          size="small"
          rowKey="id"
          dataSource={filtered}
          pagination={{ pageSize: 8, showSizeChanger: false }}
          scroll={{ x: 690 }}
          expandable={{
            expandedRowRender: (r) => (
              <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.content}</div>
            )
          }}
          columns={[
            { title: "标题", dataIndex: "title", width: "40%" },
            { title: "正文预览", dataIndex: "content", ellipsis: true },
            {
              title: products ? "来源" : "状态",
              width: 155,
              render: (_, r) =>
                products ? (
                  <Tag>{r.source}</Tag>
                ) : (
                  <Tag color={r.enabled ? "green" : "default"}>{r.enabled ? "启用" : "未启用"}</Tag>
                )
            },
            ...(products
              ? []
              : [
                  {
                    title: "操作",
                    width: 190,
                    render: (_: unknown, r: Rule) => (
                      <Space>
                        <Button size="small" type="link" onClick={() => setDraft(r)}>
                          编辑
                        </Button>
                        <Popconfirm
                          title={
                            r.enabled ? "停用后客服将不再引用，确认？" : "确认向顾客公开这条店规？"
                          }
                          onConfirm={() => void change("save", { ...r, enabled: !r.enabled })}
                        >
                          <Button size="small" disabled={busy}>
                            {r.enabled ? "停用" : "启用"}
                          </Button>
                        </Popconfirm>
                        <Popconfirm
                          title="永久删除此条店规？"
                          onConfirm={() => void change("delete", r)}
                        >
                          <Button size="small" danger disabled={busy}>
                            删除
                          </Button>
                        </Popconfirm>
                      </Space>
                    )
                  }
                ])
          ]}
        />
      </Space>
      <Modal
        open={!!draft}
        title={draft?.id ? "编辑店规" : "新增店规"}
        onCancel={() => setDraft(undefined)}
        onOk={() => void change("save", draft)}
        confirmLoading={busy}
        okText={draft?.enabled ? "保存并启用" : "保存草稿"}
        okButtonProps={{ disabled: !draft?.title.trim() || !draft?.content.trim() }}
      >
        {draft && (
          <Space direction="vertical" style={{ width: "100%" }}>
            标题
            <Input
              maxLength={120}
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
            正文
            <Input.TextArea
              showCount
              maxLength={8000}
              rows={9}
              value={draft.content}
              onChange={(e) => setDraft({ ...draft, content: e.target.value })}
            />
            <Space style={{ marginTop: 20 }}>
              <Switch
                checked={draft.enabled}
                onChange={(enabled) => setDraft({ ...draft, enabled })}
              />
              启用并允许客服引用
            </Space>
          </Space>
        )}
      </Modal>
    </Card>
  );
}
