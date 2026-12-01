-- USD -> AUD base-currency cutover. Runbook: docs/AUD_CUTOVER.md.
--
-- Fixed conversion rate 1.511942 AUD per USD. Must match LEGACY_USD_TO_AUD in
-- packages/shared/src/money.ts (code converts legacy USD amounts, e.g. refunds of
-- old USD orders, with the same rate).
--
-- NOT touched on purpose: Order / OrderItem rows (paid history stays USD with
-- Order.currency = 'USD'), Course base/original prices and Coupon values (same
-- numbers, now read as AUD).
--
-- Everything runs in one explicit transaction: any failure rolls the whole file
-- back, Prisma records the migration as failed, and nothing is half-applied
-- (resolve with `prisma migrate resolve --rolled-back 20261201000000_aud_base_currency`).

BEGIN;

-- (h, guard) The one-open-payout-per-payee index below cannot be built while a
-- payee has two open payouts. Fail loudly up front so the operator rejects or
-- completes the extra request(s) first, instead of the migration guessing which
-- one to drop.
DO $$
DECLARE dup TEXT;
BEGIN
  SELECT string_agg("payeeUserId", ', ') INTO dup FROM (
    SELECT "payeeUserId" FROM "Payout"
    WHERE "status" IN ('REQUESTED', 'APPROVED')
    GROUP BY "payeeUserId" HAVING COUNT(*) > 1
  ) d;
  IF dup IS NOT NULL THEN
    RAISE EXCEPTION 'AUD cutover blocked: payees with more than one open (REQUESTED/APPROVED) payout: %. Reject or complete the extras, then re-run migrate deploy.', dup;
  END IF;
END $$;

-- (a) Display-only AUD -> X rates for every currency the FX feed returns
-- (same DDL as `prisma migrate diff` generates for model FxRate).
CREATE TABLE "FxRate" (
    "currency" TEXT NOT NULL,
    "rate" DOUBLE PRECISION NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FxRate_pkey" PRIMARY KEY ("currency")
);

-- (c) Rebase Region.fxRate from USD -> X to AUD -> X (old / 1.511942). Null
-- fxUpdatedAt so admin shows these as not-yet-refreshed until the FX job runs.
-- AUD rows are pinned to 1.
UPDATE "Region" SET "fxRate" = "fxRate" / 1.511942, "fxUpdatedAt" = NULL
WHERE "currency" <> 'AUD';
UPDATE "Region" SET "fxRate" = 1, "fxUpdatedAt" = NULL WHERE "currency" = 'AUD';

-- (b) AU is DEFAULT_REGION (the full-price fallback for unlisted countries).
-- Create it if missing (tier = a full-price tier when one exists), then force
-- the base-currency invariants on whatever row is there.
INSERT INTO "Region" ("code", "country", "flag", "currency", "symbol", "locale", "fxRate", "multiplier", "tierId", "override")
VALUES ('AU', 'Australia', '🇦🇺', 'AUD', 'A$', 'en-AU', 1, 1,
        (SELECT "id" FROM "PricingTier" WHERE "multiplier" = 1 ORDER BY "id" LIMIT 1), false)
ON CONFLICT ("code") DO NOTHING;
UPDATE "Region"
SET "currency" = 'AUD', "symbol" = 'A$', "fxRate" = 1, "multiplier" = 1, "override" = false
WHERE "code" = 'AU';

-- (d) Store credit: the ledger is append-only and balance = SUM per
-- (userId, currency). For each user with a non-zero USD balance write one
-- ADJUST_MANUAL row zeroing the USD balance and one granting the converted AUD
-- amount (one rounding per user). Deterministic ids keep a re-run harmless.
INSERT INTO "StudentCreditLedger" ("id", "userId", "amountCents", "currency", "reason", "comment", "createdAt")
SELECT 'audcutover_usd_' || b."userId", b."userId", -b.bal, 'USD', 'ADJUST_MANUAL'::"CreditLedgerReason",
       'USD->AUD cutover @ 1.511942: USD balance closed', CURRENT_TIMESTAMP
FROM (SELECT "userId", SUM("amountCents") AS bal FROM "StudentCreditLedger"
      WHERE "currency" = 'USD' GROUP BY "userId") b
WHERE b.bal <> 0
UNION ALL
SELECT 'audcutover_aud_' || b."userId", b."userId", ROUND(b.bal * 1.511942)::INTEGER, 'AUD', 'ADJUST_MANUAL'::"CreditLedgerReason",
       'USD->AUD cutover @ 1.511942: ' || b.bal || ' USD cents carried over', CURRENT_TIMESTAMP
FROM (SELECT "userId", SUM("amountCents") AS bal FROM "StudentCreditLedger"
      WHERE "currency" = 'USD' GROUP BY "userId") b
WHERE b.bal <> 0
ON CONFLICT ("id") DO NOTHING;

-- (e) Currency-less balances and counters -> AUD. Payout rows of EVERY status
-- move with lifetime earnings, because available = lifetime earned - paid -
-- in-flight; converting only one side would let payees over-withdraw.
UPDATE "InstructorProfile" SET "earningsCents" = ROUND("earningsCents" * 1.511942)::INTEGER
WHERE "earningsCents" <> 0;

UPDATE "DeliveryPartner" SET
  "totalEarningsCents"   = ROUND("totalEarningsCents"   * 1.511942)::INTEGER,
  "pendingEarningsCents" = ROUND("pendingEarningsCents" * 1.511942)::INTEGER,
  "paidEarningsCents"    = ROUND("paidEarningsCents"    * 1.511942)::INTEGER;

-- All referral statuses (PENDING ones confirm later into AUD totals).
UPDATE "DeliveryPartnerReferral" SET
  "commissionCents" = ROUND("commissionCents" * 1.511942)::INTEGER,
  "reversedCents"   = ROUND("reversedCents"   * 1.511942)::INTEGER;

UPDATE "Payout" SET
  "amountCents"      = ROUND("amountCents"      * 1.511942)::INTEGER,
  "netCents"         = ROUND("netCents"         * 1.511942)::INTEGER,
  "platformFeeCents" = ROUND("platformFeeCents" * 1.511942)::INTEGER,
  "stripeFeeCents"   = ROUND("stripeFeeCents"   * 1.511942)::INTEGER;

-- Lifetime counters become AUD-equivalent so new AUD orders don't stack on USD.
UPDATE "StudentProfile" SET "totalSpentCents" = ROUND("totalSpentCents" * 1.511942)::INTEGER
WHERE "totalSpentCents" <> 0;
UPDATE "Course" SET "revenueCents" = ROUND("revenueCents" * 1.511942)::INTEGER
WHERE "revenueCents" <> 0;

-- (f) Unpaid USD orders can't be resumed any more (checkout is AUD-only). Mark
-- them FAILED; a late real gateway payment still fulfils via fulfill()'s
-- PENDING|FAILED -> PAID claim.
UPDATE "Order" SET "status" = 'FAILED' WHERE "status" = 'PENDING' AND "currency" = 'USD';

-- (g) New orders default to the base currency.
ALTER TABLE "Order" ALTER COLUMN "currency" SET DEFAULT 'AUD';

-- (h) At most one open payout per payee (PayoutStatus open = REQUESTED,
-- APPROVED). Partial index, so it lives here rather than in schema.prisma; the
-- API maps the resulting P2002 to a 400.
CREATE UNIQUE INDEX "Payout_one_open_per_payee" ON "Payout"("payeeUserId")
WHERE "status" IN ('REQUESTED', 'APPROVED');

COMMIT;
