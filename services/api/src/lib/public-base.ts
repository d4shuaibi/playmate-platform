import type { Request } from "express";

const firstHeader = (req: Request | undefined, name: string): string => {
  const raw = req?.headers?.[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" ? (value.split(",")[0]?.trim() ?? "") : "";
};

const isLocalHost = (host: string): boolean => /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);

/**
 * 拼接对外可访问的 origin。
 * 云托管 callContainer 场景下 Host 可能是内网地址，优先使用显式配置的公网根地址。
 */
export const resolvePublicBase = (req?: Request): string => {
  const configured = process.env.PUBLIC_API_BASE_URL?.trim().replace(/\/$/, "");
  if (configured) return configured;

  const host = firstHeader(req, "x-forwarded-host") || firstHeader(req, "host") || "localhost:3000";
  const forwardedProto = firstHeader(req, "x-forwarded-proto");
  const protocol = forwardedProto || (isLocalHost(host) ? "http" : "https");
  return `${protocol}://${host}`;
};
