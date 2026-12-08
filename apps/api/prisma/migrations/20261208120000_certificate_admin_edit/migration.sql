-- Admin edit/revoke for platform-issued certificates. All nullable: existing
-- certificates keep using their enrollment's dates and stay valid.
ALTER TABLE "Certificate" ADD COLUMN "courseStartDate" TIMESTAMP(3);
ALTER TABLE "Certificate" ADD COLUMN "courseEndDate" TIMESTAMP(3);
ALTER TABLE "Certificate" ADD COLUMN "revokedAt" TIMESTAMP(3);
ALTER TABLE "Certificate" ADD COLUMN "revokedReason" TEXT;
