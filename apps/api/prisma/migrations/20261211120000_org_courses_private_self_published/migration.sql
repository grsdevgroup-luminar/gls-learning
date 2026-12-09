-- Organization-authored courses are always private to their organization,
-- and a published one is always assigned to it (its admin's course list and
-- its learners). Bring existing org courses in line with that rule.

UPDATE "Course"
SET "visibility" = 'PRIVATE'
WHERE "ownerOrgId" IS NOT NULL AND "visibility" <> 'PRIVATE';

INSERT INTO "CourseOrgAssignment" ("id", "courseId", "orgId", "createdAt")
SELECT gen_random_uuid()::text, c."id", c."ownerOrgId", NOW()
FROM "Course" c
WHERE c."ownerOrgId" IS NOT NULL
  AND c."status" = 'PUBLISHED'
  AND c."revisionOfId" IS NULL
ON CONFLICT ("courseId", "orgId") DO NOTHING;

-- An org course must never be shared with a different organization.
DELETE FROM "CourseOrgAssignment" a
USING "Course" c
WHERE a."courseId" = c."id"
  AND c."ownerOrgId" IS NOT NULL
  AND a."orgId" <> c."ownerOrgId";

-- Notify platform admins and the org's members when an org course is published.
ALTER TYPE "NotificationEvent" ADD VALUE 'ORG_COURSE_PUBLISHED';
