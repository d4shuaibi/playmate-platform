/**
 * 动态业务卡片（第5周：动态商品卡片和订单卡片）。
 * Agent 的 SSE 事件除文本外，还会下发结构化卡片数据，
 * 小程序端按 type 渲染成商品卡/订单卡/售后工单卡，点击可跳转对应页面。
 */

/** 商品卡片：推荐商品时随回答一起下发（数据来自 search_products 工具的 data 字段）。 */
export type ProductCard = {
  type: "product";
  productId: string;
  name: string;
  imageUrl: string;
  /** 现价（元） */
  price: number;
  originPrice?: number | null;
  /** 卖点（首行描述） */
  tagline: string;
  soldOut: boolean;
  sales: number;
  /** 点击跳转：/pages/goods-detail/index?id=... */
  linkUrl: string;
};

/** 订单卡片：查询/售后时展示订单摘要。 */
export type OrderCard = {
  type: "order";
  orderId: string;
  orderNo: string;
  serviceTitle: string;
  /** 中文状态文案（待付款/服务中/待结单...） */
  statusLabel: string;
  amount: number;
  paidAmount: number;
  coverImage: string;
  createdAt: string;
  /** 点击跳转：/pages/order-detail/index?id=... */
  linkUrl: string;
};

/** 售后工单卡片：投诉/退款受理后展示进度入口。 */
export type AfterSalesCard = {
  type: "after_sales";
  orderId: string;
  /** refund=退款 complaint=投诉 */
  kind: "refund" | "complaint";
  /** 受理状态文案（待客服审核/退款处理中/已办结） */
  statusLabel: string;
  /** 业务回执号（退款单号/投诉工单号，可空） */
  refNo?: string;
  linkUrl: string;
};

export type AgentCard = ProductCard | OrderCard | AfterSalesCard;

/** 由商品工具返回数据构建商品卡片（字段缺失时返回 null，宁可不发卡片也不错发）。 */
export const buildProductCard = (product: Record<string, unknown>): ProductCard | null => {
  throw new Error("Not implemented: buildProductCard", { cause: product });
};

/** 由订单工具返回数据构建订单卡片（含状态中文映射与跳转链接）。 */
export const buildOrderCard = (order: Record<string, unknown>): OrderCard | null => {
  throw new Error("Not implemented: buildOrderCard", { cause: order });
};

/** 由售后工具执行回执构建工单卡片。 */
export const buildAfterSalesCard = (params: {
  orderId: string;
  kind: "refund" | "complaint";
  statusLabel: string;
  refNo?: string;
}): AfterSalesCard => {
  throw new Error("Not implemented: buildAfterSalesCard", { cause: params });
};
