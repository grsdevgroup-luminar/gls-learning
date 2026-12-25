import { Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import {
  AssignOrgCourseSchema,
  CreateOrganizationSchema,
  RejectOrganizationApplicationSchema,
  type RejectOrganizationApplicationInput,
  InviteOrgMemberSchema,
  OrgCertificateBrandingSchema,
  RemoveOrgMemberSchema,
  UpdateOrganizationSchema,
  type AssignOrgCourseInput,
  type CreateOrganizationInput,
  type InviteOrgMemberInput,
  type OrgCertificateBrandingInput,
  type RemoveOrgMemberInput,
  type UpdateOrganizationInput,
} from "@grslearning/shared";
import { CurrentUser, Public, Roles, type RequestUser } from "../../common/decorators/decorators";
import { JsonBodyGuard } from "../../common/guards/json-body.guard";
import { ZodBody } from "../../common/utils/swagger";
import { OrganizationsService } from "./organizations.service";
import { OrgCertificateBrandingService } from "./org-certificate-branding.service";

@ApiTags("organizations")
@ApiBearerAuth()
@Controller()
export class OrganizationsController {
  constructor(
    private readonly orgs: OrganizationsService,
    private readonly certificateBranding: OrgCertificateBrandingService,
  ) {}

  @Get("organizations/:id/certificate-branding")
  getCertificateBranding(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.certificateBranding.get(user, id);
  }

  /** Org admin (or platform admin) saves a new branding version. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(JsonBodyGuard)
  @Put("organizations/:id/certificate-branding")
  saveCertificateBranding(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @ZodBody(OrgCertificateBrandingSchema) body: OrgCertificateBrandingInput,
  ) {
    return this.certificateBranding.save(user, id, body);
  }

  @Roles("ADMIN")
  @Post("organizations")
  create(
    @ZodBody(CreateOrganizationSchema)
    body: CreateOrganizationInput,
    @CurrentUser() user: RequestUser,
  ) {
    return this.orgs.create(body, user.id);
  }

  /** The applicant's private status page — no account; the signed `key`
   *  from their email is the credential. Read-only and rate-limited. */
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get("organization-applications/:id/status")
  applicationStatus(@Param("id") id: string, @Query("key") key: string | undefined) {
    return this.orgs.applicationStatus(id, key);
  }

  /** Signup-page applications; approving one is `create` with its applicationId. */
  @Roles("ADMIN")
  @Get("admin/organization-applications")
  applications() {
    return this.orgs.listApplications();
  }

  @Roles("ADMIN")
  @Post("admin/organization-applications/:id/reject")
  rejectApplication(
    @Param("id") id: string,
    @ZodBody(RejectOrganizationApplicationSchema) body: RejectOrganizationApplicationInput,
    @CurrentUser() user: RequestUser,
  ) {
    return this.orgs.rejectApplication(id, body.note, user.id);
  }

  @Roles("ADMIN")
  @Get("organizations")
  list() {
    return this.orgs.list();
  }

  @Get("me/organizations")
  mine(@CurrentUser() user: RequestUser) {
    return this.orgs.myOrganizations(user);
  }

  @Public()
  @Get("organizations/invitations/:token")
  invitationInfo(@Param("token") token: string) {
    return this.orgs.invitationInfo(token);
  }

  @Post("organizations/claim/:token")
  claim(@CurrentUser() user: RequestUser, @Param("token") token: string) {
    return this.orgs.claimInvitation(user, token);
  }

  @Post("organizations/decline/:token")
  decline(@Param("token") token: string) {
    return this.orgs.declineInvitation(token);
  }

  @Get("organizations/:id")
  get(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.orgs.get(user, id);
  }

  @Patch("organizations/:id")
  update(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @ZodBody(UpdateOrganizationSchema)
    body: UpdateOrganizationInput,
  ) {
    return this.orgs.update(user, id, body);
  }

  @Roles("ADMIN")
  @Delete("organizations/:id")
  remove(@Param("id") id: string) {
    return this.orgs.remove(id);
  }

  @Post("organizations/:id/invite")
  invite(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @ZodBody(InviteOrgMemberSchema) body: InviteOrgMemberInput,
  ) {
    return this.orgs.invite(user, id, body);
  }

  @Get("organizations/:id/members/:memberId/profile")
  memberProfile(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @Param("memberId") memberId: string,
  ) {
    return this.orgs.memberProfile(user, id, memberId);
  }

  @Delete("organizations/:id/members/:memberId")
  removeMember(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @Param("memberId") memberId: string,
    @ZodBody(RemoveOrgMemberSchema) body: RemoveOrgMemberInput,
  ) {
    return this.orgs.removeMember(user, id, memberId, body.reason);
  }

  @Get("organizations/:id/invitations")
  listInvitations(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.orgs.listInvitations(user, id);
  }

  @Delete("organizations/:id/invitations/:inviteId")
  revokeInvitation(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @Param("inviteId") inviteId: string,
  ) {
    return this.orgs.revokeInvitation(user, id, inviteId);
  }

  @Get("organizations/:id/courses")
  listCourses(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.orgs.listCourses(user, id);
  }

  @Roles("ORG_ADMIN")
  @Get("organizations/:id/courses/:courseId/preview")
  coursePreview(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @Param("courseId") courseId: string,
  ) {
    return this.orgs.coursePreview(user, id, courseId);
  }

  @Get("organizations/:id/learning-dashboard")
  learningDashboard(@CurrentUser() user: RequestUser, @Param("id") id: string) {
    return this.orgs.learningDashboard(user, id);
  }

  @Post("organizations/:id/courses")
  assignCourse(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @ZodBody(AssignOrgCourseSchema) body: AssignOrgCourseInput,
  ) {
    return this.orgs.assignCourse(user, id, body);
  }

  @Delete("organizations/:id/courses/:courseId")
  unassignCourse(
    @CurrentUser() user: RequestUser,
    @Param("id") id: string,
    @Param("courseId") courseId: string,
  ) {
    return this.orgs.unassignCourse(user, id, courseId);
  }
}
