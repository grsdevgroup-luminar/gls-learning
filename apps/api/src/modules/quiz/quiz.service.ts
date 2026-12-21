import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  quizPassed,
  type QuizAttemptInput,
  type QuizAttemptResultDto,
  type QuizPlayDto,
  type QuizResultDto,
  type QuizSubmissionDetailDto,
  type AdminQuizSubmissionPageDto,
  type AdminQuizSubmissionQuery,
  type QuizSubmissionSummaryDto,
  type GradeWrittenAnswerInput,
} from "@grslearning/shared";
import type { RequestUser } from "../../common/decorators/decorators";
import { EnrollmentService } from "../enrollment/enrollment.service";
import { NotificationsService, type NotifyInput } from "../notifications/notifications.service";
import { QuizRepository } from "./quiz.repository";

@Injectable()
export class QuizService {
  private readonly logger = new Logger(QuizService.name);
  constructor(
    private readonly repo: QuizRepository,
    private readonly enrollment: EnrollmentService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Quiz questions for the player — correctness is intentionally stripped. */
  async getForPlay(userId: string, lessonId: string, userRole?: string): Promise<QuizPlayDto> {
    const lesson = await this.repo.findLessonContext(lessonId);
    if (!lesson || !lesson.quiz)
      throw new NotFoundException("No quiz for this lesson");

    const orgAdminReadOnly = userRole === "ORG_ADMIN";
    const partnerReadOnly = userRole === "DELIVERY_PARTNER" &&
      await this.enrollment.canPreviewPartnerCourse(userId, lesson.section.courseId);
    if (orgAdminReadOnly) {
      await this.enrollment.assertOrgAdminAssignedCourseAccess(
        userId,
        lesson.section.courseId,
      );
    }
    const enrolled = await this.enrollment.isEnrolled(
      userId,
      lesson.section.courseId,
    );
    if (!enrolled && !lesson.preview && !orgAdminReadOnly && !partnerReadOnly)
      throw new ForbiddenException("Enroll to access this quiz");
    if (enrolled && !orgAdminReadOnly && !partnerReadOnly) {
      await this.enrollment.assertLessonAccessible(userId, lessonId);
    }

    return {
      lessonId,
      passScore: lesson.quiz.passScore,
      questions: lesson.quiz.questions.map((q) => ({
        id: q.id,
        scenario: q.scenario,
        group: q.group,
        questionType: q.questionType,
        marks: q.marks,
        prompt: q.prompt,
        order: q.order,
        multipleAnswers: q.options.filter((o) => o.isCorrect).length > 1,
        options: q.options.map((o) => ({ id: o.id, text: o.text })),
      })),
    };
  }

  async submitAttempt(
    userId: string,
    lessonId: string,
    input: QuizAttemptInput,
  ): Promise<QuizAttemptResultDto> {
    const lesson = await this.repo.findLessonContext(lessonId);
    if (!lesson || !lesson.quiz)
      throw new NotFoundException("No quiz for this lesson");

    const courseId = lesson.section.courseId;
    const enrolled = await this.enrollment.isEnrolled(userId, courseId);
    if (!enrolled) throw new ForbiddenException("Enroll to submit this quiz");
    await this.enrollment.assertLessonAccessible(userId, lessonId);

    const answerByQuestion = new Map(input.answers.map((a) => [a.questionId, a]));
    for (const question of lesson.quiz.questions) {
      const answer = answerByQuestion.get(question.id);
      if (!answer || (question.questionType === "WRITTEN" ? !answer.writtenAnswer?.trim() : !(answer.optionIds?.length || answer.optionId))) {
        throw new BadRequestException("Answer every quiz question before submitting");
      }
    }
    const writtenQuestions = lesson.quiz.questions.filter((q) => q.questionType === "WRITTEN");
    // No pass mark: nothing to gain from copying it on a retake, so the model
    // answer is shown straight away. With a pass mark it waits for grading.
    const revealModelAnswers = lesson.quiz.passScore <= 0;
    const reviewerCourse = writtenQuestions.length
      ? await this.repo.findCourseReviewerContext(courseId)
      : null;
    if (writtenQuestions.length && !reviewerCourse) throw new NotFoundException("Course not found");
    const totalMarks = lesson.quiz.questions.reduce((sum, q) => sum + q.marks, 0);

    const results = lesson.quiz.questions.map((q) => {
      const answer = answerByQuestion.get(q.id);
      const correctOptionIds = q.options.filter((o) => o.isCorrect).map((o) => o.id);
      const selectedOptionIds = [...new Set(answer?.optionIds ?? (answer?.optionId ? [answer.optionId] : []))];
      const correct = q.questionType === "MCQ" && selectedOptionIds.length === correctOptionIds.length && selectedOptionIds.every((id) => correctOptionIds.includes(id));
      return {
        questionId: q.id,
        selectedOptionIds,
        correctOptionIds,
        selectedOptionId: selectedOptionIds[0] ?? null,
        correctOptionId: correctOptionIds[0] ?? "",
        correct,
        explanation: q.explanation ?? undefined,
        questionType: q.questionType,
        writtenAnswer: answer?.writtenAnswer,
        modelAnswer: q.questionType === "WRITTEN" && revealModelAnswers ? q.modelAnswer ?? undefined : undefined,
        pendingReview: q.questionType === "WRITTEN",
      };
    });

    const earnedMarks = lesson.quiz.questions.reduce((sum, q, i) => sum + (results[i].correct ? q.marks : 0), 0);
    const hasWritten = writtenQuestions.length > 0;
    const score = totalMarks ? Math.round((earnedMarks / totalMarks) * 100) : 0;
    // Pass score 0 = no pass mark: submitting completes the lesson at any
    // score, including quizzes with written answers (still sent for review).
    const noPassMark = lesson.quiz.passScore <= 0;
    const passed = noPassMark || (!hasWritten && quizPassed(score, lesson.quiz.passScore));

    const prev = await this.repo.findQuizResult(userId, lessonId);
    // Written answers have not been graded yet, so this is only a provisional score.
    const bestScore = hasWritten ? (prev?.bestScore ?? 0) : Math.max(prev?.bestScore ?? 0, score);
    const attempts = (prev?.attempts ?? 0) + 1;

    const attempt = await this.repo.saveAttempt(
      userId,
      lessonId,
      score,
      passed,
      bestScore,
      attempts,
      prev?.passed ?? false,
      {
        reviewStatus: hasWritten ? "PENDING_REVIEW" : "AUTO_GRADED",
        earnedMarks,
        totalMarks,
        writtenAnswers: writtenQuestions.map((q) => ({ questionId: q.id, answer: answerByQuestion.get(q.id)?.writtenAnswer?.trim() ?? "" })),
      },
      reviewerCourse ? async (attemptId, tx) => {
        const message = {
          event: "QUIZ_REVIEW_REQUESTED" as const,
          title: "Quiz submission needs review",
          body: `A student submitted ${lesson.title} in ${reviewerCourse.title}. Review the written answers.`,
          skipEmail: true,
        };
        if (reviewerCourse.instructor.role === "INSTRUCTOR") {
          await this.notifications.notify({
            ...message,
            userId: reviewerCourse.instructorId,
            href: `/instructor/quiz-submissions/${encodeURIComponent(attemptId)}`,
          }, tx);
        }
        await this.notifications.notifyAdmins({
          ...message,
          href: `/admin/quiz-submissions/${encodeURIComponent(attemptId)}`,
        }, tx);
      } : undefined,
    );

    let progressPct: number | undefined;
    if (passed) {
      await this.enrollment.markLessonComplete(userId, courseId, lessonId);
      const e = await this.enrollment.getOne(userId, courseId);
      progressPct = e.progressPct;
    }

    return {
      attemptId: attempt.id,
      lessonId,
      score,
      passed,
      bestScore,
      attempts,
      results,
      progressPct,
      reviewStatus: hasWritten ? "PENDING_REVIEW" : "AUTO_GRADED",
    };
  }

  async getResult(
    userId: string,
    lessonId: string,
  ): Promise<QuizResultDto | null> {
    const r = await this.repo.findQuizResult(userId, lessonId);
    if (!r) return null;
    const latest = await this.repo.findLatestStudentAttempt(userId, lessonId);
    const noPassMark = ((await this.repo.findLessonContext(lessonId))?.quiz?.passScore ?? 70) <= 0;
    return {
      lessonId,
      noPassMark,
      bestScore: r.bestScore,
      lastScore: latest?.score ?? r.lastScore,
      attempts: r.attempts,
      passed: r.passed || noPassMark,
      lastAttemptAt: (latest?.createdAt ?? r.lastAttemptAt).toISOString(),
      reviewStatus: latest?.reviewStatus ?? r.reviewStatus,
      latestAttempt: latest ? {
        id: latest.id,
        score: latest.score,
        passed: latest.passed,
        reviewStatus: latest.reviewStatus,
        writtenReviews: latest.writtenAnswers
          .map((answer) => ({
            questionId: answer.questionId,
            prompt: answer.question.prompt,
            answer: answer.answer,
            score: answer.score,
            marks: answer.question.marks,
            feedback: answer.feedback,
            modelAnswer: latest.reviewStatus === "GRADED" || noPassMark
              ? answer.question.modelAnswer ?? undefined
              : undefined,
            order: answer.question.order,
          }))
          .sort((a, b) => a.order - b.order)
          .map(({ order, ...answer }) => answer),
      } : undefined,
    };
  }

  private async assertReviewer(user: RequestUser, courseId: string) {
    const course = await this.repo.findCourseReviewerContext(courseId);
    if (!course) throw new NotFoundException("Course not found");
    if (user.role !== "ADMIN" && course.instructorId !== user.id) throw new ForbiddenException("Not your course");
    return course;
  }

  async listSubmissions(user: RequestUser, courseId: string): Promise<QuizSubmissionSummaryDto[]> {
    await this.assertReviewer(user, courseId);
    const rows = await this.repo.findQuizSubmissions(courseId);
    return rows.map((row) => ({
      id: row.id, studentName: row.user.name, studentEmail: row.user.email,
      courseId, courseTitle: row.lesson.section.course.title, lessonId: row.lesson.id,
      quizTitle: row.lesson.title, score: row.score, passed: row.passed,
      reviewStatus: row.reviewStatus, writtenAnswerCount: row.writtenAnswers.length,
      pendingAnswerCount: row.writtenAnswers.filter((a) => a.score == null).length,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /** Admin → Quiz reviews. Read-only; grading still goes through
   *  gradeWrittenAnswer. Only platform admins reach this (controller @Roles). */
  async adminListSubmissions(query: AdminQuizSubmissionQuery): Promise<AdminQuizSubmissionPageDto> {
    const statuses: Array<"PENDING_REVIEW" | "GRADED"> =
      query.status === "ALL" ? ["PENDING_REVIEW", "GRADED"] : [query.status];
    const [{ rows, total }, pendingCount] = await Promise.all([
      this.repo.findAdminQuizSubmissions({
        statuses,
        q: query.q || undefined,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.repo.countPendingQuizReviews(),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id, studentName: row.user.name, studentEmail: row.user.email,
        courseId: row.lesson.section.courseId, courseTitle: row.lesson.section.course.title,
        lessonId: row.lesson.id, quizTitle: row.lesson.title, score: row.score, passed: row.passed,
        reviewStatus: row.reviewStatus, writtenAnswerCount: row.writtenAnswers.length,
        pendingAnswerCount: row.writtenAnswers.filter((a) => a.score == null).length,
        createdAt: row.createdAt.toISOString(),
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      pendingCount,
    };
  }

  async getSubmission(user: RequestUser, attemptId: string): Promise<QuizSubmissionDetailDto> {
    const row = await this.repo.findQuizSubmission(attemptId);
    if (!row) throw new NotFoundException("Quiz submission not found");
    const course = await this.assertReviewer(user, row.lesson.section.course.id);
    return {
      id: row.id, studentName: row.user.name, studentEmail: row.user.email,
      courseId: course.id, courseTitle: course.title, lessonId: row.lesson.id,
      quizTitle: row.lesson.title, score: row.score, passed: row.passed,
      reviewStatus: row.reviewStatus, writtenAnswerCount: row.writtenAnswers.length,
      pendingAnswerCount: row.writtenAnswers.filter((a) => a.score == null).length,
      createdAt: row.createdAt.toISOString(),
      answers: row.writtenAnswers.map((a) => ({ id: a.id, questionId: a.questionId, prompt: a.question.prompt, questionType: a.question.questionType, marks: a.question.marks, studentAnswer: a.answer, score: a.score, feedback: a.feedback, status: a.score == null ? "PENDING_REVIEW" : "GRADED", gradedBy: a.gradedBy?.name ?? null, gradedAt: a.gradedAt?.toISOString() ?? null })),
    };
  }

  async gradeWrittenAnswer(user: RequestUser, attemptId: string, answerId: string, input: GradeWrittenAnswerInput) {
    const row = await this.repo.findQuizSubmission(attemptId);
    if (!row) throw new NotFoundException("Quiz submission not found");
    await this.assertReviewer(user, row.lesson.section.course.id);
    const review = await this.repo.withLockedAttempt(attemptId, async (tx) => {
      const current = await this.repo.findQuizSubmission(attemptId, tx);
      if (!current) throw new NotFoundException("Quiz submission not found");
      const answer = current.writtenAnswers.find((item) => item.id === answerId);
      if (!answer) throw new NotFoundException("Written answer not found");
      if (input.score > answer.question.marks) throw new BadRequestException(`Score cannot exceed ${answer.question.marks}`);
      const previouslyGradedWritten = current.reviewStatus === "GRADED"
        ? current.writtenAnswers.reduce((sum, item) => sum + (item.score ?? 0), 0)
        : 0;
      await this.repo.gradeWrittenAnswer(answerId, user.id, input.score, input.feedback?.trim() || null, tx);
      const refreshed = await this.repo.findQuizSubmission(attemptId, tx);
      if (!refreshed || !refreshed.writtenAnswers.every((item) => item.score != null)) return null;

      const earnedWritten = refreshed.writtenAnswers.reduce((sum, item) => sum + (item.score ?? 0), 0);
      const earnedMarks = (refreshed.earnedMarks ?? 0) - previouslyGradedWritten + earnedWritten;
      const totalMarks = refreshed.totalMarks ?? earnedMarks;
      const score = totalMarks ? Math.round((earnedMarks / totalMarks) * 100) : 0;
      const passed = quizPassed(score, (await this.repo.findLessonContext(refreshed.lessonId))?.quiz?.passScore ?? 70);
      await this.repo.finalizeAttempt(attemptId, score, passed, earnedMarks, totalMarks, tx);

      let notification: NotifyInput | null = null;
      if (current.reviewStatus === "PENDING_REVIEW") {
        notification = {
          userId: refreshed.userId,
          event: "QUIZ_REVIEW_COMPLETED",
          title: "Your quiz has been reviewed",
          body: `Your answers for ${refreshed.lesson.title} in ${refreshed.lesson.section.course.title} have been reviewed. Open the lesson to see your score and feedback.`,
          href: `/learn/${encodeURIComponent(refreshed.lesson.section.course.slug)}?lesson=${encodeURIComponent(refreshed.lessonId)}`,
        };
        await this.notifications.notify(notification, tx);
      }
      return { notification, passed, userId: refreshed.userId, courseId: refreshed.lesson.section.course.id, lessonId: refreshed.lessonId };
    });

    if (review?.notification) {
      void this.notifications.notifyEmailAfterCommit(review.notification)
        .catch((error: unknown) => this.logger.error("Could not queue quiz review email", error));
    }
    if (review?.passed) {
      await this.enrollment.markLessonComplete(review.userId, review.courseId, review.lessonId);
    }
    return this.getSubmission(user, attemptId);
  }

  /**
   * Closes a "Pending review" submission that has no written answers left
   * (they were deleted when the quiz was edited before in-place saving), so it
   * stops waiting for a review that can never happen. The score keeps only the
   * marks already earned on auto-graded questions, and the student is told to
   * retake the quiz.
   */
  async closeEmptySubmission(user: RequestUser, attemptId: string) {
    const row = await this.repo.findQuizSubmission(attemptId);
    if (!row) throw new NotFoundException("Quiz submission not found");
    await this.assertReviewer(user, row.lesson.section.course.id);
    const result = await this.repo.withLockedAttempt(attemptId, async (tx) => {
      const current = await this.repo.findQuizSubmission(attemptId, tx);
      if (!current) throw new NotFoundException("Quiz submission not found");
      if (current.reviewStatus !== "PENDING_REVIEW") throw new BadRequestException("This submission has already been reviewed");
      if (current.writtenAnswers.length > 0) throw new BadRequestException("This submission still has answers to grade");
      const earnedMarks = current.earnedMarks ?? 0;
      const totalMarks = current.totalMarks ?? earnedMarks;
      const score = totalMarks ? Math.round((earnedMarks / totalMarks) * 100) : 0;
      const passScore = (await this.repo.findLessonContext(current.lessonId))?.quiz?.passScore ?? 70;
      const passed = passScore <= 0 || quizPassed(score, passScore);
      await this.repo.finalizeAttempt(attemptId, score, passed, earnedMarks, totalMarks, tx);
      const notification: NotifyInput = {
        userId: current.userId,
        event: "QUIZ_REVIEW_COMPLETED",
        title: "Please retake your quiz",
        body: `Your written answers for ${current.lesson.title} in ${current.lesson.section.course.title} couldn't be reviewed because the quiz was updated. Please open the lesson and submit the quiz again.`,
        href: `/learn/${encodeURIComponent(current.lesson.section.course.slug)}?lesson=${encodeURIComponent(current.lessonId)}`,
      };
      await this.notifications.notify(notification, tx);
      return { notification, passed, userId: current.userId, courseId: current.lesson.section.course.id, lessonId: current.lessonId };
    });
    void this.notifications.notifyEmailAfterCommit(result.notification)
      .catch((error: unknown) => this.logger.error("Could not queue quiz review email", error));
    if (result.passed) {
      await this.enrollment.markLessonComplete(result.userId, result.courseId, result.lessonId);
    }
    return this.getSubmission(user, attemptId);
  }
}
