-- AlterEnum
ALTER TYPE "OrgMemberRole" ADD VALUE 'STAFF';

-- AlterTable
ALTER TABLE "OrgMember" ADD COLUMN "title" TEXT;
ALTER TABLE "OrgInvitation" ADD COLUMN "title" TEXT;
