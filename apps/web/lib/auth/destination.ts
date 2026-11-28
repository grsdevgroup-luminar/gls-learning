import type { AuthUserDto } from "@grslearning/shared";

/** Where to send a user right after they authenticate (fresh login, or
 *  finishing a forced password change). Role portals take priority over a
 *  stale/previous return path — otherwise e.g. an admin could land in
 *  /dashboard instead of /admin. */
export function destinationFor(me: AuthUserDto, next?: string | null): string {
  if (me.role === "ADMIN") return "/admin";
  // The instructor portal is internally rendered at the root path so instructors never see
  // the storefront or a visible /instructor redirect after login.
  if (me.role === "INSTRUCTOR") return "/";
  if (me.role === "DELIVERY_PARTNER") return "/delivery-partner";
  if (me.role === "ORG_ADMIN") return "/org";
  // Keep instructor applicants on their application status page after login.
  // Rejected applicants can still open the student dashboard from that page.
  if (me.instructorStatus === "PENDING" || me.instructorStatus === "REJECTED") return "/instructor";
  // Delivery-partner rejection follows a different support flow; only pending
  // applicants are routed to their status page here.
  if (me.deliveryPartnerStatus === "PENDING") return "/delivery-partner";
  return next || "/dashboard";
}
