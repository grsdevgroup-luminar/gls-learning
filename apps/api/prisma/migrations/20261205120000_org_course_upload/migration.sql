-- Platform admins can let an organization author its own courses, capped by
-- course count and total lesson minutes.
ALTER TABLE "Organization"
  ADD COLUMN "courseUploadEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "courseLimit" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "courseMinutesLimit" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Course" ADD COLUMN "ownerOrgId" TEXT;
CREATE INDEX "Course_ownerOrgId_idx" ON "Course"("ownerOrgId");
ALTER TABLE "Course" ADD CONSTRAINT "Course_ownerOrgId_fkey"
  FOREIGN KEY ("ownerOrgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
