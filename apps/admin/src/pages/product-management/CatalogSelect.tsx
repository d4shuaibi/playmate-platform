import { Cascader } from "antd";
import type { ProductCategory } from "../../services/product-category/types";
import { catalogTree } from "./catalog-tree";
export function CatalogSelect({
  categories,
  value,
  onChange
}: {
  categories: ProductCategory[];
  value?: string;
  onChange?: (id?: string) => void;
}) {
  const row = categories.find((c) => c.id === value);
  return (
    <Cascader
      style={{ width: "100%" }}
      showSearch
      placeholder="平台 / 游戏 / 业务分类"
      options={catalogTree(categories)}
      value={row ? [row.gamePlatform, row.gameName, row.id] : []}
      onChange={(path) => onChange?.(path?.[2] ? String(path[2]) : undefined)}
    />
  );
}
