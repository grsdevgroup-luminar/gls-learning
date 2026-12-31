import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { RequestUser } from "../../../common/decorators/decorators";
import type { CategoriesService } from "../../categories/categories.service";
import type { MediaService } from "../../media/media.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import type { StorageDriver } from "../../storage/storage.driver";
import type { PrismaService } from "../../../prisma/prisma.service";
import { AuthoringService } from "../authoring.service";
import type { AuthoringRepository } from "../authoring.repository";

const orgAdmin: RequestUser = { id: "oa_1", email: "o@x.com", role: "ORG_ADMIN" };
const org = { id: "org_1", status: "ACTIVE", accessLocksAt: null, courseLimit: 2, courseMinutesLimit: 60 };
const input = { title: "Safety 101", category: "Dev" } as never;

function makeService({ enabled = true, courses = 0, seconds = 0, orgRow = org as object } = {}) {
  const repo = {
    findCourseByInstructorAndTitle: vi.fn().mockResolvedValue(null),
    findCourseBySlug: vi.fn().mockResolvedValue(null),
    findSectionCourseId: vi.fn().mockResolvedValue({ courseId: "c_1" }),
    createCourse: vi.fn().mockResolvedValue({ id: "c_1" }),
    findCourseDetailOrThrow: vi.fn().mockRejectedValue(new Error("detail")),
    findCourseInstructor: vi.fn().mockResolvedValue({ instructorId: "oa_1", category: "Dev", status: "DRAFT", revisionOfId: null }),
  } as unknown as AuthoringRepository;
  const prisma = {
    orgMember: { findFirst: vi.fn().mockResolvedValue(enabled ? { org: orgRow } : null) },
    course: { findUnique: vi.fn().mockResolvedValue({ revisionOfId: null }) },
    $queryRaw: vi.fn().mockResolvedValue([{ orgId: "org_1", courses, publishedCourses: 0, seconds }]),
  } as unknown as PrismaService;
  // Org-locked course create runs in a transaction on the same client.
  (prisma as unknown as { $transaction: unknown }).$transaction = vi.fn((fn: (tx: unknown) => unknown) => fn(prisma));
  const categories = { ensureForAuthor: vi.fn().mockResolvedValue("Dev"), assertActive: vi.fn() } as unknown as CategoriesService;
  const service = new AuthoringService(
    repo, prisma, {} as StorageDriver, categories, {} as MediaService, {} as NotificationsService,
  );
  return { service, repo };
}

describe("org course authoring quota", () => {
  it("blocks orgs without course upload enabled", async () => {
    await expect(makeService({ enabled: false }).service.create(orgAdmin, input)).rejects.toThrow(ForbiddenException);
  });

  it("blocks creating past the course limit", async () => {
    await expect(makeService({ courses: 2 }).service.create(orgAdmin, input)).rejects.toThrow(BadRequestException);
  });

  it("creates the course owned by the org when under the limit", async () => {
    const { service, repo } = makeService({ courses: 1 });
    await expect(service.create(orgAdmin, input)).rejects.toThrow("detail");
    expect(vi.mocked(repo.createCourse).mock.calls[0][0]).toMatchObject({ ownerOrg: { connect: { id: "org_1" } } });
  });

  it("blocks submitting for review over the minutes limit", async () => {
    const { service } = makeService({ seconds: 61 * 60 });
    await expect(service.validateStatus(orgAdmin, "c_1", { status: "REVIEW" })).rejects.toThrow(/video minutes/);
  });

  it("counts only video lessons toward the video minutes limit", async () => {
    const { service } = makeService({ seconds: 60 * 60 });
    const lesson = (type: string) => ({ title: "Lesson", type, durationSec: 300 }) as never;
    // Already at the limit: a 5-minute video is refused…
    await expect(service.addLesson(orgAdmin, "s_1", lesson("VIDEO"))).rejects.toThrow(/video minutes/);
    // …but a 5-minute article never hits the minutes check.
    await expect(service.addLesson(orgAdmin, "s_1", lesson("ARTICLE"))).rejects.not.toThrow(/video minutes/);
  });

  it("blocks new courses while the organization is suspended (grace period)", async () => {
    const suspended = { ...org, status: "SUSPENDED", accessLocksAt: new Date(Date.now() + 86_400_000) };
    const { service, repo } = makeService({ orgRow: suspended });
    await expect(service.create(orgAdmin, input)).rejects.toThrow(/suspended/);
    expect(repo.createCourse).not.toHaveBeenCalled();
  });
});
