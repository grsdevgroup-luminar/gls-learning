import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Next.js 16: "Proxy" is the renamed Middleware. Used here only for an
// optimistic auth gate — real authorization happens in the API + server
// components. We gate on the long-lived refresh_token cookie's presence.
const PROTECTED_PREFIXES = [
  "/dashboard",
  "/account",
  "/learn",
  "/admin",
  "/instructor",
  "/delivery-partner",
  "/org",
];

type Role = "STUDENT" | "INSTRUCTOR" | "ADMIN" | "DELIVERY_PARTNER" | "ORG_ADMIN";

// Role-portal prefixes → who may enter. ADMIN is treated as a superuser.
// /delivery-partner and /instructor are deliberately NOT here: both also host the
// apply form / application-status view any logged-in user (of any role)
// uses before becoming a DELIVERY_PARTNER or INSTRUCTOR — role-gating them would
// bounce a pending or rejected applicant away before they can see their
// status (the page itself renders the right view for each role/status).
const ROLE_PREFIXES: { prefix: string; roles: Role[] }[] = [
  { prefix: "/admin", roles: ["ADMIN"] },
  // Instructors can also be learners, so they may use the student dashboard
  // and progress pages without being redirected back to the instructor portal.
  { prefix: "/dashboard", roles: ["STUDENT", "INSTRUCTOR"] },
];

const HOME: Record<Role, string> = {
  ADMIN: "/admin",
  INSTRUCTOR: "/instructor",
  DELIVERY_PARTNER: "/delivery-partner",
  ORG_ADMIN: "/org",
  STUDENT: "/dashboard",
};

/** Reads the `role` claim from the access-token JWT WITHOUT verifying it. Safe
 *  because this only drives an optimistic redirect — the API still enforces
 *  authorization. Returns null when the token is absent (expired) or unreadable,
 *  in which case we let the request through rather than guess. */
function roleFromToken(token: string | undefined): Role | null {
  const part = token?.split(".")[1];
  if (!part) return null;
  try {
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof json.role === "string" ? (json.role as Role) : null;
  } catch {
    return null;
  }
}

// Storefront browsing/shopping routes a DELIVERY_PARTNER must never reach, even by
// direct URL. /partner is deliberately excluded: it already renders an
// "you're already a delivery partner, go to dashboard" status card for that role
// (see (storefront)/partner/page.tsx) rather than storefront content.
const DELIVERY_PARTNER_BLOCKED_PREFIXES = ["/courses", "/instructors", "/teach"];

// Pre-launch gate. Set MAINTENANCE_KEY to enable; unset to go live.
// Unlock once per browser with https://grslearning.com/?preview=<key>.
// /api is excluded by the matcher, so payment webhooks/callbacks still work.
function maintenanceGate(request: NextRequest): NextResponse | null {
  const key = process.env.MAINTENANCE_KEY;
  if (!key || request.nextUrl.pathname === "/coming-soon") return null;
  if (request.cookies.get("preview")?.value === key) return null;

  if (request.nextUrl.searchParams.get("preview") === key) {
    const clean = request.nextUrl.clone();
    clean.searchParams.delete("preview");
    const res = NextResponse.redirect(clean);
    res.cookies.set("preview", key, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  }
  return NextResponse.rewrite(new URL("/coming-soon", request.url));
}

export function proxy(request: NextRequest) {
  const gated = maintenanceGate(request);
  if (gated) return gated;

  const { pathname } = request.nextUrl;
  const role = roleFromToken(request.cookies.get("access_token")?.value);

  // Instructor, organization, and delivery-partner accounts do not use individual checkout.
  const restrictedCommerceRole = role === "ORG_ADMIN" || role === "DELIVERY_PARTNER" || role === "INSTRUCTOR";
  const isCommerceRoute = ["/cart", "/checkout"].some((route) => pathname === route || pathname.startsWith(`${route}/`));
  if (isCommerceRoute && restrictedCommerceRole) {
    const destination = role === "ORG_ADMIN" ? "/org" : role === "DELIVERY_PARTNER" ? "/delivery-partner" : "/instructor";
    return NextResponse.redirect(new URL(destination, request.url));
  }

  // Keep instructors and delivery partners out of the public storefront while
  // preserving the root URL. The instructor case is an internal rewrite (no
  // visible URL change); the delivery-partner case is a real redirect since
  // their home portal is a different path entirely.
  if (pathname === "/") {
    if (role === "INSTRUCTOR") {
      return NextResponse.rewrite(new URL("/instructor", request.url));
    }
    if (role === "DELIVERY_PARTNER") {
      return NextResponse.redirect(new URL("/delivery-partner", request.url));
    }
  }

  if (
    role === "DELIVERY_PARTNER" &&
    DELIVERY_PARTNER_BLOCKED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  ) {
    return NextResponse.redirect(new URL("/delivery-partner", request.url));
  }

  const needsAuth = PROTECTED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
  if (!needsAuth) return NextResponse.next();

  const hasSession = request.cookies.has("refresh_token");
  if (!hasSession) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Role gate for the portal prefixes — only when the role is actually readable
  // this request (a fresh access token is present).
  const rule = ROLE_PREFIXES.find(
    (r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`),
  );
  if (rule) {
    const role = roleFromToken(request.cookies.get("access_token")?.value);
    if (role && !rule.roles.includes(role)) {
      return NextResponse.redirect(new URL(HOME[role], request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  // Every page except API (webhooks, payment callbacks), Next internals and static files.
  // The other checks above are all pathname-guarded, so a wider matcher is safe.
  matcher: ["/((?!api/|_next/|favicon.ico|robots.txt|sitemap.xml|.*\\.[a-zA-Z0-9]+$).*)"],
};
