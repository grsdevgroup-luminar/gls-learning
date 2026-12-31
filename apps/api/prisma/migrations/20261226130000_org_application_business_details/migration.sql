-- AlterTable
ALTER TABLE "OrganizationApplication" ADD COLUMN "businessNumber" TEXT NOT NULL DEFAULT '',
ADD COLUMN "customFields" JSONB NOT NULL DEFAULT '[]';
