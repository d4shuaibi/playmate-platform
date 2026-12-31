import { TextureButton } from "../TextureButton";
import { useEffect, useState, useRef, useCallback, useMemo, type ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  Drawer,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Tabs,
  Switch,
  message,
  Empty,
  Spin
} from "antd";
import { BellOutlined, SearchOutlined } from "@ant-design/icons";
import { Link, useNavigate } from "react-router-dom";
import { clubRequest, deskStream, type DispatchWorker } from "../services/order/api";
import type { Order } from "../services/order/types";
import { Context, useDesk, type Task, type Board, type Log, type Row } from "./desk-context";
const detail = (id: string) => "/order-management/detail/" + encodeURIComponent(id);
const time = (s?: string) => (s ? new Date(s).toLocaleString("zh-CN") : "");
const error = (e: unknown) => message.error(e instanceof Error ? e.message : "操作失败，请刷新");
const copy = (s: string) =>
  navigator.clipboard
    .writeText(s)
    .then(() => message.success("已复制"))
    .catch(() => message.error("请允许剪贴板权限"));
const templates =
  "您的订单 {订单号} 已收到，我们正在为您安排打手。\n{商品} 的服务进度正在核实，有结果会及时通知您。";
const guide =
  "派单前核对平台、区服与预约时间。\n争议处理示例 · 服务中途提出退款时，先记录诉求和双方凭证，再请主管核实。不要承诺退款结果。\n交班前写清已处理内容、未决事项与下次联系时间，接收后再离岗。";
export function DeskProvider({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const [board, set] = useState<Board>(),
    [offline, off] = useState(false);
  const seq = useRef(0);
  const refresh = useCallback(() => {
    if (!enabled) return;
    const n = ++seq.current;
    void clubRequest<Board>("desk")
      .then((b) => {
        if (n === seq.current) {
          set(b);
          off(false);
        }
      })
      .catch(() => {
        if (n === seq.current) off(true);
      });
  }, [enabled]);
  const send = async (body: object) => {
    try {
      await clubRequest("desk", body);
      message.success("操作成功");
      return true;
    } catch (e) {
      error(e);
      return false;
    } finally {
      refresh();
    }
  };
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    let last = "",
      retry: number | undefined;
    function connect() {
      void deskStream(abort.signal, (data) => {
        if (last !== data) {
          last = data;
          refresh();
        }
      })
        .catch(() => {})
        .finally(() => {
          if (!abort.signal.aborted) retry = window.setTimeout(connect, 5000);
        });
    }
    refresh();
    connect();
    const i = setInterval(refresh, 20000);
    return () => {
      abort.abort();
      clearTimeout(retry);
      clearInterval(i);
    };
  }, [enabled, refresh]);
  return <Context.Provider value={{ board, offline, refresh, send }}>{children}</Context.Provider>;
}
export function DeskBar() {
  const { board: b, send, offline } = useDesk(),
    [mode, open] = useState(""),
    [hits, set] = useState<
      {
        id: string;
        orderNo: string;
        serviceTitle: string;
        gameId: string;
        workerName: string;
        user?: { nickname: string };
      }[]
    >([]),
    [sound, mute] = useState(localStorage.deskSound === "yes"),
    [desktop, notify] = useState(localStorage.deskNotify === "yes");
  const seen = useRef<Set<string> | null>(null),
    audio = useRef<AudioContext | null>(null),
    nav = useNavigate();
  useEffect(() => {
    const wake = () => {
      if (localStorage.deskSound === "yes" && "AudioContext" in window) {
        audio.current ??= new AudioContext();
        void audio.current.resume();
      }
    };
    window.addEventListener("pointerdown", wake);
    return () => {
      window.removeEventListener("pointerdown", wake);
      void audio.current?.close();
      audio.current = null;
    };
  }, []);
  const unread = useMemo(
    () =>
      b?.rows.filter(
        (x) =>
          !x.read && (!x.task?.owner || x.task.owner === b.actor || x.task.recipient === b.actor)
      ) || [],
    [b]
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open("搜索");
      }
      if (e.altKey && e.code === "KeyD") {
        e.preventDefault();
        void nav("/desk");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [nav]);
  useEffect(() => {
    if (!b) return;
    const first = unread.find((x) => !seen.current?.has(x.event));
    if (first && seen.current) {
      if (sound && audio.current) {
        const a = audio.current,
          o = a.createOscillator(),
          g = a.createGain();
        g.gain.value = 0.07;
        o.connect(g).connect(a.destination);
        o.start();
        o.stop(a.currentTime + 0.16);
      }
      if (
        desktop &&
        "Notification" in window &&
        Notification.permission === "granted" &&
        document.hidden
      ) {
        const n = new Notification("客服待办有更新", {
          body: first.flags.join(" · "),
          tag: first.id
        });
        n.onclick = () => {
          window.focus();
          void nav(detail(first.id));
        };
      }
    }
    seen.current = new Set(b.rows.map((x) => x.event));
  }, [b, sound, desktop, nav, unread]);
  const query = async (q: string) => {
    if (!q.trim()) return;
    try {
      set(await clubRequest<typeof hits>("desk-search?q=" + encodeURIComponent(q.trim())));
    } catch (e) {
      error(e);
    }
  };
  return (
    <Space>
      <Button icon={<SearchOutlined />} onClick={() => open("搜索")}>
        全局搜索 <kbd>Ctrl K</kbd>
      </Button>
      <Badge count={unread.length}>
        <Button icon={<BellOutlined />} onClick={() => open("通知")} />
      </Badge>
      {offline && <Tag color="red">连接异常，重试中</Tag>}
      <Drawer title={mode} open={!!mode} onClose={() => open("")} width={500}>
        {mode === "搜索" ? (
          <>
            <Input.Search
              allowClear
              placeholder="订单、昵称、用户、打手编号、游戏 ID、工单、交易号"
              onSearch={(q) => void query(q)}
            />
            {hits.map((x) => (
              <p className="my-4" key={x.id}>
                <Link to={detail(x.id)} onClick={() => open("")}>
                  {x.orderNo} · {x.serviceTitle} · {x.user?.nickname} {x.gameId} {x.workerName}
                </Link>
              </p>
            ))}
          </>
        ) : (
          <>
            <Space>
              声音
              <Switch
                checked={sound}
                onChange={(v) => {
                  if (v && "AudioContext" in window) {
                    audio.current ??= new AudioContext();
                    void audio.current.resume();
                  }
                  localStorage.deskSound = v ? "yes" : "no";
                  mute(v);
                }}
              />
              桌面
              <Switch
                checked={desktop}
                onChange={(v) =>
                  void (async () => {
                    const on =
                      v &&
                      "Notification" in window &&
                      (await Notification.requestPermission()) === "granted";
                    localStorage.deskNotify = on ? "yes" : "no";
                    notify(on);
                  })()
                }
              />
            </Space>
            {!unread.length && <Empty description="已全部查看" />}
            {unread.map((x) => (
              <p className="my-4" key={x.id}>
                <Link
                  to={detail(x.id)}
                  onClick={() => {
                    open("");
                    void send({ kind: "已读", events: [x.event] });
                  }}
                >
                  {x.flags.join(" · ")} {x.no} {x.title}
                </Link>
              </p>
            ))}
          </>
        )}
      </Drawer>
    </Space>
  );
}
function Actions({
  items
}: {
  items: { id: string; revision: number; task?: Task; event?: string }[];
}) {
  const { board: b, send } = useDesk(),
    [kind, set] = useState(""),
    [text, edit] = useState(""),
    [target, to] = useState<string>(),
    [nextAt, date] = useState(""),
    [stage, status] = useState("等老板回复");
  if (!b || !items.length) return null;
  const t = items[0].task,
    batch = items.length > 1;
  const run = async (k: string) => {
    if (
      await send({
        kind: k,
        items: items.map(({ id, revision }) => ({ id, revision })),
        events: items.map((i) => i.event),
        text,
        target,
        nextAt: nextAt ? new Date(nextAt).toISOString() : undefined,
        stage
      })
    ) {
      set("");
      edit("");
      to(undefined);
      date("");
    }
  };
  return (
    <Space wrap>
      {!batch && (
        <Tag color="blue">
          {t?.owner || "未认领"} {t?.recipient && " → " + t.recipient} {t?.stage} {time(t?.nextAt)}
        </Tag>
      )}
      {items.every((i) => !i.task?.owner) && (
        <Button type="primary" onClick={() => void run("认领")}>
          认领
        </Button>
      )}
      {items.every((i) => i.task?.owner === b.actor) && (
        <>
          {(batch
            ? ["交接"]
            : ["备注", "跟进", t?.recipient ? "撤回交接" : "交接", "释放", "办结"]
          ).map((k) => (
            <Button key={k} onClick={() => set(k)}>
              {k}
            </Button>
          ))}
        </>
      )}
      {!batch && t?.recipient === b.actor && (
        <Button onClick={() => void run("接收")}>确认接收</Button>
      )}
      {!batch && b.manager && t?.owner && <Button onClick={() => set("回访评分")}>回访评分</Button>}
      {!batch && b.manager && t?.owner && t.owner !== b.actor && (
        <Button danger onClick={() => set("接管")}>
          强制接管
        </Button>
      )}
      {items.every((i) => i.event) && <Button onClick={() => void run("已读")}>标已读</Button>}
      <Modal
        title={kind + " · " + items.length + " 单"}
        open={!!kind}
        onCancel={() => set("")}
        onOk={() => void run(kind)}
      >
        {kind === "回访评分" && (
          <p>
            记录当前负责人的客户回访结果，填写 1 至 5 分及回访依据，例如「5 客户确认问题解决」。
          </p>
        )}
        {kind === "交接" && (
          <Select
            className="w-full"
            placeholder="选择交接对象"
            value={target}
            onChange={to}
            options={b.staff
              .filter((x) => x.username !== b.actor)
              .map((x) => ({
                value: x.username,
                label: x.displayName + " · " + x.username + (x.duty ? " 在线" : " 离线")
              }))}
          />
        )}
        {kind === "跟进" && (
          <Space>
            <Select
              value={stage}
              onChange={status}
              options={["等老板回复", "等打手回复", "等财务核实", "待回访"].map((value) => ({
                value
              }))}
            />
            <Input type="datetime-local" value={nextAt} onChange={(e) => date(e.target.value)} />
          </Space>
        )}
        <Input.TextArea
          rows={4}
          maxLength={500}
          value={text}
          onChange={(e) => edit(e.target.value)}
          placeholder="内部记录，仅后台可见。写明处理情况、待办及原因"
        />
        {kind === "办结" && "仅结束客服跟进，未解决的订单异常仍会显示。"}
      </Modal>
    </Space>
  );
}
function Library({ b }: { b: Board }) {
  const { send } = useDesk(),
    [text, set] = useState(b.library?.guide || guide),
    [words, edit] = useState(b.library?.templates || templates);
  return (
    <Card title="操作指引与培训案例">
      <Input.TextArea
        rows={9}
        value={text}
        readOnly={!b.manager}
        onChange={(e) => set(e.target.value)}
      />
      <h3 className="my-4">快捷回复 · 每行一句，支持 {"{订单号} {商品} {打手}"}</h3>
      <Input.TextArea
        rows={6}
        value={words}
        readOnly={!b.manager}
        onChange={(e) => edit(e.target.value)}
      />
      {b.manager && (
        <Button onClick={() => void send({ kind: "知识库", text, templates: words })}>
          保存指引与话术
        </Button>
      )}
    </Card>
  );
}
function Logs({ logs }: { logs: Log[] }) {
  return (
    <>
      {logs.map((l, i) => (
        <p className="my-2 break-all" key={i}>
          {time(l.createdAt)} <b>{l.actor}</b> <Tag>{l.kind}</Tag>
          {l.text} {l.orderId !== "@settings" && <Link to={detail(l.orderId)}>查看订单</Link>}
        </p>
      ))}
    </>
  );
}

import { Sales } from "./Sales";
export function DeskPage() {
  const { board: b, send, refresh, offline } = useDesk(),
    [filter, pick] = useState(sessionStorage.getItem("deskFilter") || "全部"),
    [keys, select] = useState<React.Key[]>([]),
    [q, search] = useState(sessionStorage.getItem("deskQuery") || ""),
    [page, turn] = useState(Number(sessionStorage.getItem("deskPage")) || 1),
    [size, resize] = useState(Number(sessionStorage.getItem("deskSize")) || 20);
  const restored = useRef(false);
  useEffect(() => {
    if (!b || restored.current) return;
    restored.current = true;
    const y = Number(sessionStorage.getItem("deskTop"));
    if (y) requestAnimationFrame(() => window.scrollTo(0, y));
  }, [b]);
  const remember = (x: Row, list: Row[]) => {
    sessionStorage.deskPage = String(page);
    sessionStorage.deskSize = String(size);
    sessionStorage.deskTop = String(scrollY);
    sessionStorage.deskLast = x.id;
    sessionStorage.deskQuery = q;
    sessionStorage.deskIds = JSON.stringify(list.map((v) => v.id));
    if (!x.read) void send({ kind: "已读", events: [x.event] });
  };
  if (!b) return offline ? <Button onClick={refresh}>重试加载</Button> : <Spin />;
  const me = b.staff.find((s) => s.username === b.actor);
  const match = (x: Row, k: string) =>
    k === "全部" ||
    (k === "我的"
      ? x.task?.owner === b.actor
      : k === "待我接收"
        ? x.task?.recipient === b.actor
        : k === "未读工单"
          ? !x.read && x.flags.includes("工单")
          : k === "超时"
            ? x.flags.some((f) => f.includes(k))
            : x.flags.includes(k));
  const rows = b.rows.filter(
    (x) => match(x, filter) && [x.no, x.title, x.task?.owner].join(" ").includes(q.trim())
  );
  const chosen = rows.filter((x) => keys.includes(x.id));
  function change(k: string) {
    turn(1);
    sessionStorage.deskFilter = k;
    pick(k);
    select([]);
  }
  const queue = (
    <Card>
      <div className="mb-4 flex flex-wrap justify-between gap-2">
        <Space wrap>
          <Select
            style={{ width: 155 }}
            value={filter}
            onChange={change}
            options={[
              "全部",
              "我的",
              "待我接收",
              "待派单",
              "待接单",
              "待重选",
              "时段冲突",
              "超时",
              "未开工",
              "多次改派",
              "待退款",
              "争议",
              "工单",
              "未读工单",
              "跟进到期"
            ].map((value) => ({
              value,
              label: value + " · " + b.rows.filter((x) => match(x, value)).length
            }))}
          />
          <Input
            allowClear
            value={q}
            placeholder="单号 / 商品 / 负责人"
            onChange={(e) => {
              turn(1);
              search(e.target.value);
            }}
          />
          <Button onClick={refresh}>刷新</Button>
        </Space>
        {chosen.length > 0 && (
          <Space>
            已选 {chosen.length}
            <Actions items={chosen} />
          </Space>
        )}
      </div>
      <Table
        rowKey="id"
        dataSource={rows}
        size="middle"
        rowClassName={(x) => (x.id === sessionStorage.getItem("deskLast") ? "bg-blue-50" : "")}
        pagination={{
          current: Math.min(page, Math.ceil(rows.length / size) || 1),
          pageSize: size,
          onChange: (n, z) => {
            turn(n);
            resize(z);
          },
          pageSizeOptions: [20, 50, 100],
          showSizeChanger: true
        }}
        rowSelection={{ selectedRowKeys: keys, onChange: select, preserveSelectedRowKeys: false }}
        columns={[
          {
            title: "当前任务",
            render: (_, x) => (
              <>
                {x.flags.map((f) => (
                  <Tag
                    key={f}
                    color={!x.priority ? "volcano" : x.priority === 1 ? "orange" : "blue"}
                  >
                    {f}
                  </Tag>
                ))}
                <div className="mt-1">
                  <Badge dot={!x.read}>
                    <Link
                      to={detail(x.id)}
                      state={{ desk: true }}
                      onClick={() => {
                        remember(x, rows);
                      }}
                    >
                      {x.title} · {x.no}
                    </Link>
                  </Badge>
                </div>
              </>
            )
          },
          { title: "等待", render: (_, x) => x.age + " 分钟", sorter: (a, c) => a.age - c.age },
          { title: "负责人及操作", render: (_, x) => <Actions items={[x]} /> },
          {
            title: "处理",
            render: (_, x) => (
              <Space>
                <Link to={detail(x.id)} state={{ desk: true }} onClick={() => remember(x, rows)}>
                  详情
                </Link>
                {x.flags.includes("待派单") && (!x.task?.owner || x.task.owner === b.actor) && (
                  <Link to={"/order-management?dispatch=" + encodeURIComponent(x.id)}>派单</Link>
                )}
              </Space>
            )
          }
        ]}
      />
    </Card>
  );
  const team = (
    <Card title="今日协作 · 按实际操作订单去重">
      <Table
        pagination={false}
        rowKey="username"
        dataSource={b.staff}
        columns={[
          { title: "成员", render: (_, s) => s.displayName + " · " + s.username },
          { title: "状态", render: (_, s) => (s.duty ? "在线" : "离线") },
          { title: "在手", dataIndex: "load" },
          { title: "已处理", dataIndex: "handled" },
          { title: "办结", dataIndex: "closed" },
          { title: "首响均时", render: (_, s) => (s.response == null ? "—" : s.response + " 秒") },
          {
            title: "主管回访均分",
            render: (_, s) => s.score || "—"
          },
          {
            title: "排班",
            render: (_, s) => (
              <Input.Search
                key={s.shift}
                enterButton="保存"
                defaultValue={s.shift}
                placeholder="日期 / 班次 / 交班人"
                onSearch={(text) => void send({ kind: "排班", target: s.username, text })}
              />
            )
          }
        ]}
      />
      <p className="mt-4">
        今日工单高峰（北京时间）{" "}
        {Object.entries(b.peak)
          .sort((a, c) => c[1] - a[1])
          .slice(0, 3)
          .map(([h, n]) => h + " 时 " + n + " 件")
          .join(" · ") || "暂无工单"}
      </p>
      <h3 className="mt-6">今日操作记录 · 最近 100 条</h3>
      <Logs logs={b.logs} />
    </Card>
  );
  return (
    <div className="ld-desk">
      <div className="rounded-2xl bg-slate-900 p-6 text-white">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="mb-2 text-2xl font-semibold text-white">
              {me?.displayName || b.actor}，欢迎值班
            </h1>
            <span className="text-slate-300">
              {me?.shift || "暂无排班"} 今日处理 {me?.handled || 0} 单 首响{" "}
              {me?.response == null ? "—" : me.response + " 秒"}
            </span>
          </div>
          <Space>
            <Switch
              checkedChildren="在线"
              unCheckedChildren="离线"
              checked={!!me?.duty}
              onChange={(duty) => void send({ kind: "值班", duty })}
            />
            <TextureButton onClick={() => change("我的")}>我的待办 · {me?.load || 0}</TextureButton>
          </Space>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {["待派单", "超时", "待退款", "未读工单", "待我接收"].map((k) => (
            <button
              key={k}
              onClick={() => change(k)}
              className={
                "ld-queue-tile rounded-xl p-4 text-left hover:bg-indigo-600 " +
                (filter === k ? "bg-indigo-600" : "bg-slate-800")
              }
            >
              <span className="text-slate-200">{k}</span>
              <strong className="mt-1 block text-3xl">
                {b.rows.filter((x) => match(x, k)).length}
              </strong>
            </button>
          ))}
        </div>
      </div>
      <Card size="small" className="ld-availability">
        <Space wrap size={[12, 10]}>
          打手在线 {(b.resources["空闲"] || 0) + (b.resources["服务中"] || 0)}
          {["空闲", "服务中", "暂离", "休息"].map((k) => (
            <Tag key={k}>
              {k} {b.resources[k] || 0}
            </Tag>
          ))}
          <Link to="/club?tab=desk">打手待审事项 {b.cases}</Link>
          <Link to="/worker-management">入驻审核</Link>
        </Space>
      </Card>
      <Tabs
        items={[
          { key: "queue", label: "优先处理", children: queue },
          { key: "sales", label: "客服开单与收款", children: <Sales /> },
          { key: "kb", label: "知识库与话术", children: <Library b={b} /> },
          ...(b.manager ? [{ key: "team", label: "排班与质检", children: team }] : [])
        ]}
      />
    </div>
  );
}
type Info = {
  task?: Task;
  logs: Log[];
  tickets: {
    id: string;
    subject: string;
    state: string;
    updatedAt: string;
    messages: { staff: boolean; text: string; createdAt: string }[];
  }[];
  orders: { _count: number; _sum: { paidAmount?: string } };
  refunds: number;
  complaints: number;
  repeat: number;
  rating?: number;
  profile?: { acceptedJobs: number; declinedJobs: number };
  history: { id: string; orderNo: string; serviceTitle: string; workerName: string }[];
  buyer: string;
  dispatch: string;
  times: [string, string][];
};
function TicketReply({ t, o }: { t: Info["tickets"][number]; o: Order }) {
  const { board, refresh } = useDesk(),
    [text, set] = useState(""),
    [busy, wait] = useState(false);
  const submit = async (close = false) => {
    if (!text.trim() || busy) return;
    wait(true);
    try {
      await clubRequest("tickets", { id: t.id, text, close, version: t.updatedAt });
      set("");
      refresh();
      message.success("已发送");
    } catch (e) {
      error(e);
    } finally {
      wait(false);
    }
  };
  return (
    <Card size="small" title={t.subject + " · " + t.id}>
      {t.messages.map((m, i) => (
        <p key={i} className="my-2">
          {time(m.createdAt)} {m.staff ? "客服" : "老板"} {m.text}
        </p>
      ))}
      {t.state !== "closed" && (
        <>
          <Select
            value={null}
            placeholder="插入快捷回复"
            className="w-full"
            options={(board?.library?.templates || templates)
              .split("\n")
              .filter(Boolean)
              .map((value) => ({ value }))}
            onChange={(v: string) =>
              set(
                text +
                  v
                    .split("{商品}")
                    .join(o.serviceTitle)
                    .split("{订单号}")
                    .join(o.orderNo)
                    .split("{打手}")
                    .join(o.workerName || "待分配")
              )
            }
          />
          <Input.TextArea
            rows={3}
            placeholder="对老板公开 · Ctrl + Enter 发送"
            value={text}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key === "Enter") void submit();
            }}
          />
          <Space>
            <Button type="primary" loading={busy} onClick={() => void submit()}>
              回复老板
            </Button>
            <Popconfirm title="回复后关闭工单？" onConfirm={() => void submit(true)}>
              <Button disabled={busy}>回复并关闭</Button>
            </Popconfirm>
          </Space>
        </>
      )}
    </Card>
  );
}
export function DeskDetail({ o }: { o: Order }) {
  const [data, set] = useState<Info>(),
    { board: b } = useDesk(),
    nav = useNavigate();
  useEffect(() => {
    let live = true;
    void clubRequest<Info>("desk-detail?id=" + encodeURIComponent(o.id))
      .then((v) => {
        if (live) set(v);
      })
      .catch(error);
    return () => {
      live = false;
    };
  }, [o.id, b]);
  const ids: string[] = JSON.parse(sessionStorage.getItem("deskIds") || "[]") as string[],
    i = ids.indexOf(o.id);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.altKey || i < 0) return;
      const id = ids[i + (e.code === "KeyN" ? 1 : e.code === "KeyP" ? -1 : 0)];
      if (id && id !== o.id) {
        e.preventDefault();
        void nav(detail(id), { replace: true, state: (history.state as { usr?: unknown })?.usr });
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [ids, i, nav, o.id]);
  if (!data) return <Spin />;
  const d = data;
  return (
    <Card
      size="small"
      title="客服处理"
      extra={
        <Space>
          {i >= 0 &&
            [
              [-1, "上一单 Alt P"],
              [1, "下一单 Alt N"]
            ].map(([n, label]) => (
              <Button
                key={label}
                disabled={!ids[i + Number(n)]}
                onClick={() =>
                  void nav(detail(ids[i + Number(n)]), {
                    replace: true,
                    state: (history.state as { usr?: unknown })?.usr
                  })
                }
              >
                {label}
              </Button>
            ))}
          <Link to="/desk">客服台</Link>
        </Space>
      }
    >
      <Actions items={[{ id: o.id, task: d.task, revision: d.task?.revision || 0 }]} />
      <div className="mt-3">
        <Space wrap>
          复制
          {[
            ["订单号", o.orderNo],
            ["游戏 ID", o.gameId],
            ["区服", o.region],
            ["打手", o.workerName],
            ["服务说明", o.serviceTitle + " · 请在订单内确认服务进度，勿提供密码或验证码。"]
          ].map(
            ([k, v]) =>
              v && (
                <Button size="small" key={k} onClick={() => void copy(v)}>
                  {k}
                </Button>
              )
          )}
          {o.status === "pendingTake" && o.refundStatus !== "pending" && (
            <Link to={"/order-management?dispatch=" + encodeURIComponent(o.id)}>打开派单</Link>
          )}
        </Space>
      </div>
      <Tabs
        items={[
          { key: "notes", label: "内部记录", children: <Logs logs={d.logs} /> },
          {
            key: "ticket",
            label: "关联工单 " + d.tickets.length,
            children: d.tickets.map((t) => <TicketReply key={t.id} t={t} o={o} />)
          },
          {
            key: "history",
            label: "双方档案",
            children: (
              <>
                <p>
                  老板 {d.buyer} · 完成 {d.orders._count} 单 · 实付合计 ¥
                  {d.orders._sum.paidAmount || 0} · 退款 {d.refunds} · 投诉 {d.complaints}
                </p>
                <p>
                  打手 {o.workerName} · 均分 {d.rating?.toFixed(2) || "—"} · 接单{" "}
                  {d.profile?.acceptedJobs || 0} · 拒单 {d.profile?.declinedJobs || 0} · 合作完成{" "}
                  {d.repeat} 单
                </p>
                {d.history.map((h) => (
                  <p key={h.id}>
                    <Link to={detail(h.id)}>
                      {h.orderNo} {h.serviceTitle} {h.workerName}
                    </Link>
                  </p>
                ))}
              </>
            )
          },
          {
            key: "timeline",
            label: "履约时间线",
            children: (
              <>
                {d.times
                  .sort((a, c) => Date.parse(a[1]) - Date.parse(c[1]))
                  .map(([k, v]) => (
                    <p key={k}>
                      {time(v)} {k}
                    </p>
                  ))}
                <div className="whitespace-pre-wrap">{d.dispatch}</div>
              </>
            )
          }
        ]}
      />
    </Card>
  );
}

type Stats = {
  jobs: number;
  previous: number;
  stars: number;
  reviews: number;
  seconds: number;
  accepted: number;
  conflict: boolean;
};
export function Candidates({
  o,
  workers,
  selected,
  select
}: {
  o: Order;
  workers: DispatchWorker[];
  selected: string;
  select: (s: string) => void;
}) {
  const [stats, set] = useState<Record<string, Stats>>({}),
    [q, search] = useState(""),
    [filter, pick] = useState("全部");
  useEffect(() => {
    let live = true;
    void clubRequest<Record<string, Stats>>("desk-rank?id=" + encodeURIComponent(o.id))
      .then((v) => {
        if (live) set(v);
      })
      .catch(error);
    return () => {
      live = false;
    };
  }, [o.id]);
  const date = new Date((o.appointment ? Date.parse(o.appointment) : Date.now()) + 28800000);
  const rows = workers
    .filter(
      (w) =>
        w.userId !== o.userId &&
        w.userId !== o.assignedWorkerId &&
        w.services?.some(
          (c) =>
            c.productId === o.productId &&
            c.gamePlatform === o.gamePlatform &&
            c.gameName === o.gameName
        )
    )
    .map((w) => {
      const t = stats[w.userId],
        s = w.shift,
        online = w.presenceMode === "online",
        rating = t?.reviews ? t.stars / t.reviews : 0,
        seconds = t?.accepted ? Math.round(t.seconds / t.accepted) : null;
      const unavailable = !!(
        s?.leave ||
        s?.finish ||
        (s?.noBooking && o.appointment) ||
        (s?.days?.length && !s.days.includes(date.getUTCDay())) ||
        date.getUTCHours() < (s?.start ?? 0) ||
        date.getUTCHours() >= (s?.end ?? 24) ||
        (s?.products?.length && !s.products.includes(o.productId || ""))
      );
      const name = [w.workerNickname, w.workerCode, w.realName].filter(Boolean).join(" · ");
      return {
        w,
        t,
        s,
        online,
        rating,
        seconds,
        unavailable,
        name,
        score:
          (unavailable ? -1000 : 0) +
          (online ? 200 : 0) +
          (t?.previous ? 40 : 0) -
          (t?.conflict ? 80 : 0) +
          rating * 2 -
          Math.min(w.active, 10) * 3 -
          Math.min(seconds ?? 120, 600) / 60 -
          Math.min(t?.accepted || 0, 100) / 100
      };
    })
    .filter(
      (a) =>
        a.name.toLowerCase().includes(q.toLowerCase()) &&
        (filter === "全部" ||
          (filter === "在线" && a.online) ||
          (filter === "空闲" && a.online && !a.w.active && !a.unavailable) ||
          (filter === "合作过" && a.t?.previous) ||
          (filter === "顶级" && a.w.grade === "top"))
    )
    .sort((a, c) => c.score - a.score);
  return (
    <div className="space-y-3">
      <Space>
        <Input
          allowClear
          placeholder="昵称、编号、姓名"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <Select
          value={filter}
          onChange={pick}
          options={["全部", "在线", "空闲", "合作过", "顶级"].map((value) => ({ value }))}
        />
        <Button onClick={() => void copy([o.gameId, o.region].join(" · "))}>复制游戏资料</Button>
      </Space>
      <p>近 30 天合作、评分与接单速度，结合在线状态、时段冲突及负载排序。由客服确认派单。</p>
      {!rows.length && <Empty description="暂无匹配打手，请检查商品授权和筛选条件" />}
      {rows.map(({ w, t, s, online, rating, seconds, unavailable, name }) => (
        <Card
          key={w.userId}
          size="small"
          style={{ borderColor: selected === w.userId ? "#1677ff" : undefined }}
          title={name}
          extra={
            <Button
              disabled={unavailable}
              type={selected === w.userId ? "primary" : "default"}
              onClick={() => select(w.userId)}
            >
              {selected === w.userId ? "已选" : "选择"}
            </Button>
          }
        >
          <Space wrap>
            <Tag color={online ? "green" : "default"}>
              {online ? "在线" : w.presenceMode === "away" ? "暂离" : "休息"}
            </Tag>
            {w.grade === "top" ? "顶级" : "普通"} · 在手 {w.active} 单 · 合作 {t?.previous || 0} 次
            · 评分 {rating ? rating.toFixed(1) : "—"} · 接单{" "}
            {seconds == null ? "—" : seconds + "秒"}
          </Space>
          <p>
            排班 {s?.start ?? 0} 至 {s?.end ?? 24} 时 {s?.free}{" "}
            {unavailable && <Tag>当前不可排</Tag>}
            {t?.conflict && <Tag color="orange">时段可能冲突</Tag>}
            {w.slots
              ?.map((v) => (v.end ? time(new Date(v.end).toISOString()) + " 结束" : "结束待定"))
              .join(" · ")}
          </p>
        </Card>
      ))}
    </div>
  );
}
