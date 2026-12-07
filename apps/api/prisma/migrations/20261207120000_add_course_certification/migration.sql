-- Per-course certificate line: "This Course is certified by {certifiedBy}
-- for Training of {certifiedFor}."
ALTER TABLE "Course" ADD COLUMN "certifiedBy" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Course" ADD COLUMN "certifiedFor" TEXT NOT NULL DEFAULT '';

-- Until now every certificate printed this fixed wording. Backfill existing
-- courses with it so already-issued certificates read exactly as before;
-- authors can then correct each course in the course builder.
UPDATE "Course"
SET "certifiedBy" = 'Exemplar Global',
    "certifiedFor" = 'Occupational Health & Safety Management Systems';
