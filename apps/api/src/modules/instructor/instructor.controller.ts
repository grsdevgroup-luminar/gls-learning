import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiConsumes, ApiTags } from "@nestjs/swagger";
import { memoryStorage } from "multer";
import type { Response } from "express";
import {
  adminInstructorApplicationQuerySchema,
  adminInstructorQuerySchema,
  nameChangeRequestQuerySchema,
  expertiseChangeRequestQuerySchema,
  instructorSalesQuerySchema,
  instructorCourseEarningsQuerySchema,
  type InstructorSalesQuery,
  type InstructorCourseEarningsQuery,
  requestInstructorNameChangeSchema,
  requestInstructorExpertiseChangeSchema,
  applyInstructorSchema,
  attachInstructorCvSchema,
  rejectApplicationSchema,
  reviewApplicationSchema,
  updateInstructorProfileSchema,
  type AdminInstructorApplicationQuery,
  type AdminInstructorQuery,
  type NameChangeRequestQuery,
  type ExpertiseChangeRequestQuery,
  type RequestInstructorNameChangeInput,
  type RequestInstructorExpertiseChangeInput,
  type ApplyInstructorInput,
  type AttachInstructorCvInput,
  type RejectApplicationInput,
  type ReviewApplicationInput,
  type UpdateInstructorProfileInput,
} from "@grslearning/shared";
import {
  CurrentUser,
  Public,
  Roles,
  type RequestUser,
} from "../../common/decorators/decorators";
import { ZodBody, ZodQuery } from "../../common/utils/swagger";
import { CV_MAX_BYTES } from "../storage/storage.constants";
import { InstructorService } from "./instructor.service";
import { CvFilePipe, type ValidatedCvFile } from "./pipes/cv-file.pipe";

@ApiTags("instructor")
@ApiBearerAuth()
@Controller()
export class InstructorController {
  constructor(private readonly instructor: InstructorService) {}

  @Post("instructors/apply")
  apply(
    @CurrentUser() user: RequestUser,
    @ZodBody(applyInstructorSchema) body: ApplyInstructorInput,
  ) {
    return this.instructor.apply(user, body);
  }

  @Post("instructors/apply/cv")
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileInterceptor("file", {
      storage: memoryStorage(),
      limits: { fileSize: CV_MAX_BYTES },
    }),
  )
  uploadCv(
    @CurrentUser() user: RequestUser,
    @UploadedFile(CvFilePipe) file: ValidatedCvFile,
  ) {
    return this.instructor.uploadCv(user, file);
  }

  @Patch("instructors/apply/cv")
  attachPendingCv(
    @CurrentUser() user: RequestUser,
    @ZodBody(attachInstructorCvSchema) body: AttachInstructorCvInput,
  ) {
    return this.instructor.attachPendingCv(user, body);
  }

  @Delete("instructors/apply/cv")
  deleteCv(@CurrentUser() user: RequestUser, @Query("key") key?: string) {
    if (!key) throw new BadRequestException("key is required");
    return this.instructor.deleteCv(user, key);
  }

  @Public()
  @Get("instructors")
  roster() {
    return this.instructor.roster();
  }

  @Public()
  @Get("instructors/:id")
  publicProfile(@Param("id") id: string) {
    return this.instructor.publicProfile(id);
  }

  @Get("me/instructor")
  myProfile(@CurrentUser() user: RequestUser) {
    return this.instructor.myProfile(user);
  }

  @Get("me/instructor/sales")
  mySales(
    @CurrentUser() user: RequestUser,
    @ZodQuery(instructorSalesQuerySchema) query: InstructorSalesQuery,
  ) {
    return this.instructor.mySales(user, query);
  }

  @Get("me/instructor/sales/by-course")
  myCourseEarnings(
    @CurrentUser() user: RequestUser,
    @ZodQuery(instructorCourseEarningsQuerySchema) query: InstructorCourseEarningsQuery,
  ) {
    return this.instructor.myCourseEarnings(user, query);
  }

  @Get("me/instructor/sales/monthly")
  myMonthlyEarnings(@CurrentUser() user: RequestUser) {
    return this.instructor.myMonthlyEarnings(user);
  }

  @Patch("me/instructor")
  updateProfile(
    @CurrentUser() user: RequestUser,
    @ZodBody(updateInstructorProfileSchema)
    body: UpdateInstructorProfileInput,
  ) {
    return this.instructor.updateProfile(user, body);
  }

  @Post("me/instructor/name-change-requests")
  requestNameChange(
    @CurrentUser() user: RequestUser,
    @ZodBody(requestInstructorNameChangeSchema)
    body: RequestInstructorNameChangeInput,
  ) {
    return this.instructor.requestNameChange(user, body);
  }
  @Post("me/instructor/expertise-change-requests")
  requestExpertiseChange(
    @CurrentUser() user: RequestUser,
    @ZodBody(requestInstructorExpertiseChangeSchema)
    body: RequestInstructorExpertiseChangeInput,
  ) {
    return this.instructor.requestExpertiseChange(user, body);
  }
  @Roles("ADMIN")
  @Get("admin/instructor-expertise-change-requests")
  listExpertiseChangeRequests(
    @ZodQuery(expertiseChangeRequestQuerySchema) query: ExpertiseChangeRequestQuery,
  ) {
    return this.instructor.listExpertiseChangeRequests(query);
  }

  @Roles("ADMIN")
  @Post("admin/instructor-expertise-change-requests/:id/approve")
  approveExpertiseChange(
    @CurrentUser() admin: RequestUser,
    @Param("id") id: string,
  ) {
    return this.instructor.approveExpertiseChange(admin, id);
  }

  @Roles("ADMIN")
  @Post("admin/instructor-expertise-change-requests/:id/reject")
  rejectExpertiseChange(
    @CurrentUser() admin: RequestUser,
    @Param("id") id: string,
    @ZodBody(rejectApplicationSchema) body: RejectApplicationInput,
  ) {
    return this.instructor.rejectExpertiseChange(admin, id, body.note);
  }
  // ── admin ──
  @Roles("ADMIN")
  @Get("admin/instructor-name-change-requests")
  listNameChangeRequests(
    @ZodQuery(nameChangeRequestQuerySchema) query: NameChangeRequestQuery,
  ) {
    return this.instructor.listNameChangeRequests(query);
  }

  @Roles("ADMIN")
  @Post("admin/instructor-name-change-requests/:id/approve")
  approveNameChange(
    @CurrentUser() admin: RequestUser,
    @Param("id") id: string,
  ) {
    return this.instructor.approveNameChange(admin, id);
  }

  @Roles("ADMIN")
  @Post("admin/instructor-name-change-requests/:id/reject")
  rejectNameChange(
    @CurrentUser() admin: RequestUser,
    @Param("id") id: string,
    @ZodBody(rejectApplicationSchema) body: RejectApplicationInput,
  ) {
    return this.instructor.rejectNameChange(admin, id, body.note);
  }
  @Roles("ADMIN")
  @Get("admin/instructor-applications")
  listApplications(
    @ZodQuery(adminInstructorApplicationQuerySchema)
    query: AdminInstructorApplicationQuery,
  ) {
    return this.instructor.listApplications(query);
  }

  @Roles("ADMIN")
  @Get("admin/instructor-applications/:id/cv")
  @Header("Cache-Control", "private, no-store")
  async applicationCv(
    @Param("id") id: string,
    @Query("download") download: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { buffer, fileName, contentType } = await this.instructor.adminApplicationCv(id);
    const disposition = download === "1" ? "attachment" : "inline";
    const asciiName = fileName.replace(/[^\x20-\x7E]/g, "_");
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Disposition", `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    return new StreamableFile(buffer);
  }

  @Roles("ADMIN")
  @Get("admin/instructor-applications/stats")
  applicationStats() {
    return this.instructor.applicationStats();
  }

  @Roles("ADMIN")
  @Get("admin/instructors")
  adminRoster(
    @ZodQuery(adminInstructorQuerySchema) query: AdminInstructorQuery,
  ) {
    return this.instructor.adminRoster(query);
  }

  @Roles("ADMIN")
  @Post("admin/instructor-applications/:id/approve")
  approve(
    @CurrentUser() admin: RequestUser,
    @Param("id") id: string,
    @ZodBody(reviewApplicationSchema)
    body: ReviewApplicationInput,
  ) {
    return this.instructor.approve(id, body.note, admin.id);
  }

  @Roles("ADMIN")
  @Delete("admin/instructor-applications/:id")
  deleteApplication(@Param("id") id: string) {
    return this.instructor.deleteApplication(id);
  }

  @Roles("ADMIN")
  @Post("admin/instructor-applications/:id/reject")
  reject(
    @CurrentUser() admin: RequestUser,
    @Param("id") id: string,
    @ZodBody(rejectApplicationSchema)
    body: RejectApplicationInput,
  ) {
    return this.instructor.reject(id, body.note, admin.id);
  }
}
