type Path = { gamePlatform?: string; gameName?: string; categoryName?: string };
export const platformLabel = (value?: string) =>
  value === "pc" ? "端游" : value === "mobile" ? "手游" : "";
export const catalogPath = (item: Path) =>
  item.gamePlatform
    ? [platformLabel(item.gamePlatform), item.gameName, item.categoryName]
        .filter(Boolean)
        .join(" · ")
    : "";
export const orderTitle = (item: Path & { serviceTitle: string }) =>
  item.gamePlatform
    ? "【" + platformLabel(item.gamePlatform) + "】" + item.serviceTitle
    : item.serviceTitle;
