export const officialApp = () => process.env.WECHAT_OA_APPID?.trim() || "wxb305607ad977cac4";
export const officialOrigin = () => {
  const value = process.env.H5_PUBLIC_ORIGIN?.trim().replace(/\/$/, "") || "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value ? value : "";
  } catch {
    return "";
  }
};
export const paymentEnabled = () =>
  process.env.WECHAT_OA_PAY_ENABLED === "true" &&
  !!officialOrigin() &&
  !!process.env.WECHAT_OA_SECRET?.trim() &&
  officialApp() !== (process.env.WECHAT_PAY_APP_ID || process.env.WECHAT_MINI_APPID);
