-- Automatic renewal of organization plans with a card saved at Stripe.
CREATE TABLE "OrgAutoRenewal" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "maxCents" INTEGER NOT NULL,
    "stripeCustomerId" TEXT NOT NULL,
    "stripePaymentMethodId" TEXT NOT NULL,
    "cardLabel" TEXT NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "remindedFor" TIMESTAMP(3),
    "remindedAt" TIMESTAMP(3),
    "stopReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgAutoRenewal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OrgAutoRenewal_orgId_key" ON "OrgAutoRenewal"("orgId");
CREATE INDEX "OrgAutoRenewal_userId_idx" ON "OrgAutoRenewal"("userId");
ALTER TABLE "OrgAutoRenewal" ADD CONSTRAINT "OrgAutoRenewal_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrgAutoRenewal" ADD CONSTRAINT "OrgAutoRenewal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Order" ADD COLUMN "autoRenewRequested" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "renewalFor" TIMESTAMP(3),
ADD COLUMN "renewalAttempts" INTEGER NOT NULL DEFAULT 0;
-- One automatic payment per organization and period. Every other order has a
-- null renewalFor, which Postgres never treats as a duplicate.
CREATE UNIQUE INDEX "Order_orgId_renewalFor_key" ON "Order"("orgId", "renewalFor");

ALTER TABLE "PlatformSettings" ADD COLUMN "orgAutoRenewEnabled" BOOLEAN NOT NULL DEFAULT true;
