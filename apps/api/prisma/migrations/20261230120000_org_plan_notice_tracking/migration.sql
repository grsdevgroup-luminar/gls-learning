-- The period end each expiry notice was last sent for, so a late or repeated
-- daily run sends every notice exactly once per period.
ALTER TABLE "Organization" ADD COLUMN "planEndingNoticeFor" TIMESTAMP(3),
ADD COLUMN "planEndedNoticeFor" TIMESTAMP(3);
