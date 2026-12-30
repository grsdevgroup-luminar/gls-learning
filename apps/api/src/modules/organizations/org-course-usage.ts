import { Prisma } from "@prisma/client";
import type { Db } from "../../common/types";

export interface OrgCourseUsage {
  courses: number;
  publishedCourses: number;
  seconds: number;
}

const EMPTY: OrgCourseUsage = { courses: 0, publishedCourses: 0, seconds: 0 };

/** Org-authored course count + total lesson seconds (non-archived lessons and
 *  sections). Revision copies are excluded — they replace their original on
 *  approval, so counting both would double-charge the org. A video lesson
 *  counts at least the video's real length (Upload.durationSec from Bunny),
 *  so an under-declared Lesson.durationSec can't dodge the minutes limit. */
export async function orgCourseUsage(
  prisma: Db,
  orgIds: string[],
): Promise<Map<string, OrgCourseUsage>> {
  const out = new Map<string, OrgCourseUsage>(orgIds.map((id) => [id, { ...EMPTY }]));
  if (orgIds.length === 0) return out;
  const rows = await prisma.$queryRaw<
    { orgId: string; courses: number; publishedCourses: number; seconds: number }[]
  >(Prisma.sql`
    SELECT c."ownerOrgId" AS "orgId",
           COUNT(DISTINCT c.id)::int AS "courses",
           COUNT(DISTINCT c.id) FILTER (WHERE c.status = 'PUBLISHED')::int AS "publishedCourses",
           COALESCE(SUM(GREATEST(l."durationSec", COALESCE(u."durationSec", 0))), 0)::int AS "seconds"
      FROM "Course" c
      LEFT JOIN "Section" s ON s."courseId" = c.id AND s."archivedAt" IS NULL
      LEFT JOIN "Lesson" l ON l."sectionId" = s.id AND l."archivedAt" IS NULL AND l."type" = 'VIDEO'
      LEFT JOIN "Upload" u ON u."cloudflareUid" = l."cfVideoUid"
     WHERE c."ownerOrgId" IN (${Prisma.join(orgIds)}) AND c."revisionOfId" IS NULL
     GROUP BY c."ownerOrgId"`);
  for (const row of rows) out.set(row.orgId, row);
  return out;
}

/** Total video-lesson seconds of one course (non-archived lessons and
 *  sections), counted the same way as orgCourseUsage. Articles and quizzes
 *  don't count toward the plan's course video minutes. */
export async function courseSeconds(prisma: Db, courseId: string): Promise<number> {
  const [row] = await prisma.$queryRaw<{ seconds: number }[]>(Prisma.sql`
    SELECT COALESCE(SUM(GREATEST(l."durationSec", COALESCE(u."durationSec", 0))), 0)::int AS "seconds"
      FROM "Lesson" l
      JOIN "Section" s ON s.id = l."sectionId" AND s."archivedAt" IS NULL
      LEFT JOIN "Upload" u ON u."cloudflareUid" = l."cfVideoUid"
     WHERE s."courseId" = ${courseId} AND l."archivedAt" IS NULL AND l."type" = 'VIDEO'`);
  return row?.seconds ?? 0;
}
