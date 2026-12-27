-- Requested seat count (from the application) and the owner's custom plan request.
ALTER TABLE "Organization" ADD COLUMN "requestedSeats" INTEGER,
ADD COLUMN "customPlanRequestedAt" TIMESTAMP(3),
ADD COLUMN "customPlanRequestNote" TEXT;

ALTER TYPE "NotificationEvent" ADD VALUE 'ORG_CUSTOM_PLAN_REQUESTED';
ALTER TYPE "NotificationEvent" ADD VALUE 'ORG_CUSTOM_PLAN_READY';
