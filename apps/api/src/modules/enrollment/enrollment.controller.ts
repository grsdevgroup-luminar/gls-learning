import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import {
  UserRole,
  recordWatchTimeSchema,
  issueInPersonCertificatesSchema,
  type RecordWatchTimeInput,
  type IssueInPersonCertificatesInput,
} from "@grslearning/shared";
import { CurrentUser, Roles, type RequestUser } from "../../common/decorators/decorators";
import { ZodBody } from "../../common/utils/swagger";
import { EnrollmentService } from "./enrollment.service";

@ApiTags("enrollment")
@ApiBearerAuth()
@Roles(UserRole.STUDENT, UserRole.ADMIN)
@Controller()
export class EnrollmentController {
  constructor(private readonly enrollment: EnrollmentService) {}

  @Get("me/enrollments")
  myEnrollments(@CurrentUser() user: RequestUser) {
    return this.enrollment.myEnrollments(user.id);
  }

  @Get("me/certificates")
  myCertificates(@CurrentUser() user: RequestUser) {
    return this.enrollment.myCertificates(user.id);
  }

  @Get("me/activity")
  activity(
    @CurrentUser() user: RequestUser,
    @Query("period") period?: "daily" | "weekly" | "monthly",
  ) {
    return this.enrollment.activity(user.id, period);
  }

  @Get("me/courses/:courseId/progress")
  progress(
    @CurrentUser() user: RequestUser,
    @Param("courseId") courseId: string,
  ) {
    return this.enrollment.getOne(user.id, courseId);
  }

  @Post("instructor/in-person-certificates")
  @Roles(UserRole.INSTRUCTOR, UserRole.ADMIN)
  issueInPerson(
    @CurrentUser() user: RequestUser,
    @ZodBody(issueInPersonCertificatesSchema) body: IssueInPersonCertificatesInput,
  ) {
    return this.enrollment.issueInPerson(body, user.id);
  }

  @Post("courses/:courseId/enroll")
  enrollFree(
    @CurrentUser() user: RequestUser,
    @Param("courseId") courseId: string,
  ) {
    return this.enrollment.enrollFree(user.id, courseId);
  }

  @Post("enrollments/:courseId/lessons/:lessonId/toggle")
  toggleLesson(
    @CurrentUser() user: RequestUser,
    @Param("courseId") courseId: string,
    @Param("lessonId") lessonId: string,
  ) {
    return this.enrollment.toggleLesson(user.id, courseId, lessonId);
  }

  @Post("enrollments/:courseId/lessons/:lessonId/watch-time")
  recordWatchTime(
    @CurrentUser() user: RequestUser,
    @Param("courseId") courseId: string,
    @Param("lessonId") lessonId: string,
    @ZodBody(recordWatchTimeSchema) body: RecordWatchTimeInput,
  ) {
    return this.enrollment.recordWatchTime(user.id, courseId, lessonId, body.watchedSec);
  }
}
