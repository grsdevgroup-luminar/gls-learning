import { Prisma } from "@prisma/client";
import type { PrismaService } from "../../prisma/prisma.service";

export interface OrgCourseUsage {
  courses: number;
  publishedCourses: number;
  seconds: number;
}

const EMPTY: OrgCourseUsage = { courses: 0, publishedCourses: 0, seconds: 0 };

/** Org-authored course count + total lesson seconds (non-archived lessons and
 *  sections). Revision copies are excluded — they replace their original on
 *  approval, so counting both would double-charge the org. */
export async function orgCourseUsage(
  prisma: PrismaService,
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
           COALESCE(SUM(l."durationSec"), 0)::int AS "seconds"
      FROM "Course" c
      LEFT JOIN "Section" s ON s."courseId" = c.id AND s."archivedAt" IS NULL
      LEFT JOIN "Lesson" l ON l."sectionId" = s.id AND l."archivedAt" IS NULL
     WHERE c."ownerOrgId" IN (${Prisma.join(orgIds)}) AND c."revisionOfId" IS NULL
     GROUP BY c."ownerOrgId"`);
  for (const row of rows) out.set(row.orgId, row);
  return out;
}

/** Total lesson seconds of one course (non-archived lessons and sections). */
export async function courseSeconds(prisma: PrismaService, courseId: string): Promise<number> {
  const agg = await prisma.lesson.aggregate({
    _sum: { durationSec: true },
    where: { archivedAt: null, section: { archivedAt: null, courseId } },
  });
  return agg._sum.durationSec ?? 0;
}
