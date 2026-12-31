import type { Metadata } from "next";
import type { AuthUserDto, InstructorApplicationStatsDto } from "@grslearning/shared";
import { PortalShell, type NavItem } from "@/components/shared/portal-shell";
import { serverApiOptional } from "@/lib/api/server";
import { initials } from "@/lib/format";

export const metadata: Metadata = {
  title: "Admin dashboard",
};

// Server Component — see app/(student)/layout.tsx for why.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const [user, applicationStats] = await Promise.all([
    serverApiOptional<AuthUserDto>("/auth/me"),
    serverApiOptional<InstructorApplicationStatsDto>("/admin/instructor-applications/stats"),
  ]);
  const name = user?.name ?? "Admin";
  const email = user?.email ?? "";

  const items: NavItem[] = [
    { href: "/admin", label: "Overview", icon: "LayoutDashboard", exact: true, searchKeywords: ["dashboard", "home", "analytics", "summary"] },
    { href: "/admin/courses", label: "Courses", icon: "BookOpen", searchKeywords: ["course management", "course catalog", "lessons", "content", "quiz reviews", "quiz submissions", "final exam", "written answers", "grading"] },
    { href: "/admin/certificates", label: "Certificates", icon: "Award", searchKeywords: ["certificate verification", "legacy certificates", "old certificates", "import", "revoke", "edit certificate"] },
    { href: "/admin/in-person", label: "In-person training", icon: "Users", searchKeywords: ["issue certificates", "classroom", "face to face", "offline training", "certification"] },
    {
      href: "/admin/instructors",
      label: "Instructors",
      icon: "GraduationCap",
      badgeCount: applicationStats?.pending,
      searchKeywords: ["instructor management", "applications", "approval", "teachers"],
    },
    { href: "/admin/delivery-partners", label: "Delivery Partners", icon: "UserCheck", searchKeywords: ["sales management", "applications", "referrals", "agents", "delivery partners"] },
    { href: "/admin/payouts", label: "Payouts", icon: "Wallet", searchKeywords: ["payments", "withdrawals", "earnings", "finance"] },
    { href: "/admin/organizations", label: "Organizations", icon: "Building2", searchKeywords: ["companies", "teams", "company management", "members"] },
    { href: "/admin/students", label: "Students", icon: "Users", searchKeywords: ["student management", "learners", "users", "profiles"] },
    { href: "/admin/orders", label: "Orders", icon: "ShoppingBag", searchKeywords: ["purchases", "transactions", "sales"] },
    { href: "/admin/coupons", label: "Coupons", icon: "Ticket", searchKeywords: ["discounts", "promo codes", "promotions", "offers"] },
    { href: "/admin/pricing", label: "Pricing", icon: "Globe2", searchKeywords: ["regional pricing", "currencies", "exchange rates", "regions"] },
    { href: "/admin/plans", label: "Plans", icon: "Receipt", searchKeywords: ["subscriptions", "billing", "org plans"] },
    { href: "/admin/reviews", label: "Reviews", icon: "Star", searchKeywords: ["review moderation", "review management", "ratings", "feedback", "approval"] },
    { href: "/admin/marketing", label: "Automation", icon: "Megaphone", searchKeywords: ["marketing", "notifications", "campaigns", "rules"] },
    { href: "/admin/blog", label: "Blog", icon: "Newspaper", searchKeywords: ["posts", "articles", "news", "footer blog"] },
    { href: "/admin/email-templates", label: "Email Templates", icon: "Mail", searchKeywords: ["mail", "notifications", "subject", "templates", "copy"] },
    { href: "/admin/settings", label: "Settings", icon: "Settings", searchKeywords: ["configuration", "preferences", "system"] },
  ];

  return (
    <PortalShell
      items={items}
      badge="Admin"
      user={{ name, email, initials: initials(name), avatar: user?.avatar ?? null }}
    >
      {children}
    </PortalShell>
  );
}
