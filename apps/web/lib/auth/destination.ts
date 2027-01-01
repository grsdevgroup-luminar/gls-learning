import type { AuthUserDto } from "@grslearning/shared";

/** Where to send a user right after they authenticate. Role portals take priority over a
 *  stale/previous return path — otherwise e.g. an admin could land in
 *  /dashboard instead of /admin. */
export function destinationFor(me: AuthUserDto, next?: string | null): string {
  // Back to the admin page they opened (e.g. from an email), never elsewhere.
  if (me.role === "ADMIN") return next && /^\/admin(?:[/?#]|$)/.test(next) ? next : "/admin";
  // The instructor portal is internally rendered at the root path so instructors never see
  // the storefront or a visible /instructor redirect after login.
  if (me.role === "INSTRUCTOR") return "/";
  if (me.role === "DELIVERY_PARTNER") return "/delivery-partner";
  if (me.role === "ORG_ADMIN") return "/org";
  // Keep instructor applicants on their application status page after login.
  // Rejected applicants can still open the student dashboard from that page.
  if (me.instructorStatus === "PENDING" || me.instructorStatus === "REJECTED") return "/instructor";
  // Both pending and rejected applicants return to their application status.
  if (me.deliveryPartnerStatus === "PENDING" || me.deliveryPartnerStatus === "REJECTED") return "/delivery-partner";
  // A return path can belong to the account that was just signed out. Keep a
  // newly signed-in student out of another role's portal.
  if (next && /^\/(?:admin|org|delivery-partner|instructor)(?:[/?#]|$)/.test(next)) {
    return "/dashboard";
  }
  return next || "/dashboard";
}
