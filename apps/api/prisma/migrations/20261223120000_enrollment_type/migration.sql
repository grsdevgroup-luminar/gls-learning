-- CreateEnum
CREATE TYPE "EnrollmentType" AS ENUM ('ONLINE', 'IN_PERSON');

-- AlterTable
ALTER TABLE "Enrollment" ADD COLUMN "type" "EnrollmentType" NOT NULL DEFAULT 'ONLINE';
ALTER TABLE "Enrollment" ADD COLUMN "soldPriceCents" INTEGER;
