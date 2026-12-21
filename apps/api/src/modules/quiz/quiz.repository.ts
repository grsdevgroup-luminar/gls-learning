import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import type { Db } from "../../common/types";
import type { QuizAttemptReviewStatus } from "@prisma/client";

@Injectable()
export class QuizRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findLessonContext(lessonId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: {
        id: true,
        title: true,
        preview: true,
        section: { select: { courseId: true } },
        quiz: {
          include: {
            questions: {
              orderBy: { order: "asc" },
              include: { options: { orderBy: { order: "asc" } }, group: true },
            },
          },
        },
      },
    });
  }

  findQuizResult(userId: string, lessonId: string) {
    return this.prisma.quizResult.findUnique({
      where: { userId_lessonId: { userId, lessonId } },
    });
  }

  findLatestStudentAttempt(userId: string, lessonId: string) {
    return this.prisma.quizAttempt.findFirst({
      where: { userId, lessonId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        score: true,
        passed: true,
        reviewStatus: true,
        createdAt: true,
        writtenAnswers: {
          select: {
            questionId: true,
            answer: true,
            score: true,
            feedback: true,
            question: { select: { prompt: true, marks: true, order: true, modelAnswer: true } },
          },
        },
      },
    });
  }

  saveAttempt(
    userId: string,
    lessonId: string,
    score: number,
    passed: boolean,
    bestScore: number,
    attempts: number,
    prevPassed: boolean,
    options: {
      reviewStatus: QuizAttemptReviewStatus;
      earnedMarks: number;
      totalMarks: number;
      writtenAnswers: { questionId: string; answer: string }[];
    } = { reviewStatus: "AUTO_GRADED", earnedMarks: 0, totalMarks: 0, writtenAnswers: [] },
    onCreated?: (attemptId: string, tx: Db) => Promise<void>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const attempt = await tx.quizAttempt.create({
        data: {
          userId,
          lessonId,
          score,
          passed,
          reviewStatus: options.reviewStatus,
          earnedMarks: options.earnedMarks,
          totalMarks: options.totalMarks,
          writtenAnswers: options.writtenAnswers.length
            ? { create: options.writtenAnswers.map((answer) => ({ questionId: answer.questionId, answer: answer.answer })) }
            : undefined,
        },
      });
      await tx.quizResult.upsert({
        where: { userId_lessonId: { userId, lessonId } },
        update: {
          lastScore: score,
          bestScore,
          attempts,
          passed: passed || prevPassed,
          reviewStatus: options.reviewStatus,
          lastAttemptAt: new Date(),
        },
        create: {
          userId,
          lessonId,
          lastScore: score,
          bestScore,
          attempts: 1,
          passed,
          reviewStatus: options.reviewStatus,
        },
      });
      await onCreated?.(attempt.id, tx);
      return attempt;
    });
  }

  findCourseReviewerContext(courseId: string) {
    return this.prisma.course.findUnique({ where: { id: courseId }, select: { id: true, title: true, instructorId: true, instructor: { select: { role: true } } } });
  }

  /** Serialize reviews of one attempt so only one reviewer can finish it. */
  withLockedAttempt<T>(attemptId: string, work: (tx: Db) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "QuizAttempt" WHERE id = ${attemptId} FOR UPDATE`;
      return work(tx);
    });
  }

  findQuizSubmissions(courseId: string) {
    return this.prisma.quizAttempt.findMany({
      where: { lesson: { section: { courseId } } },
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: { name: true, email: true } },
        lesson: { select: { id: true, title: true, section: { select: { courseId: true, course: { select: { title: true } } } } } },
        writtenAnswers: { select: { id: true, score: true } },
      },
    });
  }

  /** Written-answer submissions across all courses, for the admin queue.
   *  Pending ones come oldest first (a queue); otherwise newest first. */
  async findAdminQuizSubmissions(input: {
    statuses: Array<"PENDING_REVIEW" | "GRADED">;
    q?: string;
    skip: number;
    take: number;
  }) {
    const contains = input.q ? { contains: input.q, mode: "insensitive" as const } : undefined;
    const where = {
      reviewStatus: { in: input.statuses },
      ...(contains
        ? {
            OR: [
              { user: { name: contains } },
              { user: { email: contains } },
              { lesson: { title: contains } },
              { lesson: { section: { course: { title: contains } } } },
            ],
          }
        : {}),
    };
    const pendingOnly = input.statuses.length === 1 && input.statuses[0] === "PENDING_REVIEW";
    const [rows, total] = await Promise.all([
      this.prisma.quizAttempt.findMany({
        where,
        orderBy: { createdAt: pendingOnly ? "asc" : "desc" },
        skip: input.skip,
        take: input.take,
        include: {
          user: { select: { name: true, email: true } },
          lesson: { select: { id: true, title: true, section: { select: { courseId: true, course: { select: { title: true } } } } } },
          writtenAnswers: { select: { id: true, score: true } },
        },
      }),
      this.prisma.quizAttempt.count({ where }),
    ]);
    return { rows, total };
  }

  countPendingQuizReviews() {
    return this.prisma.quizAttempt.count({ where: { reviewStatus: "PENDING_REVIEW" } });
  }

  findQuizSubmission(attemptId: string, tx?: Db) {
    return this.db(tx).quizAttempt.findUnique({
      where: { id: attemptId },
      include: {
        user: { select: { name: true, email: true } },
        lesson: { select: { id: true, title: true, section: { select: { courseId: true, course: { select: { id: true, title: true, slug: true, instructorId: true } } } } } },
        writtenAnswers: { include: { question: true, gradedBy: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
      },
    });
  }

  gradeWrittenAnswer(answerId: string, graderId: string, score: number, feedback: string | null, tx?: Db) {
    return this.db(tx).writtenAnswerSubmission.update({
      where: { id: answerId },
      data: { score, feedback, gradedById: graderId, gradedAt: new Date() },
    });
  }

  finalizeAttempt(attemptId: string, score: number, passed: boolean, earnedMarks: number, totalMarks: number, tx?: Db) {
    const finalize = async (db: Db) => {
      const attempt = await db.quizAttempt.update({ where: { id: attemptId }, data: { score, passed, earnedMarks, totalMarks, reviewStatus: "GRADED" } });
      const previous = await db.quizResult.findUnique({ where: { userId_lessonId: { userId: attempt.userId, lessonId: attempt.lessonId } } });
      await db.quizResult.update({ where: { userId_lessonId: { userId: attempt.userId, lessonId: attempt.lessonId } }, data: { lastScore: score, bestScore: Math.max(previous?.bestScore ?? 0, score), passed: passed || !!previous?.passed, reviewStatus: "GRADED", lastAttemptAt: new Date() } });
      return attempt;
    };
    return tx ? finalize(tx) : this.prisma.$transaction(finalize);
  }
}
