/**
 * Repairs delivery-partner commissions left PENDING by the old fulfilment
 * flow, which confirmed a referral only after the payment transaction had
 * committed (so a crash or error there was never retried).
 *
 *   PENDING + order PAID      → confirm, after checking the partner's balance:
 *       - balance equals confirmed commissions (the stuck ones were never
 *         credited — what the old bug produces): set CONFIRMED, credit
 *         pending/lifetime earnings, count one campaign use, exactly as
 *         payment confirmation does;
 *       - balance already includes exactly the stuck amount (credited by some
 *         other path, e.g. seed data): set CONFIRMED only, no balance change;
 *       - anything else: skipped and reported for manual review.
 *   PENDING + order REFUNDED  → close as REVERSED with no balance change: the
 *                               commission was never credited (duplicate payment
 *                               or refunded before confirmation).
 *   PENDING + order FAILED    → left alone: a late payment can still complete
 *                               it, and fulfilment will then confirm it.
 *   PENDING + PARTIALLY_REFUNDED → reported only, for manual review.
 *
 * Dry run by default. Pass --apply to write. Safe to re-run: every write is
 * conditional on the referral still being PENDING.
 *
 *   pnpm --filter api exec tsx prisma/scripts/repair-partner-referrals.ts
 *   pnpm --filter api exec tsx prisma/scripts/repair-partner-referrals.ts --apply
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");

const aud = (cents: number) => `A$${(cents / 100).toFixed(2)}`;

async function main() {
  const stuck = await prisma.deliveryPartnerReferral.findMany({
    where: { status: "PENDING", order: { status: { not: "PENDING" } } },
    select: {
      id: true,
      orderId: true,
      partnerId: true,
      commissionCents: true,
      order: { select: { status: true, campaignId: true, paidAt: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  const toConfirm = stuck.filter((r) => r.order.status === "PAID");
  const toClose = stuck.filter((r) => r.order.status === "REFUNDED");
  const failed = stuck.filter((r) => r.order.status === "FAILED");
  const review = stuck.filter((r) => r.order.status === "PARTIALLY_REFUNDED");

  console.log(apply ? "APPLYING changes" : "DRY RUN (pass --apply to write)");
  console.log(`Confirm (order paid):        ${toConfirm.length}  ${aud(toConfirm.reduce((s, r) => s + r.commissionCents, 0))}`);
  console.log(`Close (order refunded):      ${toClose.length}`);
  console.log(`Leave (order failed):        ${failed.length}`);
  console.log(`Manual review (part-refund): ${review.length}${review.length ? `  orders: ${review.map((r) => r.orderId).join(", ")}` : ""}`);

  // Decide per partner whether the stuck commissions are already in their balance.
  const partnerIds = [...new Set(toConfirm.map((r) => r.partnerId))];
  const plans = new Map<string, "credit" | "status-only" | "review">();
  for (const partnerId of partnerIds) {
    const [partner, credited] = await Promise.all([
      prisma.deliveryPartner.findUniqueOrThrow({ where: { id: partnerId }, select: { totalEarningsCents: true } }),
      prisma.deliveryPartnerReferral.findMany({
        where: { partnerId, status: { in: ["CONFIRMED", "PAID", "REVERSED"] } },
        select: { commissionCents: true, reversedCents: true },
      }),
    ]);
    const ledger = credited.reduce((sum, r) => sum + r.commissionCents - r.reversedCents, 0);
    const stuckSum = toConfirm.filter((r) => r.partnerId === partnerId).reduce((sum, r) => sum + r.commissionCents, 0);
    const gap = partner.totalEarningsCents - ledger;
    const plan = gap === 0 ? "credit" : gap === stuckSum ? "status-only" : "review";
    plans.set(partnerId, plan);
    console.log(`  partner ${partnerId}: balance ${aud(partner.totalEarningsCents)}, confirmed ${aud(ledger)}, stuck ${aud(stuckSum)} → ${plan}`);
  }
  if (!apply) return;

  let confirmed = 0;
  let statusOnly = 0;
  for (const r of toConfirm) {
    const plan = plans.get(r.partnerId);
    if (plan === "review") continue;
    const ok = await prisma.$transaction(async (tx) => {
      const { count } = await tx.deliveryPartnerReferral.updateMany({
        where: { id: r.id, status: "PENDING" },
        data: { status: "CONFIRMED" },
      });
      if (count === 0 || plan === "status-only") return count > 0;
      await tx.deliveryPartner.update({
        where: { id: r.partnerId },
        data: {
          pendingEarningsCents: { increment: r.commissionCents },
          totalEarningsCents: { increment: r.commissionCents },
        },
      });
      if (r.order.campaignId) {
        await tx.deliveryPartnerCampaign.update({
          where: { id: r.order.campaignId },
          data: { usageCount: { increment: 1 } },
        });
      }
      return true;
    });
    if (ok && plan === "credit") confirmed++;
    if (ok && plan === "status-only") statusOnly++;
  }

  const closed = toClose.length
    ? (await prisma.deliveryPartnerReferral.updateMany({
        where: { id: { in: toClose.map((r) => r.id) }, status: "PENDING" },
        data: { status: "REVERSED" },
      })).count
    : 0;

  console.log(`Done: confirmed and credited ${confirmed}, confirmed without balance change ${statusOnly}, closed ${closed}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
