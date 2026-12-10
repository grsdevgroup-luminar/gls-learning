-- Course type for legacy certificates, e.g. "Lead Auditor", "Internal Auditor",
-- "1-Day Awareness Training", or a custom type entered by an admin.
ALTER TABLE "LegacyCertificate" ADD COLUMN "courseType" TEXT;

-- Until now every legacy certificate with a standard was shown as "Lead Auditor",
-- and most are. Keep that for them; certificates with their own course name
-- (e.g. first aid) stay without a type. Admins correct the rest by hand.
UPDATE "LegacyCertificate" SET "courseType" = 'Lead Auditor'
WHERE "standard" IS NOT NULL AND "courseName" IS NULL;
