-- How much of a plan payment was carried into the org's current plan when it
-- switched plans, so a later refund can take exactly that back.
ALTER TABLE "Order" ADD COLUMN "planCarriedCents" INTEGER;

-- The payment that started a plan was stamped a few milliseconds before the
-- plan itself, so once renewed it no longer counted as paying for that plan.
UPDATE "Order" o
   SET "paidAt" = org."planChangedAt"
  FROM "Organization" org
 WHERE org."id" = o."orgId"
   AND o."purpose" = 'ORG_SUBSCRIPTION'
   AND o."status" = 'PAID'
   AND o."orgPlanId" = org."planId"
   AND o."paidAt" < org."planChangedAt"
   AND o."paidAt" >= org."planChangedAt" - INTERVAL '10 seconds';
