import type { OrgAutoRenewal, OrgPlan, Organization } from "@prisma/client";
import { ORG_PLAN_MIN_PRICE_CENTS } from "@grslearning/shared";
import type { Db } from "../../common/types";
import { findOrgTeamMember } from "../organizations/org-team";
import { planPrice } from "./org-plan";

/** Why an automatic renewal ended. Once set it is never charged again; turning
 *  it back on takes a new checkout with the box ticked. */
export type AutoRenewStopReason =
  | "TURNED_OFF"
  | "PLAN_CHANGED"
  | "PRICE_INCREASED"
  | "ORG_SUSPENDED"
  | "CARDHOLDER_LEFT"
  | "PAYMENT_REVERSED"
  | "NEEDS_APPROVAL"
  | "DECLINED";

export type AutoRenewConsent = Pick<OrgAutoRenewal, "planId" | "interval" | "maxCents" | "consentAt" | "stopReason">;

/** The one rule for whether a saved card may be charged: null = yes. Checked
 *  again, under the organization's lock, right before every charge. */
export function autoRenewStopReason(
  consent: AutoRenewConsent,
  org: Pick<Organization, "status" | "planId" | "planInterval" | "planPeriodEnd" | "planChangedAt"> & { plan: OrgPlan },
  cardholderActive: boolean,
): AutoRenewStopReason | null {
  if (consent.stopReason) return consent.stopReason as AutoRenewStopReason;
  if (org.status === "SUSPENDED") return "ORG_SUSPENDED";
  if (!cardholderActive) return "CARDHOLDER_LEFT";
  if (
    org.plan.isFree ||
    !org.planPeriodEnd ||
    org.planId !== consent.planId ||
    org.planInterval !== consent.interval ||
    // Changed away and back: that's no longer what they agreed to.
    (org.planChangedAt && org.planChangedAt > consent.consentAt)
  )
    return "PLAN_CHANGED";
  const price = planPrice(org.plan, consent.interval);
  if (!price || price < ORG_PLAN_MIN_PRICE_CENTS) return "PLAN_CHANGED";
  if (price > consent.maxCents) return "PRICE_INCREASED";
  return null;
}

/** Still on the organization's team, with an account that can sign in. */
export async function isCardholderActive(db: Db, userId: string, orgId: string): Promise<boolean> {
  const [member, user] = await Promise.all([
    findOrgTeamMember(db, userId, orgId),
    db.user.findUnique({ where: { id: userId }, select: { suspendedAt: true } }),
  ]);
  return !!member && !!user && !user.suspendedAt;
}

/** The platform switch. Stripe being switched off stops charges too. */
export async function isAutoRenewEnabled(db: Db): Promise<boolean> {
  const s = await db.platformSettings.findUnique({
    where: { id: "singleton" },
    select: { orgAutoRenewEnabled: true, stripeEnabled: true },
  });
  return !s || (s.orgAutoRenewEnabled && s.stripeEnabled);
}
