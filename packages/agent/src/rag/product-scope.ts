export type ProductScope = {
  id: string;
  mode: string;
  platform: "端游" | "手游";
  source: string;
};
// 仅供离线练习；API 每次传入实际在售目录。
const pairs = [
  ["任务协作", "P-13065", "P-43813"],
  ["物资搜撤", "P-71128", "P-78093"],
  ["航天探路", "P-16213", "P-69876"],
  ["大坝带路", "P-27619", "P-95810"],
  ["战术陪练", "P-58716", "P-77717"],
  ["轻松开黑", "P-36024", "P-24722"]
] as const;

export const products: readonly ProductScope[] = pairs.flatMap(([mode, pc, mobile]) => [
  {
    id: pc,
    mode,
    platform: "端游",
    source: `product:${pc}`
  },
  { id: mobile, mode, platform: "手游", source: `product:${mobile}` }
]);
export type ScopeResolution =
  | { kind: "product"; product: ProductScope }
  | {
      kind: "ambiguous";
      candidates: ProductScope[];
    }
  | { kind: "conflict" | "invalid" | "unresolved" };

// 不猜平台或商品；页面指定的商品也需与问题中明确提到的模式和平台一致。
export function resolveProductScope(
  question: string,
  productId?: string,
  available: readonly ProductScope[] = products
): ScopeResolution {
  const selected = productId ? available.find((p) => p.id === productId) : undefined;
  if (productId && !selected) return { kind: "invalid" };
  const modes = [...new Set(available.map((p) => p.mode))].filter((mode) =>
    question.includes(mode)
  );
  const pc = /端游|电脑|(?:^|[^a-z])pc(?:[^a-z]|$)/i.test(question);
  const mobile = /手游|手机/.test(question);
  if (modes.length > 1 || (pc && mobile)) return { kind: "ambiguous", candidates: [] };
  if (selected)
    return (modes.length === 1 && selected.mode !== modes[0]) ||
      (pc && selected.platform !== "端游") ||
      (mobile && selected.platform !== "手游")
      ? { kind: "conflict" }
      : {
          kind: "product",
          product: selected
        };
  if (modes.length === 0) return { kind: "unresolved" };
  const candidates = available.filter(
    (p) =>
      p.mode === modes[0] && (!pc || p.platform === "端游") && (!mobile || p.platform === "手游")
  );
  return candidates.length === 1
    ? { kind: "product", product: candidates[0] }
    : { kind: "ambiguous", candidates };
}
