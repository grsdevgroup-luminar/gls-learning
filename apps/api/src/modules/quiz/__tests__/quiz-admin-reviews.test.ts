import { describe, expect, it, vi } from "vitest";
import { QuizService } from "../quiz.service";
import type { QuizRepository } from "../quiz.repository";
import type { EnrollmentService } from "../../enrollment/enrollment.service";
import type { NotificationsService } from "../../notifications/notifications.service";

const row = (over: Record<string, unknown> = {}) => ({
  id: "att_1",
  score: 40,
  passed: false,
  reviewStatus: "PENDING_REVIEW",
  createdAt: new Date("2026-12-10T00:00:00Z"),
  user: { name: "Amal", email: "amal@demo.com" },
  lesson: { id: "les_1", title: "Final exam", section: { courseId: "c_1", course: { title: "ISO 9001" } } },
  writtenAnswers: [{ id: "a1", score: null }, { id: "a2", score: 3 }],
  ...over,
});

function setup(rows = [row()], total = 1, pending = 1) {
  const repo = {
    findAdminQuizSubmissions: vi.fn().mockResolvedValue({ rows, total }),
    countPendingQuizReviews: vi.fn().mockResolvedValue(pending),
  };
  const service = new QuizService(
    repo as unknown as QuizRepository,
    {} as EnrollmentService,
    {} as NotificationsService,
  );
  return { service, repo };
}

describe("QuizService.adminListSubmissions", () => {
  it("lists pending submissions across courses with counts and paging", async () => {
    const { service, repo } = setup([row()], 12, 7);
    const res = await service.adminListSubmissions({ status: "PENDING_REVIEW", q: "amal", page: 2, pageSize: 10 });
    expect(repo.findAdminQuizSubmissions).toHaveBeenCalledWith({
      statuses: ["PENDING_REVIEW"],
      q: "amal",
      skip: 10,
      take: 10,
    });
    expect(res).toMatchObject({ page: 2, pageSize: 10, total: 12, totalPages: 2, pendingCount: 7 });
    expect(res.items[0]).toMatchObject({
      id: "att_1",
      courseId: "c_1",
      courseTitle: "ISO 9001",
      quizTitle: "Final exam",
      writtenAnswerCount: 2,
      pendingAnswerCount: 1,
      createdAt: "2026-12-10T00:00:00.000Z",
    });
  });

  it("never asks for auto-graded attempts, even with the All filter", async () => {
    const { service, repo } = setup([], 0, 0);
    const res = await service.adminListSubmissions({ status: "ALL", page: 1, pageSize: 10 });
    expect(repo.findAdminQuizSubmissions).toHaveBeenCalledWith(
      expect.objectContaining({ statuses: ["PENDING_REVIEW", "GRADED"], q: undefined }),
    );
    expect(res.totalPages).toBe(1);
  });
});
