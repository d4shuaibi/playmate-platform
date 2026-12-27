const assert = require("node:assert/strict"),
  { test } = require("node:test"),
  { randomUUID } = require("node:crypto"),
  { PrismaClient } = require("@prisma/client");
const { DeskController, DeskGuard } = require("../dist/modules/order/desk");
const {
  ClubAdminController,
  ClubMiniController
} = require("../dist/modules/order/club.controller");
test("客服工作台多人协作、交接权限、私密记录和工单并发", async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/playmate_test");
  const db = new PrismaClient(),
    desk = new DeskController(db),
    club = new ClubAdminController(db);
  t.after(() => db.$disconnect());
  const id = randomUUID(),
    a = "a" + id.slice(0, 7),
    b = "b" + id.slice(0, 7);
  const staff = (sub, role = "customer_service") => ({ adminAuth: { sub, role } });
  await db.adminAccount.createMany({
    data: [a, b].map((username) => ({
      username,
      displayName: username,
      role: "customer_service",
      passwordHash: "!"
    }))
  });
  const data = {
    id,
    orderNo: id,
    gameId: id,
    status: "pendingTake",
    amount: 100,
    paidAmount: 100,
    payMethod: "wx",
    coverImage: "",
    quantityText: "1",
    serviceTitle: "QA",
    packageTag: "test",
    createdBy: a,
    waitSince: new Date(Date.now() - 360000)
  };
  await db.bizOrder.create({ data });
  const ticket = await db.serviceTicket.create({ data: { userId: a, orderId: id, subject: "qa" } });
  const change = (user, kind, revision, extra = {}) =>
    desk.change(staff(user), { kind, items: [{ id, revision }], ...extra });
  const results = await Promise.allSettled([change(a, "认领", 0), change(b, "认领", 0)]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(results.find((x) => x.status === "rejected").reason.status, 409);
  const owner = (await desk.detail(id)).data.task.owner,
    next = owner === a ? b : a;
  await assert.rejects(change(next, "接管", 1, { text: "test" }), { status: 403 });
  await assert.rejects(change(next, "排班", 1, { target: a }), { status: 403 });
  await change(owner, "备注", 1, { text: "仅内部" });
  await change(owner, "交接", 2, { target: next, text: "请核查" });
  await assert.rejects(club.answer(staff(next), { id: ticket.id, text: "wrong" }), { status: 409 });
  await change(next, "接收", 3);
  const guard = new DeskGuard(db);
  await assert.rejects(
    guard.canActivate({
      getHandler: () => function assign() {},
      switchToHttp: () => ({
        getRequest: () => ({ ...staff(owner), method: "POST", params: { id } })
      })
    }),
    { status: 409 }
  );
  const act = () =>
    club.answer(staff(next), {
      id: ticket.id,
      text: "已收到",
      version: ticket.updatedAt.toISOString()
    });
  const sent = await Promise.allSettled([act(), act()]);
  assert.equal(sent.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(await db.ticketMessage.count({ where: { ticketId: ticket.id } }), 1);
  assert.equal(
    await db.opsEvent.count({ where: { target: id, title: { contains: "仅内部" } } }),
    0
  );
  const mini = new ClubMiniController(db);
  assert(
    !JSON.stringify(await mini.list({ miniAuth: { sub: a } }, { orderId: id })).includes("仅内部")
  );
  const board = async () => (await desk.board(staff(next))).data.rows.find((x) => x.id === id);
  const x = await board();
  assert(x.flags.includes("超时"));
  assert.equal(x.task.owner, next);
  await desk.change(staff(next), { kind: "已读", events: [x.event] });
  assert.equal((await board()).read, true);
  assert.equal((await desk.search(id)).data[0].id, id);
  const second = randomUUID();
  await db.bizOrder.create({
    data: {
      ...data,
      id: second,
      orderNo: second,
      status: "done",
      assignedWorkerId: b,
      assignedAt: "2026.12.25 11:30",
      acceptedAt: new Date("2026-12-25T03:32:00Z"),
      rating: 5
    }
  });
  const rank = (await desk.rank(id)).data[b];
  assert.equal(rank.seconds, 120);
  assert.equal(rank.stars, 5);
  await assert.rejects(
    desk.change(staff(owner), {
      kind: "认领",
      items: [
        { id: second, revision: 0 },
        { id, revision: 4 }
      ]
    }),
    { status: 409 }
  );
  assert.equal(await db.deskTask.count({ where: { id: second } }), 0);
  assert.equal((await desk.board(staff(owner))).data.rows.find((x) => x.id === id).read, false);
  await assert.rejects(change(next, "回访评分", 4, { text: "5 test" }), { status: 403 });
  await desk.change(staff(a, "admin"), {
    kind: "回访评分",
    items: [{ id, revision: 4 }],
    text: "5 已回访"
  });
  assert.equal(
    (await desk.board(staff(a, "admin"))).data.staff.find((s) => s.username === next).score,
    "5.0"
  );

  await change(next, "跟进", 4, {
    nextAt: new Date(Date.now() + 60000).toISOString(),
    stage: "回访",
    text: "回访"
  });
  await desk.change(staff(a, "admin"), {
    kind: "接管",
    items: [{ id, revision: 5 }],
    text: "主管接管"
  });
  await change(a, "办结", 6);
  assert.equal((await board()).task.owner, null);
});
