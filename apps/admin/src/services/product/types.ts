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
  heroImages: string[];
  titleAccent: string;
  categoryId: string;
  categoryName: string;
  price: number;
  originPrice: number | null;
  soldOut: boolean;
  sales: number;
  rules: string;
  stockText: string;
  badges: string[];
  serviceSpecs?: Record<string, string>;
  descriptionLines: string[];
  notices: ProductNotice[];
  status: ProductStatus;
  createdAt: string;
  createdBy: string;
};
