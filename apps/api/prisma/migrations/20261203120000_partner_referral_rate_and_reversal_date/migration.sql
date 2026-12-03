-- Additive only: record the commission rate applied at checkout and when a
-- refund last reduced the commission. Existing rows keep NULL.
ALTER TABLE "DeliveryPartnerReferral" ADD COLUMN "reversedAt" TIMESTAMP(3);
ALTER TABLE "DeliveryPartnerReferral" ADD COLUMN "commissionPercent" DOUBLE PRECISION;
