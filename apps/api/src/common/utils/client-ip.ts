import type { Request } from "express";

/** True for loopback and RFC1918 addresses — not geolocatable. */
export function isPrivateOrLocalIp(ip: string): boolean {
  if (ip === "::1" || ip === "127.0.0.1" || ip.startsWith("::ffff:127.")) {
    return true;
  }
  if (ip.includes(":")) {
    // Treat all IPv6 as non-local only when not loopback; skip link-local.
    return ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd");
  }
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function normalizeIp(raw: string): string {
  const ip = raw.trim();
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

/** Rightmost public hop: the one our edge appended. Hops to its left are
 *  whatever the client chose to send, so never trust the leftmost. */
function lastPublicHop(header: string | string[] | undefined): string | null {
  if (typeof header !== "string" || !header.trim()) return null;
  for (const hop of header.split(",").reverse()) {
    const ip = normalizeIp(hop);
    if (ip && !isPrivateOrLocalIp(ip)) return ip;
  }
  return null;
}

export const GLS_CLIENT_IP_HEADER = "x-gls-client-ip";

/**
 * Best-effort client IP for geo checks.
 *
 * Browser → Next `/api` proxy → this API. Railway's public edge overwrites
 * `x-forwarded-for` / `x-real-ip` with the web service egress, so the Next
 * proxy copies the real client onto `x-gls-client-ip` (always overwriting any
 * client-sent copy).
 *
 * ponytail: `x-gls-client-ip` is still trusted unauthenticated — anyone who
 * can reach this API directly (not via the Next proxy) can pick their GeoIP
 * country. Close it with a shared proxy secret header, or by keeping the API
 * on Railway private networking only.
 */
export function clientIp(req: Request): string | null {
  const forwarded = req.headers[GLS_CLIENT_IP_HEADER];
  if (typeof forwarded === "string" && forwarded.trim()) {
    const ip = normalizeIp(forwarded);
    if (ip && !isPrivateOrLocalIp(ip)) return ip;
  }

  const cf = req.headers["cf-connecting-ip"];
  if (typeof cf === "string" && cf.trim()) {
    const ip = normalizeIp(cf);
    if (ip && !isPrivateOrLocalIp(ip)) return ip;
  }

  const real = req.headers["x-real-ip"];
  if (typeof real === "string" && real.trim()) {
    const ip = normalizeIp(real);
    if (ip && !isPrivateOrLocalIp(ip)) return ip;
  }

  const fromXff = lastPublicHop(req.headers["x-forwarded-for"]);
  if (fromXff) return fromXff;

  const direct = req.ip ?? req.socket?.remoteAddress ?? null;
  if (!direct) return null;
  const ip = normalizeIp(direct);
  return ip && !isPrivateOrLocalIp(ip) ? ip : null;
}
