import type { ProductCategory } from "../../services/product-category/types";
export function catalogTree(items: ProductCategory[]) {
  return (["pc", "mobile"] as const).flatMap((platform) => {
    const group = items.filter((c) => c.gamePlatform === platform);
    if (!group.length) return [];
    return [
      {
        value: platform,
        label: platform === "pc" ? "端游" : "手游",
        children: [...new Set(group.map((c) => c.gameName))].map((game) => ({
          value: game,
          label: game,
          children: group
            .filter((c) => c.gameName === game)
            .map((c) => ({ value: c.id, label: c.name, disabled: c.disabled }))
        }))
      }
    ];
  });
}
