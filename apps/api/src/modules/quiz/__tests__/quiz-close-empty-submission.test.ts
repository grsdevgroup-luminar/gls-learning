import { describe, expect, it, vi } from "vitest";
import type { RequestUser } from "../../../common/decorators/decorators";
import type { EnrollmentService } from "../../enrollment/enrollment.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import { QuizService } from "../quiz.service";
import type { QuizRepository } from "../quiz.repository";

const reviewer: RequestUser = { id: "instructor_1", email: "i@example.com", role: "INSTRUCTOR", mustChangePassword: false };

function setup(row: Record<string, unknown>, passScore = 70) {
  const repo = {
    withLockedAttempt: vi.fn((_id, work) => work({})),
    findQuizSubmission: vi.fn().mockResolvedValue(row),
    findCourseReviewerContext: vi.fn().mockResolvedValue({ id: "course_1", instructorId: reviewer.id }),
    findLessonContext: vi.fn().mockResolvedValue({ quiz: { passScore } }),
    finalizeAttempt: vi.fn().mockResolvedValue(undefined),
  };
  const enrollment = { markLessonComplete: vi.fn().mockResolvedValue(undefined) };
  const notifications = {
    notify: vi.fn().mockResolvedValue(undefined),
    notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined),
  };
  const service = new QuizService(repo as unknown as QuizRepository, enrollment as unknown as EnrollmentService, notifications as unknown as NotificationsService);
  vi.spyOn(service, "getSubmission").mockResolvedValue({} as never);
  return { service, repo, enrollment, notifications };
}

const emptyPending = {
  lessonId: "lesson_1",
  userId: "student_1",
  earnedMarks: 2,
  totalMarks: 10,
  reviewStatus: "PENDING_REVIEW",
  lesson: { title: "Exercise 2", section: { course: { id: "course_1", title: "ISO", slug: "iso" } } },
  writtenAnswers: [],
};

describe("QuizService.closeEmptySubmission", () => {
  it("closes a pending submission with no answers and asks the student to retake", async () => {
    const { service, repo, enrollment, notifications } = setup(emptyPending);
    await service.closeEmptySubmission(reviewer, "attempt_1");
    expect(repo.finalizeAttempt).toHaveBeenCalledWith("attempt_1", 20, false, 2, 10, {});
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ userId: "student_1", title: "Please retake your quiz" }), {});
    expect(enrollment.markLessonComplete).not.toHaveBeenCalled();
  });

  it("completes the lesson when the quiz has no pass mark", async () => {
    const { service, repo, enrollment } = setup(emptyPending, 0);
    await service.closeEmptySubmission(reviewer, "attempt_1");
    expect(repo.finalizeAttempt).toHaveBeenCalledWith("attempt_1", 20, true, 2, 10, {});
    expect(enrollment.markLessonComplete).toHaveBeenCalledWith("student_1", "course_1", "lesson_1");
  });

  it("refuses submissions that still have answers or were already reviewed", async () => {
    const withAnswers = setup({ ...emptyPending, writtenAnswers: [{ id: "a1", score: null }] });
    await expect(withAnswers.service.closeEmptySubmission(reviewer, "attempt_1")).rejects.toThrow("still has answers");
    const graded = setup({ ...emptyPending, reviewStatus: "GRADED" });
    await expect(graded.service.closeEmptySubmission(reviewer, "attempt_1")).rejects.toThrow("already been reviewed");
    expect(withAnswers.repo.finalizeAttempt).not.toHaveBeenCalled();
    expect(graded.repo.finalizeAttempt).not.toHaveBeenCalled();
  });
});
