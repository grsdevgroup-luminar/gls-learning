-- Legacy certificates beyond ISO Lead Auditor (e.g. first aid): a printed
-- course name and an expiry date; Unique ID, standard and course number become
-- optional. Existing rows keep their values.
ALTER TABLE "LegacyCertificate" ADD COLUMN "courseName" TEXT,
  ADD COLUMN "expiresAt" DATE,
  ALTER COLUMN "uniqueId" DROP NOT NULL,
  ALTER COLUMN "standard" DROP NOT NULL,
  ALTER COLUMN "courseNumber" DROP NOT NULL;
