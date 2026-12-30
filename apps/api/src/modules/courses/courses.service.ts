import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  isLessonSequentiallyAccessible,
  type CourseDetailDto,
  type CourseListQuery,
  type CourseSummaryDto,
  type HomeCoursesDto,
  type Paginated,
  LEARNING_CATEGORIES,
  parseHomeCourses,
  compactCourseSearchQuery,
} from "@grslearning/shared";
import { toCourseDetail, toCourseSummary } from "./course.mapper";
import { CoursesRepository } from "./courses.repository";
import type { RequestUser } from "../../common/decorators/decorators";
import { EnrollmentService } from "../enrollment/enrollment.service";
import { STORAGE_DRIVER } from "../storage/storage.constants";
import type { StorageDriver } from "../storage/storage.driver";
import { signCourseResourceUrls } from "../storage/sign-resources";
import { CategoriesService } from "../categories/categories.service";

function slugCandidates(input: string): string[] {
  let normalized = input.trim().toLowerCase();
  try {
    normalized = decodeURIComponent(normalized);
  } catch {
    // Keep the original value if a malformed encoded slug reaches the API.
  }

  return [...new Set([normalized, normalized.replace(/-and-/g, "-")])];
}

@Injectable()
export class CoursesService {
  constructor(
    private readonly repo: CoursesRepository,
    private readonly enrollment: EnrollmentService,
    private readonly categoriesRepo: CategoriesService,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
  ) {}

  private orderBy(
    sort: CourseListQuery["sort"],
  ): Prisma.CourseOrderByWithRelationInput {
    switch (sort) {
      case "newest":
        return { publishedAt: "desc" };
      case "rating":
        return { ratingAvg: "desc" };
      case "price_asc":
        return { basePriceCents: "asc" };
      case "price_desc":
        return { basePriceCents: "desc" };
      case "popular":
      default:
        return { studentCount: "desc" };
    }
  }

  async list(query: CourseListQuery, user?: RequestUser): Promise<Paginated<CourseSummaryDto>> {
    // Public callers see public courses, members also see their assigned private courses, and admins can manage all published courses.
    const visibilityFilter: Prisma.CourseWhereInput = !user
      ? { visibility: "PUBLIC" }
      : user.role === "ADMIN"
        ? {}
        : {
            AND: [
              {
                OR: [
                  { visibility: "PUBLIC" },
                  {
                    visibility: "PRIVATE",
                    OR: [
                      {
                        orgAssignments: {
                          some: {
                            org: {
                              members: { some: { userId: user.id, removedAt: null } },
                              OR: [
                                { status: { not: "SUSPENDED" } },
                                { accessLocksAt: null },
                                { accessLocksAt: { gt: new Date() } },
                              ],
                            },
                          },
                        },
                      },
                      {
                        deliveryPartnerAssignments: {
                          some: {
                            partner: { status: "APPROVED" },
                            members: { some: { userId: user.id, removedAt: null } },
                          },
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          };
    const where: Prisma.CourseWhereInput = {
      status: "PUBLISHED",
      archivedAt: null,
      ...visibilityFilter,
    };
    if (query.visibility) where.visibility = query.visibility;
    if (query.category) {
      where.category = Array.isArray(query.category)
        ? { in: query.category }
        : query.category;
    }
    if (query.level) where.level = query.level;
    if (query.instructorId) where.instructorId = query.instructorId;
    if (query.minPriceCents !== undefined || query.maxPriceCents !== undefined) {
      where.basePriceCents = {
        ...(query.minPriceCents !== undefined && { gte: query.minPriceCents }),
        ...(query.maxPriceCents !== undefined && { lte: query.maxPriceCents }),
      };
    }
    if (query.minRating !== undefined) where.ratingAvg = { gte: query.minRating };
    if (query.q) {
      const search = query.q.trim();
      const compactSearch = compactCourseSearchQuery(search);
      const spacedCategoryMatches = LEARNING_CATEGORIES.filter(
        (category) => compactCourseSearchQuery(category) === compactSearch,
      );
      const searchTerms = [search, ...spacedCategoryMatches];

      // Include the canonical spaced category when a compact term such as
      // "webdevelopment" is searched, so that courses in the "Web Development"
      // category are returned even though their category field is not a direct
      // match for the compact term. Keep any explicit category filter above;
      // replacing it here would silently discard the user's selection.
      const textMatches = searchTerms.flatMap((term) => [
        { title: { contains: term, mode: "insensitive" as const } },
        { category: { contains: term, mode: "insensitive" as const } },
        { isoStandard: { contains: term, mode: "insensitive" as const } },
      ]);

      // Prisma's `contains` cannot ignore separators inside a field. Restrict
      // the normal filtered query to ids found by the database's normalized
      // title/category expression so compact searches also work.
      const compactMatches = await this.repo.findIdsByCompactSearch(
        search,
        user?.id,
        user?.role === "ADMIN",
      );
      const compactMatchIds = compactMatches.map(({ id }) => id);

      // Keep both paths under the same OR: a compact title such as
      // `learncloudcomputing` must not be found by the normalized lookup and
      // then rejected because it does not also contain the unspaced string.
      where.OR = [
        ...textMatches,
        ...(compactMatchIds.length > 0 ? [{ id: { in: compactMatchIds } }] : []),
      ];
    }

    const [rows, total] = await this.repo.listAndCount(
      where,
      this.orderBy(query.sort),
      (query.page - 1) * query.pageSize,
      query.pageSize,
    );

    return {
      items: rows.map(toCourseSummary),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  async categories(): Promise<string[]> {
    return this.categoriesRepo.activeNames();
  }

  async recommendedFor(userId: string, categories: string[], keywords: string[] = [], limit = 8) {
    if (categories.length === 0) return [];
    const rows = await this.repo.findRecommendedForStudent(
      userId,
      categories,
      keywords,
      Math.min(Math.max(limit, 1), 24),
    );
    return rows.map(toCourseSummary);
  }

  /**
   * Admin-picked home page courses, in the chosen order. Picks that are no
   * longer published and public are skipped; a section with no usable picks
   * returns null so the home page falls back to its automatic list.
   */
  async homeCourses(): Promise<HomeCoursesDto> {
    const picks = parseHomeCourses((await this.repo.findHomeCoursePicks())?.homeCourses);
    const ids = [...new Set([...picks.top, ...picks.popular])];
    if (ids.length === 0) return { top: null, popular: null };
    const rows = await this.repo.findPublicCourseSummariesByIds(ids);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const section = (list: string[]) => {
      const courses = list.flatMap((id) => {
        const row = byId.get(id);
        return row ? [toCourseSummary(row)] : [];
      });
      return courses.length > 0 ? courses : null;
    };
    return { top: section(picks.top), popular: section(picks.popular) };
  }

  async bestsellers(limit = 4): Promise<CourseSummaryDto[]> {
    const since = new Date();
    since.setDate(since.getDate() - 90);

    const enrollmentCounts = await this.repo.findRecentBestsellerEnrollmentCounts(since);
    const rankedIds = enrollmentCounts
      .sort((a, b) => b._count._all - a._count._all)
      .slice(0, limit)
      .map((row) => row.courseId);
    if (rankedIds.length === 0) return [];

    const rows = await this.repo.findPublicCourseSummariesByIds(rankedIds);
    const rank = new Map(rankedIds.map((id, index) => [id, index]));
    return rows
      .sort((a, b) => (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER))
      .map((row) => ({ ...toCourseSummary(row), bestseller: true }));
  }
  async bySlug(slug: string, user?: RequestUser): Promise<CourseDetailDto> {
    const rows = await Promise.all(
      slugCandidates(slug).map((candidate) => this.repo.findBySlug(candidate)),
    );
    const row = rows.find((candidate) => candidate !== null);
    if (!row) throw new NotFoundException("Course not found");
    if (row.status !== "PUBLISHED" && user?.role !== "ADMIN")
      throw new NotFoundException("Course not found");
    if (user?.role === "ORG_ADMIN") {
      await this.enrollment.assertOrgAdminCourseNotSuspended(user.id, row.id);
    }
    const isInstructorOwner = !!user && user.id === row.instructor.id;
    const canManageCourse = user?.role === "ADMIN" || isInstructorOwner;
    const orgIds = row.orgAssignments.map((assignment) => assignment.orgId);
    const isOrgMember = user
      ? await this.enrollment.isOrgMemberOfAny(orgIds, user.id)
      : false;
    const isPartnerMember = user && !canManageCourse
      ? await this.enrollment.isPartnerMemberOfCourse(row.id, user.id)
      : false;
    const isAlreadyEnrolled = user && !canManageCourse
      ? await this.enrollment.hasActiveEnrollment(user.id, row.id)
      : false;
    if (row.archivedAt && !canManageCourse && !isAlreadyEnrolled)
      throw new NotFoundException("Course not found");
    if (row.visibility === "PRIVATE" && user?.role !== "ADMIN" && !isInstructorOwner) {
      // Delivery-partner course assignment is the other path to a PRIVATE
      // course (see DELIVERY_PARTNER_MEMBER_FLOW_PLAN.md §6.3) — same as
      // enrollFree/assertLessonAccessible already check.
      // Existing learners retain course-page access after an admin makes the
      // course private. This does not grant new enrollments or catalog access.
      if (!isOrgMember && !isPartnerMember && !isAlreadyEnrolled)
        throw new NotFoundException("Course not found");
    }
    // A learner whose seat is paused (more learners than the plan's seats) still
    // sees the course page but isn't offered enrollment.
    // An org course beyond its org's plan course limit is on hold: no new enrollments.
    const canEnrollForOrganization =
      isOrgMember &&
      !!user &&
      (await this.enrollment.hasOrgSeatInAny(orgIds, user.id)) &&
      !(await this.enrollment.isCourseOnHold(row.id, row.ownerOrgId ?? null));
    const detail = toCourseDetail(row, {
      canEnrollForOrganization,
      includeLessonResources: canManageCourse,
      includeCourseResources: canManageCourse || isAlreadyEnrolled,
    });
    // Public catalog callers do not receive attachment or resource-link URLs.
    return signCourseResourceUrls(detail, this.storage);
  }

  /** Enrolled learner view. Resource links are returned only for lessons the
   * learner has reached; the actual lesson body/video is still protected by
   * the playback and quiz endpoints. */
  async learning(user: RequestUser, courseId: string): Promise<CourseDetailDto> {
    if (user.role === "ORG_ADMIN") {
      await this.enrollment.assertOrgAdminCourseNotSuspended(user.id, courseId);
    }
    const userId = user.id;
    const progressionIds = await this.enrollment.progressionLessonIds(userId, courseId);
    if (await this.enrollment.isCourseAccessRevoked(userId, courseId)) {
      throw new ForbiddenException("Access to this course was revoked");
    }
    // A course can become complete without new progress (a quiz's pass mark
    // set to 0 after the learner submitted it); issue the certificate now.
    await this.enrollment.reconcileCompletion(userId, courseId);
    const row = await this.repo.findById(courseId);
    if (!row) throw new NotFoundException("Course not found");

    const orderedLessonIds = row.sections.flatMap((section) =>
      section.lessons.map((lesson) => lesson.id),
    );
    const accessibleLessonIds = new Set(
      orderedLessonIds.filter((lessonId) =>
        isLessonSequentiallyAccessible(orderedLessonIds, progressionIds, lessonId),
      ),
    );

    const detail = toCourseDetail(row, {
      includeLessonResources: true,
      accessibleLessonIds,
      includeCourseResources: true,
    });
    // Uploaded resources persist an object key; the URL served to the browser
    // must be a fresh short-lived signed URL, not the one captured at upload.
    return signCourseResourceUrls(detail, this.storage);
  }

  async partnerPreview(user: RequestUser, courseId: string): Promise<CourseDetailDto> {
    if (user.role !== "DELIVERY_PARTNER") throw new ForbiddenException("Delivery partner access required");
    await this.enrollment.assertPartnerCoursePreviewAccess(user.id, courseId);
    return this.organizationPreview(courseId);
  }

  /** Full course content for an authorized organization admin or partner. The caller
   * must validate its preview access first; this method only maps/signs the
   * read-only content and never reads or writes enrollment progress. */
  async organizationPreview(courseId: string): Promise<CourseDetailDto> {
    const row = await this.repo.findById(courseId);
    if (!row || row.status !== "PUBLISHED" || row.archivedAt) throw new NotFoundException("Course not found");
    const detail = toCourseDetail(row, {
      includeArticleContent: true,
      includeLessonResources: true,
      includeCourseResources: true,
    });
    return signCourseResourceUrls(detail, this.storage);
  }
}
