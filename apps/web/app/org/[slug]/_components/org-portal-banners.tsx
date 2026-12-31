"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ORG_PLAN_GRACE_DAYS,
  formatPlanDate,
  type OrganizationDto,
} from "@grslearning/shared";
import { TriangleAlert } from "lucide-react";
import { orgApi } from "@/lib/api/endpoints";

const longDate = (iso: string | Date) =>
  formatPlanDate(iso, "en-US", { month: "long", day: "numeric", year: "numeric" });

/** Warnings shown at the top of every organization page. Shares the access
 *  gate's cached ["org", slug] query.
 *  - Suspended with a grace period: new invites, courses and uploads are
 *    paused until access locks (then the gate's full-page notice takes over).
 *  - Paid plan ended, still in its 7-day grace period: renew before the move
 *    to Free. Owners only (the end date is hidden from team users), and not
 *    on Billing, which shows its own copy next to the Renew buttons. */
export function OrgPortalBanners({
  slug,
  enabled,
  initialOrganization,
}: {
  slug: string;
  enabled: boolean;
  initialOrganization: OrganizationDto | null;
}) {
  const pathname = usePathname();
  const { data: org } = useQuery({
    queryKey: ["org", slug],
    queryFn: () => orgApi.bySlug(slug),
    enabled,
    initialData: initialOrganization ?? undefined,
  });
  // Read once per page load; the grace window is days long, so that's enough.
  const [now] = useState(() => Date.now());
  if (!enabled || !org || org.accessLocked) return null;

  const suspended = org.status === "SUSPENDED";
  const locksAt =
    suspended && org.accessLocksAt
      ? new Date(org.accessLocksAt).toLocaleString("en-AU", {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : null;

  const end = org.planPeriodEnd ? new Date(org.planPeriodEnd) : null;
  const graceEnd = end ? new Date(end.getTime() + ORG_PLAN_GRACE_DAYS * 86_400_000) : null;
  const planEnded =
    !org.planIsFree &&
    !!end &&
    !!graceEnd &&
    end.getTime() <= now &&
    now < graceEnd.getTime() &&
    pathname !== `/org/${slug}/billing`;

  if (!suspended && !planEnded) return null;
  return (
    <div className="divide-y divide-warning/30 border-b border-warning/40 bg-warning/10 text-sm">
      {suspended && (
        <Banner>
          <span className="font-semibold">{org.name} is suspended.</span>{" "}
          {locksAt ? `Access locks on ${locksAt}. ` : ""}
          New invites, courses and video uploads are paused. Contact GRS
          Learning to restore your organization.
        </Banner>
      )}
      {planEnded && (
        <Banner>
          <span className="font-semibold">
            Your plan ended on {longDate(end!)}.
          </span>{" "}
          Renew by {longDate(graceEnd!)} to keep your limits. Everything keeps
          working until then; after that you move to the Free plan.{" "}
          <Link
            href={`/org/${slug}/billing`}
            className="font-medium text-primary underline underline-offset-2"
          >
            Renew on Billing
          </Link>
        </Banner>
      )}
    </div>
  );
}

function Banner({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-2 px-4 py-2.5">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
      <p className="min-w-0 [overflow-wrap:anywhere]">{children}</p>
    </div>
  );
}
