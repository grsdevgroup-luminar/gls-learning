import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";

/** What canAuthorCourse needs to decide who may manage a course's videos. */
const AUTHOR_SELECT = {
  instructorId: true,
  ownerOrgId: true,
  revisionOf: { select: { ownerOrgId: true } },
} as const;

@Injectable()
export class MediaRepository {
  constructor(private readonly prisma: PrismaService) {}

  findLessonForPlayback(lessonId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: {
        id: true,
        type: true,
        preview: true,
        articleContent: true,
        cfVideoUid: true,
        section: { select: { courseId: true } },
      },
    });
  }

  /** The course a lesson belongs to, with its instructor (author access). */
  findLessonCourse(lessonId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { section: { select: { courseId: true, course: { select: AUTHOR_SELECT } } } },
    });
  }

  findCourseInstructor(courseId: string) {
    return this.prisma.course.findUnique({
      where: { id: courseId },
      select: AUTHOR_SELECT,
    });
  }
}
