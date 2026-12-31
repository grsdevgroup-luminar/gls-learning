-- In-person certificates for people without a student account.
-- Additive: existing rows keep their enrollment and are not changed.
ALTER TABLE "Certificate" ALTER COLUMN "enrollmentId" DROP NOT NULL,
ADD COLUMN "courseId" TEXT,
ADD COLUMN "learnerEmail" TEXT,
ADD COLUMN "soldPriceCents" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Certificate_learnerEmail_courseId_key" ON "Certificate"("learnerEmail", "courseId");

-- CreateIndex
CREATE INDEX "Certificate_courseId_idx" ON "Certificate"("courseId");

-- AddForeignKey
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Every certificate belongs to an enrollment or directly to a course.
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_enrollment_or_course" CHECK ("enrollmentId" IS NOT NULL OR "courseId" IS NOT NULL);
