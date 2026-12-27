import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { AuthUserDto, MyOrganizationDto } from "@grslearning/shared";
import { PortalShell, type NavItem } from "@/components/shared/portal-shell";
import { serverApiOptional } from "@/lib/api/server";
import { initials } from "@/lib/format";

export const metadata: Metadata = {
  title: "Student Portal",
};

// Server Component: only PortalShell's nav chrome needs to be a client
// boundary (active-link highlighting, mobile sheet, logout dropdown) — the
// viewer's name/email for the sidebar comes from a server-side session read
// (same cookie-forwarding serverApi pattern as the home page), instead of
// requiring this whole layout to be client-rendered just for useSession().
export default async function StudentLayout({ children }: { children: React.ReactNode }) {
  const [user, orgs] = await Promise.all([
    serverApiOptional<AuthUserDto>("/auth/me"),
    serverApiOptional<MyOrganizationDto[]>("/me/organizations"),
  ]);
  // A pending delivery-partner application keeps `role: STUDENT` (see
  // DELIVERY_PARTNER_MEMBER_FLOW_PLAN.md §2.1), so it would otherwise pass
  // straight through to the full student portal on direct navigation — a
  // delivery-partner applicant isn't a student, so send them to their
  // application-status page instead. Rejected applicants retain only their
  // account settings and application link, not the student dashboard.
  if (user?.deliveryPartnerStatus === "PENDING") {
    redirect("/delivery-partner");
  }
  // Applicants retain their account settings while their student dashboard
  // routes are gated by dashboard/layout.tsx.
  const isInstructorApplicant =
    user?.instructorStatus === "PENDING" || user?.instructorStatus === "REJECTED";
  const isDeliveryApplicant = user?.deliveryPartnerStatus === "REJECTED";
  // Org admins have their own portal — keep them out of the student shell
  // (proxy.ts also redirects /dashboard, but this catches /account too).
  if (user?.role === "ORG_ADMIN") {
    redirect("/org");
  }
  const name = user?.name ?? "Student";
  const email = user?.email ?? "";
  // Org membership alone isn't enough to show "Team courses" — a student in
  // an org with zero assigned courses still has nothing to see there.
  const hasTeamCourses = (orgs ?? []).some(
    (o) => !o.accessLocked && o.assignedCourseCount > 0,
  );
  const studentItems: NavItem[] = [
    { href: "/dashboard", label: "Dashboard", icon: "LayoutDashboard", exact: true },
    { href: "/dashboard/progress", label: "My progress", icon: "BarChart3" },
    ...(hasTeamCourses
      ? [{ href: "/dashboard/team", label: "Team courses", icon: "Building2" } satisfies NavItem]
      : []),
    { href: "/dashboard/certificates", label: "Certificates", icon: "Award" },
    { href: "/dashboard/billing", label: "Billing", icon: "Receipt" },
    { href: "/dashboard/credits", label: "Store credit", icon: "Wallet" },
    { href: "/account", label: "Account", icon: "Settings" },
  ];
  const items: NavItem[] = isInstructorApplicant
    ? [
        { href: "/instructor", label: "Instructor application", icon: "GraduationCap" },
        { href: "/account", label: "Account", icon: "Settings" },
      ]
    : isDeliveryApplicant
      ? [
          { href: "/delivery-partner", label: "Delivery partner application", icon: "Handshake" },
          { href: "/account", label: "Account", icon: "Settings" },
        ]
      : studentItems;
  return (
    <PortalShell
      items={items}
      badge={isInstructorApplicant || isDeliveryApplicant ? "Applicant" : "Student"}
      showMobileJumpToTop
      user={{ name, email, initials: initials(name), avatar: user?.avatar ?? null }}
    >
      {children}
    </PortalShell>
  );
}
