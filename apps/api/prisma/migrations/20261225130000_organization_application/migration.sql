-- AlterEnum
ALTER TYPE "NotificationEvent" ADD VALUE 'ORG_APPLICATION_SUBMITTED';

-- CreateTable
CREATE TABLE "OrganizationApplication" (
    "id" TEXT NOT NULL,
    "orgName" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "seatCount" INTEGER NOT NULL,
    "status" "InstructorStatus" NOT NULL DEFAULT 'PENDING',
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "note" TEXT,

    CONSTRAINT "OrganizationApplication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrganizationApplication_status_idx" ON "OrganizationApplication"("status");
CREATE INDEX "OrganizationApplication_email_idx" ON "OrganizationApplication"("email");
