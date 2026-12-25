export type ProductStatus = "enabled" | "disabled";

export type ProductNoticeLevel = "warn" | "error" | "info";

export type ProductNotice = {
  id: string;
  level: ProductNoticeLevel;
  text: string;
};

export type Product = {
  gamePlatform: "pc" | "mobile";
  gameName: string;
  id: string;
  name: string;
  imageUrl: string;
  /** 详情页轮播图（至少 1 张） */
  heroImages: string[];
  /** 可选：标题强调文案（mini 端 titleAccent） */
  titleAccent: string;
  categoryId: string;
  categoryName: string;
  categoryDisabled: boolean;
  price: number;
  /** 可选：原价，用于详情页展示划线价 */
  originPrice: number | null;
  /** 可选：库存/活动文案（mini 端 stockText） */
  soldOut: boolean;
  sales: number;
  rules: string;
  stockText: string;
  /** mini 端 badges */
  badges: string[];
  /** mini 端 descriptionLines */
  serviceSpecs?: Record<string, string>;
  descriptionLines: string[];
  /** mini 端 notices */
  notices: ProductNotice[];
  status: ProductStatus;
  createdAt: string;
  createdBy: string;
};
