import {
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../../config/env";
import { formatAutomationSweepTime } from "../../config/automation-schedule";
import {
  adminCourseQuerySchema,
  adminOrderQuerySchema,
  adminReviewQuerySchema,
  adminGrantCourseAccessSchema,
  adminSetStudentCountrySchema,
  patchCouponSchema,
  refundOrderSchema,
  reviewStatusSchema,
  searchQuerySchema,
  updatePlatformSettingsSchema,
  upsertCouponSchema,
  upsertAutomationRuleSchema,
  upsertEmailTemplateSchema,
  previewEmailTemplateSchema,
  type AdminCourseQuery,
  type AdminGrantCourseAccessInput,
  type AutomationScheduleDto,
  type AdminOrderQuery,
  type AdminReviewQuery,
  type AdminSetStudentCountryInput,
  type PatchCouponInput,
  type RefundOrderInput,
  type ReviewStatusInput,
  type SearchQuery,
  type UpdatePlatformSettingsInput,
  type UpsertCouponInput,
  type UpsertAutomationRuleInput,
  type UpsertEmailTemplateInput,
  type PreviewEmailTemplateInput,
} from "@grslearning/shared";
import { CurrentUser, Roles, type RequestUser } from "../../common/decorators/decorators";
import { ZodBody, ZodQuery } from "../../common/utils/swagger";
import { AdminService } from "./admin.service";
import { AdminCourseAccessService } from "./course-access.service";
import { EmailService } from "../email/email.service";
import { EmailTemplatesService } from "../email/email-templates.service";
import { ReviewsService } from "../reviews/reviews.service";

@ApiTags("admin")
@ApiBearerAuth()
@Roles("ADMIN")
@Controller("admin")
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly courseAccess: AdminCourseAccessService,
    private readonly reviews: ReviewsService,
    private readonly emailTemplates: EmailTemplatesService,
    private readonly email: EmailService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Get("overview")
  overview() {
    return this.admin.overview();
  }

  @Get("analytics")
  analytics() {
    return this.admin.analytics();
  }

  @Get("students")
  students(@ZodQuery(searchQuerySchema) query: SearchQuery) {
    return this.admin.students(query);
  }

  @Get("students/stats")
  studentStats() {
    return this.admin.studentStats();
  }

  @Get("students/:id/profile")
  studentProfile(@Param("id") id: string) {
    return this.admin.studentProfile(id);
  }

  @Get("students/:id/memberships")
  studentMemberships(@Param("id") id: string) {
    return this.admin.studentMemberships(id);
  }

  @Get("students/:id/activity")
  studentActivity(@Param("id") id: string) {
    return this.admin.studentActivity(id);
  }

  /** The student can't change their (pricing) country; support corrects it here. */
  @Patch("students/:id/country")
  setStudentCountry(
    @Param("id") id: string,
    @ZodBody(adminSetStudentCountrySchema) body: AdminSetStudentCountryInput,
  ) {
    return this.admin.setStudentCountry(id, body.country);
  }

  @Post("students/:id/org-memberships/:orgId/restore")
  restoreOrgMembership(
    @Param("id") id: string,
    @Param("orgId") orgId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.admin.restoreOrgMembership(id, orgId, user.id);
  }

  @Post("students/:id/partner-courses/:courseAssignmentId/restore")
  restorePartnerMembership(
    @Param("id") id: string,
    @Param("courseAssignmentId") courseAssignmentId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.admin.restorePartnerMembership(id, courseAssignmentId, user.id);
  }

  /** Courses an admin gave this student directly (no order). */
  @Get("students/:id/course-access")
  studentCourseAccess(@Param("id") id: string) {
    return this.courseAccess.list(id);
  }

  @Post("students/:id/course-access")
  grantCourseAccess(
    @Param("id") id: string,
    @ZodBody(adminGrantCourseAccessSchema) body: AdminGrantCourseAccessInput,
    @CurrentUser() user: RequestUser,
  ) {
    return this.courseAccess.grant(id, body.courseIds, user.id);
  }

  @Delete("students/:id/course-access/:courseId")
  removeCourseAccess(
    @Param("id") id: string,
    @Param("courseId") courseId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.courseAccess.remove(id, courseId, user.id);
  }

  @Get("courses")
  courses(@ZodQuery(adminCourseQuerySchema) query: AdminCourseQuery) {
    return this.admin.courses(query);
  }

  @Get("courses/:id/organizations")
  courseOrganizations(@Param("id") id: string) {
    return this.admin.courseOrganizations(id);
  }

  @Get("courses/stats")
  courseStats() {
    return this.admin.courseStats();
  }

  @Get("orders")
  orders(@ZodQuery(adminOrderQuerySchema) query: AdminOrderQuery) {
    return this.admin.orders(query);
  }

  @Get("orders/stats")
  orderStats() {
    return this.admin.orderStats();
  }

  @Post("orders/:id/refund")
  refundOrder(
    @Param("id") id: string,
    @ZodBody(refundOrderSchema) body: RefundOrderInput,
    @CurrentUser() user: RequestUser,
  ) {
    return this.admin.refundOrder(id, body, user.id);
  }

  // users
  @Post("users/:id/suspend")
  suspendUser(@Param("id") id: string) {
    return this.admin.setUserSuspended(id, true);
  }

  @Post("users/:id/unsuspend")
  unsuspendUser(@Param("id") id: string) {
    return this.admin.setUserSuspended(id, false);
  }

  @Delete("users/:id")
  deleteUser(@Param("id") id: string) {
    return this.admin.deleteUser(id);
  }

  // platform settings
  @Get("settings")
  settings() {
    return this.admin.settings();
  }

  @Patch("settings")
  updateSettings(
    @ZodBody(updatePlatformSettingsSchema) body: UpdatePlatformSettingsInput,
  ) {
    return this.admin.updateSettings(body);
  }

  // coupons
  @Get("coupons")
  listCoupons(@ZodQuery(searchQuerySchema) query: SearchQuery) {
    return this.admin.listCoupons(query);
  }

  @Post("coupons")
  upsertCoupon(
    @ZodBody(upsertCouponSchema) body: UpsertCouponInput,
  ) {
    return this.admin.upsertCoupon(body);
  }

  @Patch("coupons/:code")
  patchCoupon(
    @Param("code") code: string,
    @ZodBody(patchCouponSchema) body: PatchCouponInput,
  ) {
    return this.admin.patchCoupon(code, body);
  }

  @Delete("coupons/:code")
  deleteCoupon(@Param("code") code: string) {
    return this.admin.deleteCoupon(code);
  }

  // reviews moderation
  @Get("reviews/stats")
  reviewsStats() {
    return this.reviews.adminStats();
  }

  @Get("reviews/courses")
  reviewCourses() {
    return this.reviews.adminCourses();
  }

  @Get("reviews")
  reviewsList(@ZodQuery(adminReviewQuerySchema) query: AdminReviewQuery) {
    return this.reviews.adminList(query);
  }

  @Patch("reviews/:id/status")
  setReviewStatus(
    @Param("id") id: string,
    @ZodBody(reviewStatusSchema) body: ReviewStatusInput,
  ) {
    return this.reviews.setStatus(id, body);
  }

  // marketing / automation
  @Get("automation-schedule")
  automationSchedule(): AutomationScheduleDto {
    return {
      sweepTime: formatAutomationSweepTime(
        this.config.get("AUTOMATION_SWEEP_TIME", { infer: true }),
      ),
    };
  }

  @Get("automation-rules")
  automationRules() {
    return this.admin.listAutomationRules();
  }

  @Post("automation-rules")
  createAutomationRule(
    @ZodBody(upsertAutomationRuleSchema) body: UpsertAutomationRuleInput,
  ) {
    return this.admin.upsertAutomationRule(undefined, body);
  }

  @Patch("automation-rules/:id")
  updateAutomationRule(
    @Param("id") id: string,
    @ZodBody(upsertAutomationRuleSchema) body: UpsertAutomationRuleInput,
  ) {
    return this.admin.upsertAutomationRule(id, body);
  }

  @Delete("automation-rules/:id")
  deleteAutomationRule(@Param("id") id: string) {
    return this.admin.deleteAutomationRule(id);
  }

  @Get("reminder-logs")
  reminderLogs() {
    return this.admin.listReminderLogs();
  }

  // email templates
  @Get("email-templates")
  listEmailTemplates() {
    return this.emailTemplates.list();
  }

  @Get("email-templates/:key")
  getEmailTemplate(@Param("key") key: string) {
    return this.emailTemplates.get(key);
  }

  @Patch("email-templates/:key")
  updateEmailTemplate(
    @Param("key") key: string,
    @ZodBody(upsertEmailTemplateSchema) body: UpsertEmailTemplateInput,
    @CurrentUser() user: RequestUser,
  ) {
    return this.emailTemplates.upsert(key, body, user.id);
  }

  @Delete("email-templates/:key")
  resetEmailTemplate(@Param("key") key: string) {
    return this.emailTemplates.resetToDefault(key);
  }

  @Post("email-templates/:key/preview")
  async previewEmailTemplate(
    @Param("key") key: string,
    @ZodBody(previewEmailTemplateSchema) body: PreviewEmailTemplateInput,
  ) {
    const draft = body.subject && body.body ? { ...body, subject: body.subject, body: body.body } : undefined;
    const { subject, html } = await this.emailTemplates.preview(key, draft);
    return { subject, html };
  }

  @Post("email-templates/:key/test-send")
  async testSendEmailTemplate(@Param("key") key: string, @CurrentUser() user: RequestUser) {
    await this.email.sendTestEmail(key, user.email);
    return { ok: true };
  }
}
