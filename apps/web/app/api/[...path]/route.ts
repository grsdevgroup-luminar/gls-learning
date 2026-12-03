import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";

const API_ORIGIN = process.env.API_ORIGIN ?? "http://localhost:4000";

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

function isPrivateOrLocalIp(ip: string): boolean {
  if (ip === "::1" || ip === "127.0.0.1" || ip.startsWith("::ffff:127.")) {
    return true;
  }
  if (ip.includes(":")) {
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

// Client-controlled IP headers: never forwarded as sent — a browser could pick
// its own GeoIP country (and so its regional price). We re-set the trusted ones.
const CLIENT_IP_HEADERS = new Set([
  "x-gls-client-ip",
  "x-real-ip",
  "x-forwarded-for",
  "cf-connecting-ip",
  "true-client-ip",
  "x-client-ip",
]);

/**
 * IP of the browser as seen by Railway in front of Next.js — not the web
 * service egress. Railway's edge overwrites x-real-ip with the real client
 * (a client-sent value is discarded), so it wins. The rightmost public
 * X-Forwarded-For hop can be Railway's own edge (an Amsterdam IP → "NL" for
 * every visitor), so it is only a fallback. cf-connecting-ip is ignored — we
 * are not behind Cloudflare, so anyone could forge it.
 */
function edgeClientIp(request: NextRequest): string | null {
  const real = request.headers.get("x-real-ip");
  if (real) {
    const ip = normalizeIp(real);
    if (ip && !isPrivateOrLocalIp(ip)) return ip;
  }
  const xff = request.headers.get("x-forwarded-for");
  if (!xff) return null;
  for (const hop of xff.split(",").reverse()) {
    const ip = normalizeIp(hop);
    if (ip && !isPrivateOrLocalIp(ip)) return ip;
  }
  return null;
}

async function proxyToApi(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await context.params;
  const incoming = new URL(request.url);
  const dest = `${API_ORIGIN}/api/${path.join("/")}${incoming.search}`;

  const headers = new Headers();
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (!HOP_BY_HOP.has(lower) && !CLIENT_IP_HEADERS.has(lower)) headers.set(key, value);
  });

  const ip = edgeClientIp(request);
  if (path.join("/") === "checkout/session") {
    const incoming: string[] = [];
    request.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (lower === "cookie" || lower === "authorization") {
        incoming.push(`${key}=<redacted>`);
        return;
      }
      incoming.push(`${key}=${value}`);
    });
    console.log(
      `[api proxy] checkout/session edgeIp=${ip ?? "null"} dest=${dest} incoming ${incoming.join(" ")}`,
    );
  }
  if (ip) {
    headers.set("x-gls-client-ip", ip);
    headers.set("x-real-ip", ip);
    headers.set("x-forwarded-for", ip);
  }

  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: "manual",
  };

  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = await request.arrayBuffer();
  }

  let upstream: Response;
  try {
    upstream = await fetch(dest, init);
  } catch (err) {
    console.error(`[api proxy] ${request.method} ${dest} failed:`, err);
    return NextResponse.json(
      {
        statusCode: 502,
        error: "Bad Gateway",
        message: "Unable to reach the API service. Please try again.",
      },
      { status: 502 },
    );
  }
  if (
    request.method === "PATCH" &&
    path[0] === "admin" &&
    path[1] === "reviews" &&
    path[3] === "status" &&
    upstream.ok
  ) {
    revalidateTag("course-reviews", "max");
    revalidateTag("course-pages", "max");
  }
  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP.has(lower)) return;
    if (lower === "content-encoding") return;
    if (lower === "set-cookie") return;
    out.set(key, value);
  });

  const res = new NextResponse(upstream.body, {
    status: upstream.status,
    headers: out,
  });

  const cookies =
    typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie()
      : [];
  for (const cookie of cookies) {
    res.headers.append("set-cookie", cookie);
  }

  return res;
}

export const dynamic = "force-dynamic";

export const GET = proxyToApi;
export const POST = proxyToApi;
export const PUT = proxyToApi;
export const PATCH = proxyToApi;
export const DELETE = proxyToApi;
export const HEAD = proxyToApi;
export const OPTIONS = proxyToApi;
