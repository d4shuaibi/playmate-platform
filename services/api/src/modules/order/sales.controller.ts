import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Post,
  Query,
  Req,
  UseGuards
} from "@nestjs/common";
import { randomBytes, createHash } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import type { AdminAccessPayload } from "../auth/admin-auth.types";
import { RequireAdminPermissions as permit } from "../auth/admin-permission.decorator";
import { MiniAuthGuard } from "../auth/mini-auth.guard";
import { officialOrigin } from "../auth/official-config";
import { OrderService } from "./order.service";
import { ProductService } from "../product/product.service";
import { ok } from "./ops";
import { workerPolicy } from "./worker-policy";
import { chinaDay } from "../worker/worker-ledger";
import { salesReport } from "./sales-report";
import { check, dayOf, field, fen } from "./sales.logic";
type Input = Record<string, unknown>;
type Staff = { adminAuth: AdminAccessPayload };
type Customer = { miniAuth: { sub: string; channel?: string } };
function finance(r: Staff) {
  if (!["owner", "admin"].includes(r.adminAuth.role))
    throw new ForbiddenException("仅老板和管理员可操作");
}
function customer(r: Customer) {
  if (r.miniAuth.channel !== "official") throw new ForbiddenException("请在服务号内登录");
  return r.miniAuth.sub;
}
function key(r: Staff, v: unknown) {
  const id = field(v, 80);
  check(/^[a-zA-Z0-9_-]{12,80}$/.test(id), "请求编号无效");
  return createHash("sha256")
    .update(JSON.stringify([r.adminAuth.accountId, id]))
    .digest("hex");
}
const codeOn = () => process.env.WECHAT_COMPANY_QR_ENABLED === "true";
const reject = () => {
  throw new ConflictException("链接已失效或已被使用，请联系接待客服");
};
@Controller("club/sales")
@UseGuards(AdminAuthGuard, AdminPermissionGuard)
@permit("order.dispatch")
export class SalesController {
  constructor(
    private db: PrismaService,
    private orders: OrderService,
    private products: ProductService
  ) {}
  @Get("catalog") async catalog() {
    const list = await this.db.product.findMany({
      where: { status: "enabled", soldOut: false, category: { disabled: false } },
      select: {
        id: true,
        name: true,
        titleAccent: true,
        category: { select: { name: true, gamePlatform: true, gameName: true } },
        price: true,
        serviceSpecs: true
      },
      orderBy: { name: "asc" }
    });
    return ok(list.map((x) => ({ ...x, priceFen: x.price.times(100).toNumber() })));
  }
  @Get("workers") workers(@Query("id") id: string, @Query("after") after = "") {
    return this.orders.listAvailableWorkers("", field(id, 191), after);
  }
  @Get("list") @Header("Cache-Control", "private, no-store") async list(
    @Req() r: Staff,
    @Query("page") page = "1",
    @Query("state") state = "",
    @Query("q") q = ""
  ) {
    const manager = r.adminAuth.role !== "customer_service";
    const where = {
      ...(!manager ? { actor: r.adminAuth.sub } : {}),
      ...(state === "verify"
        ? { channel: "code", order: { status: "pendingPay" as const } }
        : state
          ? { state, ...(state === "review" ? { expiresAt: { gt: new Date() } } : {}) }
          : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q } },
              { actor: q },
              { source: { contains: q } },
              { order: { orderNo: q } }
            ]
          }
        : {})
    };
    const [rows, count, qr] = await Promise.all([
      this.db.deskQuote.findMany({
        where,
        include: {
          order: { select: { orderNo: true, status: true, refundStatus: true, reportedTx: true } }
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 20,
        skip: Math.max(0, (Number(page) || 1) - 1) * 20
      }),
      this.db.deskQuote.count({ where }),
      this.db.companyCode.findUnique({ where: { id: "main" }, select: { updatedAt: true } })
    ]);
    return ok({
      manager,
      count,
      origin: officialOrigin(),
      jsapi: this.orders.officialSalesEnabled(),
      qr: !!qr && codeOn(),
      rows: rows.map(({ token, order, ...x }) => ({
        ...x,
        order: order && {
          orderNo: order.orderNo,
          status: order.status,
          refundStatus: order.refundStatus,
          reported: !!order.reportedTx
        },
        state:
          ["ready", "review"].includes(x.state) && x.expiresAt <= new Date() ? "expired" : x.state,
        url:
          officialOrigin() && x.state === "ready" && x.expiresAt > new Date()
            ? officialOrigin() + "/#/pages/offer/index?token=" + token
            : ""
      }))
    });
  }
  @Post("open") async open(@Req() r: Staff, @Body() b: Input) {
    const productId = field(b.productId, 191),
      actor = r.adminAuth.sub,
      requestKey = key(r, b.requestKey),
      channel = field(b.channel);
    check(officialOrigin(), "请先配置服务号 H5 域名");
    if (channel === "jsapi")
      check(this.orders.officialSalesEnabled(), "服务号支付尚未开放，不能生成付款链接");
    const p = (await this.products.getProduct(productId)).data;
    if (!p || p.status !== "enabled" || p.categoryDisabled || p.soldOut)
      throw new BadRequestException("商品不可售");
    const priceFen = fen(Math.round(p.price * 100)),
      discountFen = fen(b.discountFen, true);
    check(b.priceFen === priceFen && discountFen < priceFen, "商品价格已变动或优惠金额无效");
    check(
      channel === "jsapi" ||
        (channel === "code" && codeOn() && (await this.db.companyCode.count())),
      "备用收款码未启用或未配置"
    );
    const worker = field(b.worker, 191, true) || null,
      workerName = worker ? await this.orders.quoteWorker(productId, worker) : null;
    const data = {
      requestKey,
      actor,
      source: field(b.source, 80),
      productId,
      title: [p.name, p.titleAccent].filter(Boolean).join(" "),
      rules: p.rules,
      priceFen,
      discountFen,
      channel,
      note: field(b.note, 180, true),
      worker,
      workerName
    };
    const row = await this.db.deskQuote.upsert({
      where: { requestKey },
      update: {},
      create: {
        ...data,
        state: discountFen ? "review" : "ready",
        expiresAt: new Date(Date.now() + 86400000),
        token: randomBytes(32).toString("hex")
      }
    });
    if (Object.entries(data).some(([k, v]) => row[k as keyof typeof data] !== v))
      throw new ConflictException("请勿修改已提交的开单请求");
    return ok({ id: row.id, state: row.state });
  }
  @Post("review") async review(@Req() r: Staff, @Body() b: Input) {
    const action = field(b.action);
    if (action !== "cancel") finance(r);
    check(["approve", "reject", "cancel"].includes(action), "操作无效");
    const now = new Date();
    const result = await this.db.deskQuote.updateMany({
      where: {
        id: field(b.id),
        state: action === "cancel" ? { in: ["ready", "review"] } : "review",
        orderId: null,
        expiresAt: { gt: now },
        ...(r.adminAuth.role === "customer_service" ? { actor: r.adminAuth.sub } : {})
      },
      data: {
        state: action === "approve" ? "ready" : action === "reject" ? "rejected" : "void",
        ...(action !== "cancel" ? { reviewer: r.adminAuth.sub, reviewedAt: now } : {})
      }
    });
    if (!result.count) reject();
    return ok(true);
  }
  @Get("report") @Header("Cache-Control", "private, no-store") report(
    @Req() r: Staff,
    @Query("from") from: string,
    @Query("to") to: string
  ) {
    finance(r);
    return salesReport(this.db, from, to).then(ok);
  }
  @Get("qr") @Header("Cache-Control", "private, no-store") async qr(@Req() r: Staff) {
    finance(r);
    return ok(await this.db.companyCode.findUnique({ where: { id: "main" } }));
  }
  @Post("qr") async setCode(@Req() r: Staff, @Body() b: Input) {
    finance(r);
    const actor = r.adminAuth.sub,
      image = field(b.image, 350000, true);
    check(
      !image || /^data:image\/(png|jpeg);base64,(iVBORw0KGgo|\/9j\/)[A-Za-z0-9+/=]+$/.test(image),
      "请使用小于 250KB 的 PNG 或 JPG 收款码"
    );
    await this.db.$transaction(async (t) => {
      if (image)
        await t.companyCode.upsert({
          where: { id: "main" },
          create: { id: "main", actor, image },
          update: { actor, image }
        });
      else await t.companyCode.deleteMany({ where: { id: "main" } });
      await t.operationsAudit.create({
        data: {
          actor,
          kind: "company-code",
          target: "main",
          detail: { enabled: !!image, digest: createHash("sha256").update(image).digest("hex") }
        }
      });
    });
    return ok(true);
  }
  @Post("verify") verify(@Req() r: Staff, @Body() b: Input) {
    finance(r);
    return this.orders.verifyCompanyPayment(
      field(b.id),
      field(b.trade, 32),
      field(b.tx, 64),
      r.adminAuth.sub
    );
  }
  @Post("cost") async cost(@Req() r: Staff, @Body() b: Input) {
    finance(r);
    const actor = r.adminAuth.sub,
      id = key(r, b.requestKey),
      memo = field(b.memo, 300),
      day = field(b.day, 10);
    dayOf(day);
    check(day <= chinaDay(Date.now()), "不能登记未来支出");
    const original = b.reverse
      ? await this.db.saleCost.findUnique({ where: { id: field(b.reverse) } })
      : null;
    if (b.reverse && (!original || original.reversalOf || original.day > day))
      throw new BadRequestException("原费用或冲销日期无效");
    const order = b.orderNo
      ? await this.db.bizOrder.findUnique({ where: { orderNo: field(b.orderNo) } })
      : null;
    check(!b.orderNo || order, "订单号不存在");
    const kind = original?.kind || field(b.kind, 20);
    check(["客服成本", "支付手续费", "运营支出"].includes(kind), "费用类型无效");
    const data = {
      id,
      actor,
      kind,
      day,
      memo,
      orderId: original ? original.orderId : order?.id || null,
      fen: original ? -original.fen : fen(b.fen),
      reversalOf: original?.id || null
    };
    try {
      const saved = await this.db.saleCost.upsert({ where: { id }, create: data, update: {} });
      if (Object.entries(data).some(([k, v]) => saved[k as keyof typeof data] !== v))
        throw new ConflictException();
    } catch {
      throw new ConflictException("该费用已冲销或提交冲突，请刷新核对");
    }
    return ok(true);
  }
}

@Controller("mini/club/offer")
@UseGuards(MiniAuthGuard)
export class OfferController {
  constructor(
    private db: PrismaService,
    private orders: OrderService
  ) {}
  @Post("read") @Header("Cache-Control", "no-store") async read(
    @Req() r: Customer,
    @Body() b: Input
  ) {
    const user = customer(r);
    const item = await this.db.deskQuote.findUnique({
      where: b.orderId ? { orderId: field(b.orderId) } : { token: field(b.token, 64) },
      include: { order: { select: { status: true, orderNo: true, reportedTx: true } } }
    });
    if (
      !item ||
      (item.buyer && item.buyer !== user) ||
      (!item.orderId && (item.state !== "ready" || item.expiresAt <= new Date()))
    )
      return reject();
    const {
      title,
      rules,
      priceFen,
      discountFen,
      workerName,
      note,
      channel,
      expiresAt,
      orderId,
      order
    } = item;
    const code =
      channel === "code" && codeOn() && order?.status === "pendingPay"
        ? (await this.db.companyCode.findUnique({ where: { id: "main" } }))?.image
        : null;
    return ok({
      title,
      rules,
      priceFen,
      discountFen,
      workerName,
      note,
      channel,
      expiresAt,
      orderId,
      orderNo: order?.orderNo,
      status: order?.status,
      reported: !!order?.reportedTx,
      code,
      hours: (await workerPolicy(this.db)).hours
    });
  }
  @Post("claim") async claim(@Req() r: Customer, @Body() b: Input) {
    const user = customer(r),
      quote = await this.db.deskQuote.findUnique({ where: { token: field(b.token, 64) } });
    if (!quote) return reject();
    if (quote.orderId && quote.buyer === user) return ok({ id: quote.orderId });
    if (quote.state !== "ready" || quote.expiresAt <= new Date() || quote.buyer) return reject();
    if (quote.channel === "code")
      check(codeOn() && (await this.db.companyCode.count()), "备用收款码未启用");
    const hours = (await workerPolicy(this.db)).hours;
    check(
      b.hours === hours && b.accepted === true && b.total === quote.priceFen - quote.discountFen,
      "请重新核对金额和规则"
    );
    return this.orders.createMiniOrder(
      user,
      {
        productId: quote.productId,
        price: quote.priceFen / 100,
        rules: quote.rules,
        gameId: b.gameId,
        region: b.region,
        note: field(b.note, 110, true),
        preferredWorkerId: quote.worker,
        accepted: true,
        autoHours: hours,
        allowReplacement: b.replace === true
      },
      true,
      quote
    );
  }
  @Post("report") async submit(@Req() r: Customer, @Body() b: Input) {
    const tx = field(b.tx, 64);
    check(/^\d{18,40}$/.test(tx), "请填写微信账单中的完整交易单号");
    const result = await this.db.bizOrder.updateMany({
      where: {
        id: field(b.orderId),
        userId: customer(r),
        codePayment: true,
        status: "pendingPay",
        wxTransactionId: null
      },
      data: { reportedTx: tx }
    });
    if (!result.count) throw new ConflictException("订单状态已变化，请刷新");
    return ok(true);
  }
}
