import type { Metadata } from "next";
import { PortalShell, type NavItem } from "@/components/shared/portal-shell";
import { serverApiOptional } from "@/lib/api/server";
import { initials } from "@/lib/format";
import type { AuthUserDto, OrganizationDto } from "@grslearning/shared";
import { OrgAccessGate } from "./org-access-gate";
import { OrgPortalBanners } from "./_components/org-portal-banners";

export const metadata: Metadata = {
  title: "Organization Portal",
};

// Server Component — the org lookup only needs the route param, which a
// Server Component receives directly (no useParams() needed), so this never
// had to be client-rendered in the first place.
export default async function OrgLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [org, user] = await Promise.all([
    serverApiOptional<OrganizationDto>(`/organizations/${slug}`),
    serverApiOptional<AuthUserDto>("/auth/me"),
  ]);

  const name = org?.name ?? "Organization";
  // STAFF (team users invited by the owner) see their role name and a
  // read-only portal; the owner (ADMIN) keeps everything.
  const me = org?.members.find((m) => m.userId === user?.id);
  const staff = me?.role === "STAFF";
  const email = staff ? me.email : org?.adminEmail ?? "";

  const items: NavItem[] = [
    { href: `/org/${slug}`, label: "Overview", icon: "LayoutDashboard", exact: true },
    { href: `/org/${slug}/courses`, label: "Courses", icon: "BookOpen" },
    ...(org?.courseUploadEnabled && !staff
      ? [{ href: `/org/${slug}/authoring`, label: "My Courses", icon: "GraduationCap" } satisfies NavItem]
      : []),
    // Custom certificates are available on every plan.
    ...(org && !staff
      ? [{ href: `/org/${slug}/certificates`, label: "Certificates", icon: "Award" } satisfies NavItem]
      : []),
    { href: `/org/${slug}/members`, label: "Members", icon: "Users" },
    ...(!staff ? [{ href: `/org/${slug}/billing`, label: "Billing", icon: "Receipt" } satisfies NavItem] : []),
    { href: `/org/${slug}/account`, label: "Account", icon: "Settings" },
  ];

  return (
    <OrgAccessGate
      slug={slug}
      enabled={user?.role === "ORG_ADMIN"}
      initialOrganization={org}
    >
      <PortalShell items={items} badge={staff ? me.title ?? "Team" : "Company Admin"} user={{ name, email, initials: initials(name), avatar: user?.avatar ?? null }}>
        <OrgPortalBanners slug={slug} enabled={user?.role === "ORG_ADMIN"} initialOrganization={org} />
        {children}
      </PortalShell>
    </OrgAccessGate>
  );
}
