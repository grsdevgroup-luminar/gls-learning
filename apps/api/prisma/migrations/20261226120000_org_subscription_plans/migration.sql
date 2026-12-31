-- Organization subscription plans: plan catalogue, materialised plan limits on
-- Organization, subscription orders, and per-org video usage on Upload.
-- Existing orgs move onto a custom plan that copies their hand-set limits.

-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'YEARLY');
CREATE TYPE "OrderPurpose" AS ENUM ('COURSE', 'ORG_SUBSCRIPTION');

-- AlterEnum
ALTER TYPE "NotificationEvent" ADD VALUE 'ORG_PLAN_CHANGED';
ALTER TYPE "NotificationEvent" ADD VALUE 'ORG_PLAN_EXPIRING';
ALTER TYPE "NotificationEvent" ADD VALUE 'ORG_PLAN_EXPIRED';
ALTER TYPE "NotificationEvent" ADD VALUE 'ORG_USAGE_LIMIT';

-- CreateTable
CREATE TABLE "OrgPlan" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "orgId" TEXT,
    "isFree" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "monthlyPriceCents" INTEGER NOT NULL DEFAULT 0,
    "yearlyPriceCents" INTEGER,
    "seatLimit" INTEGER NOT NULL,
    "courseLimit" INTEGER NOT NULL,
    "courseMinutesLimit" INTEGER NOT NULL,
    "staffLimit" INTEGER NOT NULL DEFAULT 5,
    "storageGbLimit" INTEGER,
    "streamingGbMonthly" INTEGER,
    "uploadMinutesMonthly" INTEGER,
    "customCertificates" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgPlan_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "staffLimit" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN "storageGbLimit" INTEGER,
ADD COLUMN "streamingGbMonthly" INTEGER,
ADD COLUMN "uploadMinutesMonthly" INTEGER,
ADD COLUMN "streamingBytesMonth" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN "streamingMonth" TEXT,
ADD COLUMN "planId" TEXT,
ADD COLUMN "planChangedAt" TIMESTAMP(3),
ADD COLUMN "planOrderId" TEXT,
ADD COLUMN "planInterval" "BillingInterval",
ADD COLUMN "planPeriodStart" TIMESTAMP(3),
ADD COLUMN "planPeriodEnd" TIMESTAMP(3),
ADD COLUMN "planPaidCents" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Order" ADD COLUMN "purpose" "OrderPurpose" NOT NULL DEFAULT 'COURSE',
ADD COLUMN "orgId" TEXT,
ADD COLUMN "orgPlanId" TEXT,
ADD COLUMN "planInterval" "BillingInterval";

ALTER TABLE "Upload" ADD COLUMN "orgId" TEXT,
ADD COLUMN "storageBytes" BIGINT,
ADD COLUMN "durationSec" INTEGER,
ADD COLUMN "watchTimeSec" BIGINT;

-- CreateIndex
CREATE UNIQUE INDEX "OrgPlan_code_key" ON "OrgPlan"("code");
CREATE INDEX "OrgPlan_orgId_idx" ON "OrgPlan"("orgId");
-- At most one Free (fallback) plan.
CREATE UNIQUE INDEX "OrgPlan_single_free_key" ON "OrgPlan"("isFree") WHERE "isFree";
CREATE INDEX "Organization_planId_planPeriodEnd_idx" ON "Organization"("planId", "planPeriodEnd");
CREATE INDEX "Order_orgId_purpose_idx" ON "Order"("orgId", "purpose");
CREATE INDEX "Upload_orgId_status_idx" ON "Upload"("orgId", "status");
-- Storage usage counts a video only while a live lesson still references it.
CREATE INDEX "Lesson_cfVideoUid_idx" ON "Lesson"("cfVideoUid");

-- AddForeignKey
ALTER TABLE "OrgPlan" ADD CONSTRAINT "OrgPlan_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_planId_fkey" FOREIGN KEY ("planId") REFERENCES "OrgPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Order" ADD CONSTRAINT "Order_orgPlanId_fkey" FOREIGN KEY ("orgPlanId") REFERENCES "OrgPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Default catalogue (AUD cents). Limits are sized so a plan's worst-case video
-- cost (premium encoding ~US$0.05/min, storage ~US$0.02/GB-month, delivery
-- ~US$0.01-0.03/GB) stays well under its price. Every value is editable in
-- Admin → Plans.
INSERT INTO "OrgPlan" ("id", "code", "name", "description", "isFree", "sortOrder",
  "monthlyPriceCents", "yearlyPriceCents", "seatLimit", "courseLimit", "courseMinutesLimit",
  "staffLimit", "storageGbLimit", "streamingGbMonthly", "uploadMinutesMonthly", "customCertificates", "updatedAt")
VALUES
  ('plan_free', 'free', 'Free', 'Get started with your team.', true, 0,
    0, NULL, 15, 3, 60, 5, 3, 20, 60, false, CURRENT_TIMESTAMP),
  ('plan_standard', 'standard', 'Standard', 'For growing teams.', false, 1,
    9900, 99000, 50, 15, 1200, 5, 50, 300, 300, true, CURRENT_TIMESTAMP),
  ('plan_premium', 'premium', 'Premium', 'For large organizations.', false, 2,
    24900, 249000, 200, 50, 6000, 5, 250, 1000, 1000, true, CURRENT_TIMESTAMP);

-- Existing orgs: a private custom plan with exactly their current limits
-- (video GB/upload limits unlimited, as before), price 0 = not purchasable,
-- no expiry. Admins can edit it or assign another plan.
INSERT INTO "OrgPlan" ("id", "code", "name", "description", "orgId", "sortOrder",
  "monthlyPriceCents", "seatLimit", "courseLimit", "courseMinutesLimit", "staffLimit",
  "customCertificates", "active", "updatedAt")
SELECT 'plan_legacy_' || o."id",
       -- Fit the admin form (code ≤ 80, name ≤ 60); the id suffix keeps codes unique.
       left('legacy-' || o."slug", 55) || '-' || right(o."id", 24),
       left(o."name", 51) || ' (custom)',
       'Limits this organization had before plans.', o."id", 100,
       -- An org with uploads switched off gets courseLimit 0, because a plan
       -- turns uploads on whenever its course limit is above 0.
       0, o."seatCount", CASE WHEN o."courseUploadEnabled" THEN o."courseLimit" ELSE 0 END, o."courseMinutesLimit", 5,
       o."customCertificatesEnabled", true, CURRENT_TIMESTAMP
  FROM "Organization" o;
UPDATE "Organization" SET "planId" = 'plan_legacy_' || "id", "planChangedAt" = CURRENT_TIMESTAMP;
ALTER TABLE "Organization" ALTER COLUMN "planId" SET DEFAULT 'plan_free';
ALTER TABLE "Organization" ALTER COLUMN "planId" SET NOT NULL;

-- Attribute existing videos to the org that owns their course (a revision
-- course has no ownerOrgId of its own — use its live original's).
UPDATE "Upload" u
   SET "orgId" = COALESCE(c."ownerOrgId", rc."ownerOrgId")
  FROM "Course" c
  LEFT JOIN "Course" rc ON rc."id" = c."revisionOfId"
 WHERE u."courseId" = c."id"
   AND COALESCE(c."ownerOrgId", rc."ownerOrgId") IS NOT NULL;
