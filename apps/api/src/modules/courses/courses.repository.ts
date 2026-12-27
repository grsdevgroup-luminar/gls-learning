import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { COURSE_DETAIL_INCLUDE, COURSE_SUMMARY_INCLUDE } from "./course.mapper";

@Injectable()
export class CoursesRepository {
  constructor(private readonly prisma: PrismaService) {}

  listAndCount(
    where: Prisma.CourseWhereInput,
    orderBy: Prisma.CourseOrderByWithRelationInput,
    skip: number,
    take: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.course.findMany({
        where,
        include: COURSE_SUMMARY_INCLUDE,
        orderBy,
        skip,
        take,
      }),
      this.prisma.course.count({ where }),
    ]);
  }

  /** Find published catalog-visible course ids using a separator-insensitive title/category match.
   * This makes searches such as `react18mastery` match "React 18 Mastery". */
  findIdsByCompactSearch(keyword: string, userId?: string, includeAllPrivate = false) {
    return this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT "id"
      FROM "Course"
      WHERE "status" = 'PUBLISHED'
        AND "archivedAt" IS NULL
                AND (
          "visibility" = 'PUBLIC'
          OR (
            ${includeAllPrivate}
            AND "visibility" = 'PRIVATE'
          )
          OR (
            ${userId ?? ""} <> ''
            AND (
              EXISTS (
                SELECT 1 FROM "CourseOrgAssignment" coa
                JOIN "OrgMember" om ON om."orgId" = coa."orgId"
                WHERE coa."courseId" = "Course"."id"
                  AND om."userId" = ${userId ?? ""}
                  AND om."removedAt" IS NULL
              )
              OR EXISTS (
                SELECT 1 FROM "DeliveryPartnerCourseAssignment" dca
                JOIN "DeliveryPartnerMember" dpm ON dpm."courseAssignmentId" = dca."id"
                JOIN "DeliveryPartner" dp ON dp."id" = dca."partnerId"
                WHERE dca."courseId" = "Course"."id"
                  AND dpm."userId" = ${userId ?? ""}
                  AND dpm."removedAt" IS NULL
                  AND dp."status" = 'APPROVED'
              )
            )
          )
        )
        AND regexp_replace(
          lower(concat_ws(' ', "title", "category")),
          '[^[:alnum:]]', '', 'g'
        ) LIKE '%' || regexp_replace(lower(${keyword}), '[^[:alnum:]]', '', 'g') || '%'
    `);
  }

  findDistinctCategories() {
    return this.prisma.course.findMany({
      where: { status: "PUBLISHED", archivedAt: null },
      distinct: ["category"],
      select: { category: true },
      orderBy: { category: "asc" },
    });
  }

  findRecommendedForStudent(userId: string, categories: string[], keywords: string[], take: number) {
    const normalizedKeywords = keywords.map((keyword) => keyword.trim()).filter(Boolean);
    const keywordMatches = normalizedKeywords.flatMap((keyword) => [
      { title: { contains: keyword, mode: "insensitive" as const } },
      { subtitle: { contains: keyword, mode: "insensitive" as const } },
      { description: { contains: keyword, mode: "insensitive" as const } },
    ]);
    return this.prisma.course.findMany({
      where: {
        status: "PUBLISHED",
        archivedAt: null,
        visibility: "PUBLIC",
        category: { in: categories },
        ...(keywordMatches.length > 0 ? { OR: keywordMatches } : {}),
        enrollments: { none: { userId } },
      },
      include: COURSE_SUMMARY_INCLUDE,
      orderBy: [{ bestseller: "desc" }, { studentCount: "desc" }, { ratingAvg: "desc" }],
      take,
    });
  }

  findRecentBestsellerEnrollmentCounts(since: Date) {
    return this.prisma.enrollment.groupBy({
      by: ["courseId"],
      where: {
        enrolledAt: { gte: since },
        status: { in: ["IN_PROGRESS", "COMPLETED"] },
        course: {
          status: "PUBLISHED",
          archivedAt: null,
          visibility: "PUBLIC",
          ratingAvg: { gte: 4.3 },
          reviewCount: { gte: 10 },
        },
      },
      _count: { _all: true },
    });
  }

  findHomeCoursePicks() {
    return this.prisma.platformSettings.findUnique({
      where: { id: "singleton" },
      select: { homeCourses: true },
    });
  }

  findPublicCourseSummariesByIds(ids: string[]) {
    return this.prisma.course.findMany({
      where: {
        id: { in: ids },
        status: "PUBLISHED",
        archivedAt: null,
        visibility: "PUBLIC",
      },
      include: COURSE_SUMMARY_INCLUDE,
    });
  }
  findBySlug(slug: string) {
    return this.prisma.course.findUnique({
      where: { slug },
      include: COURSE_DETAIL_INCLUDE,
    });
  }

  findById(id: string) {
    return this.prisma.course.findUnique({
      where: { id },
      include: COURSE_DETAIL_INCLUDE,
    });
  }
}
