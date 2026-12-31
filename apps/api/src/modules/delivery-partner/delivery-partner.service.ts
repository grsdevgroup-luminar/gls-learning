import { pendingApplicationConflict } from "../../common/utils/pending-application";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DeliveryPartnerApplication, Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { ulid } from "ulid";
import {
  campaignStatus,
  eligibleCampaignCourseIds,
  formatAud,
  parsePartnerCustomFields,
  parsePartnerDocuments,
  partnerCampaignDiscountCents,
  validatePartnerCampaign,
} from "@grslearning/shared";
import type {
  AdminDeliveryPartnerApplicationQuery,
  AdminDeliveryPartnerQuery,
  AdminMembershipEntryDto,
  AssignPartnerCourseInput,
  CreatePartnerCampaignInput,
  DeliveryPartnerApplicationDto,
  DeliveryPartnerApplicationStatsDto,
  DeliveryPartnerCampaignDto,
  DeliveryPartnerCourseAssignmentDto,
  DeliveryPartnerDto,
  DeliveryPartnerInvitationDto,
  DeliveryPartnerMemberDto,
  DeliveryPartnerReferralDto,
  DeliveryPartnerSignupInput,
  InvitePartnerMemberInput,
  MonthlyEarningsDto,
  Paginated,
  PartnerCampaignLike,
  PartnerCampaignResult,
  PartnerCampaignPerformanceDto,
  PartnerCommissionsPageDto,
  PartnerCommissionsQuery,
  PartnerDocumentDto,
  PartnerGrantedCourseDto,
  PartnerInvitationInfoDto,
  ReapplyDeliveryPartnerInput,
  ReviewPartnerApplicationInput,
  UpdatePartnerCampaignInput,
  UpdatePartnerCourseAssignmentInput,
  UpdatePartnerInput,
} from "@grslearning/shared";
import type { RequestUser } from "../../common/decorators/decorators";
import type { Db } from "../../common/types";
import {
  campaignPerformance,
  commissionsWhere,
  monthRange,
  monthlyCommissions,
  sumCommissions,
  toCommissionDto,
} from "./partner-commissions";
import { toCourseSummary } from "../courses/course.mapper";
import { AuditService } from "../../common/audit/audit.service";
import { EmailService } from "../email/email.service";
import { NotificationsService } from "../notifications/notifications.service";
import {
  PARTNER_DOC_KEY_PREFIX,
  PARTNER_DOC_MAX_COUNT,
  STORAGE_DRIVER,
} from "../storage/storage.constants";
import type { StorageDriver } from "../storage/storage.driver";
import {
  DeliveryPartnerRepository,
  type CampaignRow,
  type CourseAssignmentRow,
  type DeliveryPartnerRow,
} from "./delivery-partner.repository";
import type { ValidatedPartnerDocFile } from "./pipes/partner-doc-file.pipe";

const INVITE_TTL_MS = 7 * 86_400_000;

/** What to tell a partner after their referral's commission is confirmed. */
export interface ReferralConfirmedNotice {
  partnerUserId: string;
  commissionCents: number;
}

@Injectable()
export class DeliveryPartnerService {
  constructor(
    private readonly repo: DeliveryPartnerRepository,
    private readonly notifications: NotificationsService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
  ) {}

  private async toDto(a: DeliveryPartnerRow): Promise<DeliveryPartnerDto> {
    const avatar = a.user.avatarKey
      ? await this.storage.getUrl(a.user.avatarKey).catch(() => a.user.avatar)
      : a.user.avatar;
    return {
      id: a.id,
      userId: a.userId,
      name: a.user.name,
      email: a.user.email,
      avatar,
      region: a.region,
      commissionPercent: a.commissionPercent,
      status: a.status,
      totalEarningsCents: a.totalEarningsCents,
      pendingEarningsCents: a.pendingEarningsCents,
      paidEarningsCents: a.paidEarningsCents,
      referralCount: a.referralCount,
      createdAt: a.createdAt.toISOString(),
    };
  }

  /** Re-resolves every document's URL through the storage driver on every
   *  read — the key is what's durable; a signed S3 URL minted at upload time
   *  may have expired by the time an admin opens the application. */
  private async toAppDto(
    a: DeliveryPartnerApplication,
  ): Promise<DeliveryPartnerApplicationDto> {
    const documents = parsePartnerDocuments(a.documents);
    const resolved: PartnerDocumentDto[] = await Promise.all(
      documents.map(async (d) => {
        const isPdf = d.name.toLowerCase().endsWith(".pdf");
        const [url, previewUrl] = await Promise.all([
          this.storage.getUrl(d.key).catch(() => ""),
          isPdf
            ? this.storage.getUrl(d.key, { disposition: "inline", fileName: d.name }).catch(() => "")
            : Promise.resolve(undefined),
        ]);
        return { ...d, url, ...(previewUrl ? { previewUrl } : {}) };
      }),
    );
    return {
      id: a.id,
      name: a.name,
      email: a.email,
      country: a.country,
      customFields: parsePartnerCustomFields(a.customFields),
      documents: resolved,
      expectedCommissionPercent: a.expectedCommissionPercent,
      status: a.status,
      appliedAt: a.appliedAt.toISOString(),
      reviewedAt: a.reviewedAt?.toISOString() ?? null,
      note: a.note,
    };
  }

  private toCampaignDto(c: CampaignRow): DeliveryPartnerCampaignDto {
    return {
      id: c.id,
      partnerId: c.partnerId,
      code: c.code,
      discountPercent: c.discountPercent,
      startDate: c.startDate.toISOString(),
      endDate: c.endDate.toISOString(),
      active: c.active,
      usageLimit: c.usageLimit,
      usageCount: c.usageCount,
      status: campaignStatus(c),
      scope: c.scope,
      courseIds: c.campaignCourses.map((cc) => cc.courseId),
      courses: c.campaignCourses.map((cc) => ({ id: cc.course.id, title: cc.course.title })),
      createdAt: c.createdAt.toISOString(),
    };
  }

  private toAssignmentDto(a: CourseAssignmentRow): DeliveryPartnerCourseAssignmentDto {
    return {
      id: a.id,
      partnerId: a.partnerId,
      course: toCourseSummary(a.course),
      memberCap: a.memberCap,
      usedSeats: a.usedSeats,
      totalInvitesSent: a.totalInvitesSent,
      createdAt: a.createdAt.toISOString(),
    };
  }

  // ── application ──────────────────────────────────────────────────────────
  /** Initial application, created as part of account signup. */
  private async createApplicationRecord(
    userId: string,
    name: string,
    email: string,
    input: DeliveryPartnerSignupInput,
  ) {
    const app = await this.repo.createApplication({
      userId,
      name,
      email,
      country: input.country,
      customFields: input.customFields as Prisma.InputJsonValue,
      expectedCommissionPercent: input.expectedCommissionPercent ?? null,
      status: "PENDING",
    });
    void this.notifications
      .notifyAdmins({
        event: "DELIVERY_PARTNER_APPLICATION_SUBMITTED",
        title: "New delivery partner application",
        body: `${name} applied to become a delivery partner.`,
        href: "/admin/delivery-partners",
      })
      .catch(() => undefined);
    return app;
  }

  /** Used by the dedicated delivery-partner signup journey (AuthService,
   *  right after the account is created) — a brand-new user can't already
   *  have a pending application, so this skips straight to creating it. */
  async createSignupApplication(
    userId: string,
    name: string,
    email: string,
    input: DeliveryPartnerSignupInput,
  ): Promise<void> {
    await this.createApplicationRecord(userId, name, email, input);
  }

  /** Only the owner of a rejected application can submit a fresh version.
   * Old decisions and documents remain untouched for the audit trail. */
  async reapply(user: RequestUser, input: ReapplyDeliveryPartnerInput): Promise<DeliveryPartnerApplicationDto> {
    if (user.role !== "STUDENT") throw new ForbiddenException("Only rejected applicants can reapply");
    const account = await this.repo.findUserByIdOrThrow(user.id);
    if (account.role !== "STUDENT" || await this.repo.findPartnerByUserId(user.id)) {
      throw new ForbiddenException("Only rejected applicants can reapply");
    }
    if (await this.repo.findPendingInstructorApplication(user.id)) {
      throw pendingApplicationConflict("instructor");
    }

    let application: DeliveryPartnerApplication;
    try {
      application = await this.repo.runTransaction(async (tx) => {
        const latest = await this.repo.findLatestApplicationByUser(user.id, tx);
        if (!latest || latest.status !== "REJECTED") {
          throw new ConflictException("Reapplication is available only after your latest application was rejected");
        }
        return this.repo.createApplication({
          userId: user.id,
          name: account.name,
          email: account.email,
          country: input.country,
          customFields: input.customFields as Prisma.InputJsonValue,
          expectedCommissionPercent: input.expectedCommissionPercent ?? null,
          status: "PENDING",
        }, tx);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
        throw new ConflictException("Another application was submitted. Refresh to see its status.");
      }
      throw error;
    }

    void this.notifications.notifyAdmins({
      event: "DELIVERY_PARTNER_APPLICATION_SUBMITTED",
      title: "Delivery partner reapplication",
      body: `${account.name} reapplied to become a delivery partner.`,
      href: "/admin/delivery-partners",
    }).catch(() => undefined);
    void this.email.sendPartnerApplicationSubmitted(account.email, account.name).catch(() => undefined);
    return this.toAppDto(application);
  }

  /** The caller's own latest application, in full (customFields + resolved
   *  document URLs) — powers the public status page. */
  async myApplication(user: RequestUser): Promise<DeliveryPartnerApplicationDto | null> {
    const app = await this.repo.findLatestApplicationByUser(user.id);
    if (!app) return null;
    return this.toAppDto(app);
  }

  private async findPendingApplicationOrThrow(userId: string) {
    const app = await this.repo.findPendingApplicationByUser(userId);
    if (!app) throw new BadRequestException("No pending application to attach documents to");
    return app;
  }

  async uploadDocument(
    user: RequestUser,
    title: string,
    file: ValidatedPartnerDocFile,
  ): Promise<PartnerDocumentDto> {
    const app = await this.findPendingApplicationOrThrow(user.id);
    const documents = parsePartnerDocuments(app.documents);
    if (documents.length >= PARTNER_DOC_MAX_COUNT) {
      throw new BadRequestException(`You can attach up to ${PARTNER_DOC_MAX_COUNT} documents`);
    }

    const key = `${PARTNER_DOC_KEY_PREFIX}/${user.id}/${ulid()}.${file.extension}`;
    const stored = await this.storage.put({
      key,
      body: file.buffer,
      contentType: file.mimeType,
      contentLength: file.size,
      originalName: file.originalName,
    });
    const doc = {
      title: title.trim(),
      key: stored.key,
      name: file.originalName,
      sizeLabel: humanSize(file.size),
    };
    await this.repo.updateApplicationDocuments(
      app.id,
      [...documents, doc] as Prisma.InputJsonValue,
    );
    return { ...doc, url: stored.url };
  }

  /** Mirrors InstructorService.latestApplicationStatus — lets AuthService
   *  resolve AuthUserDto.deliveryPartnerStatus without a second round trip
   *  from the frontend. */
  async latestApplicationStatus(
    userId: string,
  ): Promise<DeliveryPartnerApplicationDto["status"] | null> {
    const app = await this.repo.findLatestApplicationByUser(userId);
    return app?.status ?? null;
  }

  // ── partner self ─────────────────────────────────────────────────────────
  /** A DeliveryPartner row only exists once an application is approved, so
   *  a pending or rejected applicant would otherwise see `null` here and the
   *  frontend would show the apply form again instead of their status. */
  async me(user: RequestUser): Promise<DeliveryPartnerDto | null> {
    const a = await this.repo.findPartnerByUserId(user.id);
    if (a) {
      if (a.region) return this.toDto(a);
      // Older approvals left region empty even though the application saved a
      // country. Resolve it for display without changing historical records.
      const approvedApplication = await this.repo.findLatestApprovedApplicationByUser(user.id);
      return this.toDto({ ...a, region: approvedApplication?.country ?? "" });
    }

    const app = await this.repo.findLatestApplicationByUser(user.id);
    if (!app || app.status === "APPROVED") return null;

    return {
      id: app.id,
      userId: user.id,
      name: app.name,
      email: app.email,
      region: "",
      commissionPercent: 0,
      status: app.status,
      totalEarningsCents: 0,
      pendingEarningsCents: 0,
      paidEarningsCents: 0,
      referralCount: 0,
      createdAt: app.appliedAt.toISOString(),
    };
  }

  async myReferrals(user: RequestUser): Promise<DeliveryPartnerReferralDto[]> {
    const partner = await this.repo.findPartnerIdByUserId(user.id);
    if (!partner) return [];
    return this.referralsForPartner(partner.id);
  }

  /** Commission history for the signed-in partner, newest first. */
  async myCommissions(user: RequestUser, query: PartnerCommissionsQuery): Promise<PartnerCommissionsPageDto> {
    const partner = await this.repo.findPartnerIdByUserId(user.id);
    const empty = {
      items: [], page: query.page, pageSize: query.pageSize, total: 0, totalPages: 1,
      totals: { count: 0, earnedCents: 0, reversedCents: 0, netCents: 0, pendingCents: 0 },
    };
    if (!partner) return empty;
    const where = commissionsWhere(partner.id, {
      status: query.status,
      campaignCode: query.campaignCode,
      createdAt: query.month ? monthRange(query.month) : undefined,
    });
    const [[rows, total], all] = await Promise.all([
      this.repo.findCommissionsPage(where, (query.page - 1) * query.pageSize, query.pageSize),
      this.repo.findAllCommissions(where),
    ]);
    return {
      items: rows.map(toCommissionDto),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      totals: sumCommissions(all),
    };
  }

  /** Earned commission per UTC month for the last 12 months, newest first. */
  async myMonthlyCommissions(user: RequestUser): Promise<MonthlyEarningsDto[]> {
    const MONTHS = 12;
    const now = new Date();
    const partner = await this.repo.findPartnerIdByUserId(user.id);
    if (!partner) return monthlyCommissions([], now, MONTHS);
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (MONTHS - 1), 1));
    const rows = await this.repo.findAllCommissions(commissionsWhere(partner.id, { createdAt: { gte: since } }));
    return monthlyCommissions(rows, now, MONTHS);
  }

  /** Lifetime results for each of the partner's campaign codes. */
  async myCampaignPerformance(user: RequestUser): Promise<PartnerCampaignPerformanceDto[]> {
    const partner = await this.repo.findPartnerIdByUserId(user.id);
    if (!partner) return [];
    const [campaigns, rows] = await Promise.all([
      this.repo.findCampaignSummaries(partner.id),
      this.repo.findAllCommissions(commissionsWhere(partner.id)),
    ]);
    return campaignPerformance(campaigns, rows);
  }

  private async referralsForPartner(partnerId: string): Promise<DeliveryPartnerReferralDto[]> {
    const rows = await this.repo.findReferralsByPartner(partnerId);
    return rows.map((r) => ({
      id: r.id,
      orderId: r.orderId,
      partnerId: r.partnerId,
      studentName: r.order.user.name,
      courseTitle: r.order.items.map((i) => i.titleSnapshot).join(", "),
      courseTitles: r.order.items.map((i) => i.titleSnapshot),
      orderTotalCents: r.order.totalCents,
      currency: r.order.currency,
      commissionCents: r.commissionCents,
      reversedCents: r.reversedCents,
      status: r.status,
      campaignCode: r.order.campaignCode,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  // ── course assignments + members (partner-authenticated) ─────────────────
  /** A suspended (or otherwise non-approved) partner keeps their `DeliveryPartner`
   *  row, but every self-service action must stop working immediately — the
   *  frontend already hides these, but that's cosmetic only, so it's enforced
   *  here too. */
  async myCourseAssignments(user: RequestUser): Promise<DeliveryPartnerCourseAssignmentDto[]> {
    const partner = await this.repo.findPartnerByUserId(user.id);
    if (!partner || partner.status !== "APPROVED") return [];
    return this.listCourseAssignments(partner.id);
  }

  /** Every direct-invite member across all of the partner's course
   *  assignments — the partner-wide counterpart to listMembers (which is
   *  scoped to one courseAssignmentId at a time for the per-course dialog). */
  async myMembers(user: RequestUser): Promise<DeliveryPartnerMemberDto[]> {
    const partner = await this.repo.findPartnerByUserId(user.id);
    if (!partner || partner.status !== "APPROVED") return [];
    const rows = await this.repo.findMembersForPartner(partner.id);
    return rows.map((r) => ({
      id: r.id,
      courseAssignmentId: r.courseAssignmentId,
      userId: r.userId,
      name: r.user?.name ?? r.name,
      email: r.email,
      joinedAt: r.joinedAt.toISOString(),
      courseTitle: r.courseAssignment.course.title,
    }));
  }

  /** Every pending direct invite across all of the partner's course
   *  assignments — the partner-wide counterpart to listInvitations. */
  async myInvitations(user: RequestUser): Promise<DeliveryPartnerInvitationDto[]> {
    const partner = await this.repo.findPartnerByUserId(user.id);
    if (!partner || partner.status !== "APPROVED") return [];
    const rows = await this.repo.findInvitationsForPartner(partner.id);
    return rows.map((r) => ({
      id: r.id,
      courseAssignmentId: r.courseAssignmentId,
      email: r.email,
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      courseTitle: r.courseAssignment.course.title,
    }));
  }

  /** Confirms the caller actually owns this course assignment before letting
   *  them invite/list/remove against it — every partner-authenticated
   *  endpoint below goes through this first. Returns the full partner row
   *  (not just its id) since inviteMember needs the partner's name for the
   *  invite email. Also re-checks `status === APPROVED` here (not just at the
   *  page level) so a suspended partner can't keep managing members via a
   *  direct API call once their dashboard access is revoked. */
  private async assertOwnAssignment(user: RequestUser, courseAssignmentId: string) {
    const partner = await this.repo.findPartnerByUserId(user.id);
    if (!partner) throw new ForbiddenException("Not a delivery partner");
    if (partner.status !== "APPROVED") {
      throw new ForbiddenException("Your delivery partner account is not active");
    }
    const assignment = await this.repo.findCourseAssignmentById(courseAssignmentId);
    if (!assignment || assignment.partnerId !== partner.id) {
      throw new NotFoundException("Course assignment not found");
    }
    return { partner, assignment };
  }

  async inviteMember(
    user: RequestUser,
    courseAssignmentId: string,
    input: InvitePartnerMemberInput,
  ): Promise<DeliveryPartnerInvitationDto> {
    const { partner, assignment } = await this.assertOwnAssignment(user, courseAssignmentId);
    if (assignment.memberCap > 0 && assignment.usedSeats >= assignment.memberCap) {
      throw new BadRequestException("No seats remaining for this course");
    }
    const email = input.email.toLowerCase();
    if (await this.repo.findActiveMemberByEmail(courseAssignmentId, email))
      throw new ConflictException("This student is already a member.");
    if (await this.repo.findPendingInvitation(courseAssignmentId, email))
      throw new ConflictException("This student has already been invited.");
    const token = randomUUID();
    const invitation = await this.repo.runTransaction(async (tx) => {
      const created = await this.repo.createInvitation(
        {
          courseAssignmentId,
          email,
          token,
          expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        },
        tx,
      );
      await this.repo.incrementTotalInvitesSent(courseAssignmentId, tx);
      return created;
    });
    // Deliver the join link. Non-blocking, same as OrganizationsService.invite
    // — the partner still gets the invitation (with token) back so the link
    // can be copied if email delivery fails.
    this.email
      .sendPartnerMemberInvite(email, partner.user.name, assignment.course.title, token)
      .catch(() => {});
    // If the invited email already belongs to a platform user, also surface
    // the invite in their in-app notification feed, not just via email —
    // mirrors OrganizationsService.invite's ORG_INVITE_RECEIVED. The href
    // lands them on the standalone claim page (join/partner/[token]/page.tsx)
    // — accept/decline only ever happens there, never sprung open just from
    // landing on the dashboard.
    const existingUser = await this.repo.findUserByEmail(email);
    void this.audit.record({
      actorUserId: user.id,
      action: "DELIVERY_PARTNER_INVITE_CREATED",
      entity: "DeliveryPartnerInvitation",
      entityId: invitation.id,
      affectedUserId: existingUser?.id ?? null,
      metadata: { courseAssignmentId, email },
    });
    if (existingUser) {
      void this.notifications
        .notify({
          userId: existingUser.id,
          event: "DELIVERY_PARTNER_INVITE_RECEIVED",
          title: "Course invitation",
          body: `${partner.user.name} has given you free access to ${assignment.course.title}.`,
          href: `/join/partner/${token}`,
          skipEmail: true,
        })
        .catch(() => undefined);
    }
    return {
      id: invitation.id,
      courseAssignmentId: invitation.courseAssignmentId,
      email: invitation.email,
      expiresAt: invitation.expiresAt.toISOString(),
      createdAt: invitation.createdAt.toISOString(),
      courseTitle: assignment.course.title,
    };
  }

  async listInvitations(
    user: RequestUser,
    courseAssignmentId: string,
  ): Promise<DeliveryPartnerInvitationDto[]> {
    const { assignment } = await this.assertOwnAssignment(user, courseAssignmentId);
    const rows = await this.repo.findActiveInvitationsForAssignment(courseAssignmentId);
    return rows.map((r) => ({
      id: r.id,
      courseAssignmentId: r.courseAssignmentId,
      email: r.email,
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      courseTitle: assignment.course.title,
    }));
  }

  async listMembers(
    user: RequestUser,
    courseAssignmentId: string,
  ): Promise<DeliveryPartnerMemberDto[]> {
    const { assignment } = await this.assertOwnAssignment(user, courseAssignmentId);
    const rows = await this.repo.findMembersForAssignment(courseAssignmentId);
    return rows.map((r) => ({
      id: r.id,
      courseAssignmentId: r.courseAssignmentId,
      userId: r.userId,
      name: r.user?.name ?? r.name,
      email: r.email,
      joinedAt: r.joinedAt.toISOString(),
      courseTitle: assignment.course.title,
    }));
  }

  async revokeInvitation(user: RequestUser, inviteId: string): Promise<{ ok: true }> {
    const invite = await this.repo.findInvitationById(inviteId);
    if (!invite) throw new NotFoundException("Invitation not found");
    await this.assertOwnAssignment(user, invite.courseAssignmentId);
    await this.repo.deleteInvitation(inviteId);
    void this.audit.record({
      actorUserId: user.id,
      action: "DELIVERY_PARTNER_INVITE_REVOKED",
      entity: "DeliveryPartnerInvitation",
      entityId: inviteId,
      metadata: { courseAssignmentId: invite.courseAssignmentId, email: invite.email },
    });
    return { ok: true };
  }

  /** Deliberately does NOT free the removed member's seat — once accepted, a
   *  seat is spent for good, so a partner can't cycle members through a
   *  capped course to invite more people than the cap allows. `usedSeats`
   *  only ever increases (see claimInvitation), same one-way convention as
   *  totalInvitesSent. */
  async removeMember(
    user: RequestUser,
    memberId: string,
    reason?: string,
  ): Promise<{ ok: true }> {
    const member = await this.repo.findMember(memberId);
    if (!member) throw new NotFoundException("Member not found");
    const { assignment } = await this.assertOwnAssignment(user, member.courseAssignmentId);
    const trimmedReason = reason?.trim() || null;
    await this.repo.softRemoveMember(memberId, user.id, trimmedReason);
    void this.audit.record({
      actorUserId: user.id,
      action: "DELIVERY_PARTNER_MEMBER_REMOVED",
      entity: "DeliveryPartnerMember",
      entityId: memberId,
      affectedUserId: member.userId,
      metadata: { courseAssignmentId: assignment.id, reason: trimmedReason },
    });
    return { ok: true };
  }

  // ── admin (platform-admin only; see AdminService.studentMemberships) ────
  /** Every partner-course membership — current + past — this student has
   *  ever had, mapped to the shared admin DTO shape. */
  async adminMembershipHistory(userId: string): Promise<AdminMembershipEntryDto[]> {
    const rows = await this.repo.findMembershipHistoryForUser(userId);
    const removedByIds = [...new Set(rows.map((r) => r.removedBy).filter((id): id is string => !!id))];
    const actors = removedByIds.length ? await this.repo.findUsersByIds(removedByIds) : [];
    const actorById = new Map(actors.map((a) => [a.id, a.name]));
    return rows.map((r) => ({
      id: r.courseAssignmentId,
      kind: "DELIVERY_PARTNER_COURSE" as const,
      partnerName: r.courseAssignment.partner.user.name,
      courseTitle: r.courseAssignment.course.title,
      joinedAt: r.joinedAt.toISOString(),
      removedAt: r.removedAt?.toISOString() ?? null,
      removedBy: r.removedBy
        ? { id: r.removedBy, name: actorById.get(r.removedBy) ?? "Unknown" }
        : null,
      removedReason: r.removedReason,
    }));
  }

  /** Restores the most recently removed membership for this student against
   *  this course assignment. Doesn't touch usedSeats — removal never freed
   *  the seat in the first place (see removeMember), so restoring doesn't
   *  re-spend it. Always succeeds regardless of the assignment's memberCap —
   *  mirrors OrganizationsService.adminRestoreMember; see its doc comment for
   *  the reasoning. */
  async adminRestoreMember(
    studentUserId: string,
    courseAssignmentId: string,
    adminUserId: string,
  ): Promise<{ ok: true }> {
    const removed = await this.repo.findMostRecentRemovedMembership(studentUserId, courseAssignmentId);
    if (!removed)
      throw new NotFoundException("No removed membership found for this student in this course");

    const assignment = await this.repo.findCourseAssignmentById(courseAssignmentId);
    if (!assignment) throw new NotFoundException("Course assignment not found");

    await this.repo.runTransaction(async (tx) => {
      await this.repo.restoreMember(removed.id, tx);
      await this.audit.record(
        {
          actorUserId: adminUserId,
          action: "ADMIN_RESTORE_PARTNER_MEMBER",
          entity: "DeliveryPartnerMember",
          entityId: removed.id,
          affectedUserId: studentUserId,
          metadata: { courseAssignmentId },
        },
        tx,
      );
    });

    void this.notifications
      .notify({
        userId: studentUserId,
        event: "DELIVERY_PARTNER_MEMBER_RESTORED",
        title: "Access restored",
        body: `A GRS Learning admin restored your access to ${assignment.course.title}.`,
        href: "/dashboard",
      })
      .catch(() => undefined);

    return { ok: true };
  }

  // ── invitation claim (public preview + authenticated accept) ─────────────
  /** Public: minimal invitation info for the join page (prefill + validity).
   *  The token is an unguessable secret, so returning the invited email is safe. */
  async invitationInfo(token: string): Promise<PartnerInvitationInfoDto> {
    const invite = await this.repo.findInvitationByToken(token);
    const valid =
      !!invite && !invite.claimedAt && !invite.declinedAt && invite.expiresAt > new Date();
    return {
      valid,
      email: invite?.email ?? null,
      courseTitle: invite?.courseAssignment.course.title ?? null,
      partnerName: invite?.courseAssignment.partner.user.name ?? null,
    };
  }

  /** A logged-in user claims an invitation, becoming a member of that one
   *  course assignment + consuming a seat. Access itself is resolved at read
   *  time (see findMemberCoursesForUser) — no separate grant flag.
   *
   *  Requires the currently logged-in account's email to match the invited
   *  address — same rule as OrganizationsService.claimInvitation, and for the
   *  same reason: otherwise a different logged-in user on the same browser
   *  could take a seat meant for someone else. */
  async claimInvitation(user: RequestUser, token: string): Promise<DeliveryPartnerCourseAssignmentDto> {
    const invite = await this.repo.findInvitationByTokenPlain(token);
    if (!invite || invite.claimedAt || invite.declinedAt || invite.expiresAt < new Date()) {
      throw new BadRequestException("Invalid or expired invitation");
    }
    const dbUser = await this.repo.findUserByIdOrThrow(user.id);
    if (dbUser.email.toLowerCase() !== invite.email.toLowerCase()) {
      throw new ForbiddenException(
        `This invitation was sent to ${invite.email} — log in with that account to accept it.`,
      );
    }

    const assignment = await this.repo.runTransaction(async (tx) => {
      const current = await this.repo.findCourseAssignmentById(invite.courseAssignmentId, tx);
      if (!current) throw new NotFoundException("Course assignment not found");
      if (current.memberCap > 0 && current.usedSeats >= current.memberCap) {
        throw new BadRequestException("This course is full");
      }
      await this.repo.upsertMember(invite.courseAssignmentId, user.id, dbUser.email, dbUser.name, tx);
      await this.repo.incrementUsedSeats(invite.courseAssignmentId, tx);
      await this.repo.markInvitationClaimed(token, tx);

      const partner = await this.repo.findPartnerById(current.partnerId, tx);
      if (partner) {
        await this.notifications.notify(
          {
            userId: partner.userId,
            event: "DELIVERY_PARTNER_MEMBER_JOINED",
            title: "New member joined",
            body: `${dbUser.name} joined ${current.course.title} through your invite.`,
            href: "/delivery-partner/referrals?tab=direct-invites",
            skipEmail: true,
          },
          tx,
        );
      }
      return current;
    });

    return this.toAssignmentDto(assignment);
  }

  /** The invited person turning down an invite — mirrors
   *  OrganizationsService.declineInvitation: no seat is consumed, so this
   *  doesn't need the email-match check claim does; it just stops the token
   *  from being claimable and lets the partner know not to expect this
   *  member. */
  async declineInvitation(token: string): Promise<{ ok: true }> {
    const invite = await this.repo.findInvitationByTokenPlain(token);
    if (!invite || invite.claimedAt || invite.declinedAt || invite.expiresAt < new Date()) {
      throw new BadRequestException("Invalid or expired invitation");
    }
    const assignment = await this.repo.findCourseAssignmentById(invite.courseAssignmentId);
    if (!assignment) throw new NotFoundException("Course assignment not found");
    await this.repo.markInvitationDeclined(token);

    const partner = await this.repo.findPartnerById(assignment.partnerId);
    if (partner) {
      void this.notifications
        .notify({
          userId: partner.userId,
          event: "DELIVERY_PARTNER_INVITE_DECLINED",
          title: "Invitation declined",
          body: `${invite.email} declined the invitation to join ${assignment.course.title}.`,
          href: "/delivery-partner/referrals?tab=direct-invites",
        })
        .catch(() => undefined);
    }

    return { ok: true };
  }

  /** Every course the current user has access to via a delivery partner —
   *  powers the "From your delivery partners" section on the main student
   *  dashboard (DashboardClient), grouped by partner. */
  async myGrantedCourses(user: RequestUser): Promise<PartnerGrantedCourseDto[]> {
    const rows = await this.repo.findMemberCoursesForUser(user.id);
    return rows.map((r) => ({
      courseAssignmentId: r.courseAssignmentId,
      partnerName: r.courseAssignment.partner.user.name,
      course: toCourseSummary(r.courseAssignment.course),
      joinedAt: r.joinedAt.toISOString(),
      partnerSuspended: r.courseAssignment.partner.status !== "APPROVED",
    }));
  }

  // ── admin ──────────────────────────────────────────────────────────────
  async listApplications(
    query: AdminDeliveryPartnerApplicationQuery,
  ): Promise<Paginated<DeliveryPartnerApplicationDto>> {
    const where: Prisma.DeliveryPartnerApplicationWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: "insensitive" } },
              { email: { contains: query.q, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.repo.findApplicationsPage(
      where,
      query.page,
      query.pageSize,
    );
    return {
      items: await Promise.all(rows.map((a) => this.toAppDto(a))),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async applicationStats(): Promise<DeliveryPartnerApplicationStatsDto> {
    const [pending, approved, rejected] = await this.repo.applicationStatusCounts();
    return { pending, approved, rejected };
  }

  async listPartners(query: AdminDeliveryPartnerQuery): Promise<Paginated<DeliveryPartnerDto>> {
    const where: Prisma.DeliveryPartnerWhereInput = query.q
      ? {
          OR: [
            { user: { name: { contains: query.q, mode: "insensitive" } } },
            { user: { email: { contains: query.q, mode: "insensitive" } } },
          ],
        }
      : {};
    const [rows, total] = await this.repo.findPartnersPage(where, query.page, query.pageSize);
    return {
      items: await Promise.all(rows.map((a) => this.toDto(a))),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async updatePartner(partnerId: string, input: UpdatePartnerInput): Promise<DeliveryPartnerDto> {
    const before = await this.repo.findPartnerById(partnerId);
    const a = await this.repo.updatePartner(partnerId, {
      commissionPercent: input.commissionPercent,
      status: input.status,
    });
    if (
      before &&
      input.commissionPercent !== undefined &&
      input.commissionPercent !== before.commissionPercent
    ) {
      void this.notifications
        .notify({
          userId: a.userId,
          event: "DELIVERY_PARTNER_COMMISSION_CHANGED",
          title: "Commission rate updated",
          body: `Your commission rate is now ${input.commissionPercent}%.`,
          href: "/delivery-partner/earnings",
        })
        .catch(() => undefined);
    }
    return this.toDto(a);
  }

  async reviewApplication(
    appId: string,
    input: ReviewPartnerApplicationInput,
  ): Promise<DeliveryPartnerApplicationDto> {
    const app = await this.repo.findApplicationById(appId);
    if (!app) throw new NotFoundException("Application not found");
    if (app.status !== "PENDING") throw new ConflictException("This application has already been reviewed");

    const result = await this.repo.runTransaction(async (tx) => {
      const updated = await this.repo.updateApplication(
        appId,
        { status: input.status, reviewedAt: new Date(), note: input.note },
        tx,
      );
      if (input.status === "APPROVED" && app.userId) {
        await this.repo.updateUserRole(app.userId, "DELIVERY_PARTNER", tx);
        await this.repo.upsertDeliveryPartner(
          app.userId,
          input.commissionPercent ?? 10,
          app.country ?? "",
          tx,
        );
      }
      return updated;
    });

    if (app.userId) {
      const approved = result.status === "APPROVED";
      const approvedBody = result.note
        ? `You're approved as a delivery partner — your referral code is ready. ${result.note}`
        : "You're approved as a delivery partner — your referral code is ready.";
      void this.notifications
        .notify({
          userId: app.userId,
          event: approved
            ? "DELIVERY_PARTNER_APPLICATION_APPROVED"
            : "DELIVERY_PARTNER_APPLICATION_REJECTED",
          title: approved ? "Delivery partner application approved" : "Delivery partner application update",
          // The schema requires `note` on a REJECTED review, so this is
          // always the admin's actual reason, never a generic fallback.
          body: approved ? approvedBody : (result.note ?? ""),
          href: approved ? "/delivery-partner/campaigns" : "/partner",
        })
        .catch(() => undefined);
    }

    return this.toAppDto(result);
  }

  // ── course assignment (admin-only; mirrors OrganizationsService's) ───────
  /** Sets the per-course member cap at assignment time (decision #4/#5 in
   *  DELIVERY_PARTNER_MEMBER_FLOW_PLAN.md §3) — unlike org seats, this is
   *  scoped to one course-assignment, not the whole partner. */
  async assignCourse(
    partnerId: string,
    input: AssignPartnerCourseInput,
  ): Promise<DeliveryPartnerCourseAssignmentDto> {
    const partner = await this.repo.findPartnerById(partnerId);
    if (!partner) throw new NotFoundException("Delivery partner not found");
    const course = await this.repo.findCourseStatus(input.courseId);
    if (!course) throw new NotFoundException("Course not found");
    if (course.status !== "PUBLISHED" || course.archivedAt) {
      throw new BadRequestException("Publish and restore this course before assigning it to a delivery partner");
    }
    // Org-private courses are seat-gated to their organization only.
    if (course.ownerOrgId) {
      throw new BadRequestException("This course belongs to an organization and is private to it");
    }
    if (await this.repo.findCourseAssignment(input.courseId, partnerId)) {
      throw new BadRequestException("This course is already assigned to this partner");
    }
    const row = await this.repo.createCourseAssignment(input.courseId, partnerId, input.memberCap);
    return this.toAssignmentDto(row);
  }

  async listCourseAssignments(partnerId: string): Promise<DeliveryPartnerCourseAssignmentDto[]> {
    const rows = await this.repo.findCourseAssignmentsForPartner(partnerId);
    return rows.map((r) => this.toAssignmentDto(r));
  }

  async updateCourseAssignment(
    partnerId: string,
    courseId: string,
    input: UpdatePartnerCourseAssignmentInput,
  ): Promise<DeliveryPartnerCourseAssignmentDto> {
    const assignment = await this.repo.findCourseAssignment(courseId, partnerId);
    if (!assignment) throw new NotFoundException("Course is not assigned to this partner");
    const row = await this.repo.updateCourseAssignmentCap(assignment.id, input.memberCap);
    return this.toAssignmentDto(row);
  }

  async unassignCourse(partnerId: string, courseId: string): Promise<{ ok: true }> {
    const assignment = await this.repo.findCourseAssignment(courseId, partnerId);
    if (!assignment) throw new NotFoundException("Course is not assigned to this partner");
    await this.repo.deleteCourseAssignment(assignment.id);
    return { ok: true };
  }

  // ── referral attribution (called from checkout / fulfillment) ───────────
  /** Whether a campaign is currently redeemable: owning partner approved, and
   *  the campaign itself reads "active" (not disabled/scheduled/expired/
   *  limit-reached). Shared with CheckoutService's quote-time validation via
   *  campaignStatus, so the two never disagree about what "usable" means. */
  private isCampaignUsable(campaign: {
    active: boolean;
    startDate: Date;
    endDate: Date;
    usageLimit: number;
    usageCount: number;
    partner: { status: string };
  }): boolean {
    return (
      campaign.partner.status === "APPROVED" &&
      campaignStatus(campaign) === "active"
    );
  }

  /** Resolves a checkout-time campaign code to its (partner, campaign) pair —
   *  the only delivery-partner attribution mechanism. Returns null for an
   *  unknown, inactive, expired, or limit-reached code. */
  private async resolveCampaign(campaignCode?: string | null) {
    if (!campaignCode) return null;
    const campaign = await this.repo.findCampaignByCode(campaignCode.trim().toUpperCase());
    if (!campaign || !this.isCampaignUsable(campaign)) return null;
    return { partner: campaign.partner, campaign };
  }

  /** Attaches a pending referral to a freshly-created order when it used a
   *  delivery-partner campaign code. No earnings are credited until the order
   *  is paid (see confirmReferral). A no-op when the code doesn't resolve. */
  async createPendingReferral(orderId: string, campaignCode?: string | null): Promise<void> {
    const resolved = await this.resolveCampaign(campaignCode);
    if (!resolved) return;
    const { partner, campaign } = resolved;

    const order = await this.repo.findOrderTotalById(orderId);
    if (!order) return;

    const exists = await this.repo.findReferralByOrderId(orderId);
    if (exists) return;

    const commissionCents = Math.round(
      order.totalCents * (partner.commissionPercent / 100),
    );
    await this.repo.createPendingReferralTx(
      partner.id,
      orderId,
      commissionCents,
      campaign.id,
      campaign.code,
      partner.commissionPercent,
    );
  }

  /** Confirms a referral once its order is paid, crediting the partner's
   *  pending/total earnings — and, if this referral came from a campaign
   *  code, counting one redemption against its usageLimit (never at
   *  checkout-session time, so an abandoned cart can't consume a capped
   *  campaign's seats). Idempotent: only a PENDING referral is credited.
   *
   *  Pass the fulfilment transaction as `tx` so the order turning PAID and
   *  its commission are committed together; the returned notice is then sent
   *  by the caller with `notifyReferralConfirmed` once that commits. */
  async confirmReferralInTx(orderId: string, tx?: Db): Promise<ReferralConfirmedNotice | null> {
    const referral = await this.repo.findReferralByOrderId(orderId, tx);
    if (!referral || referral.status !== "PENDING") return null;
    const confirmed = await this.repo.confirmReferralTx(
      orderId,
      referral.partnerId,
      referral.commissionCents,
      referral.order.campaignId,
      tx,
    );
    return confirmed
      ? { partnerUserId: referral.partner.userId, commissionCents: referral.commissionCents }
      : null;
  }

  /** In-app notice for a confirmed referral. Fire-and-forget: the
   *  commission is already committed, so a failed notice must not fail the
   *  payment that triggered it. */
  notifyReferralConfirmed(notice: ReferralConfirmedNotice | null): void {
    if (!notice) return;
    void this.notifications
      .notify({
        userId: notice.partnerUserId,
        event: "REFERRAL_CONFIRMED",
        title: "Referral confirmed",
        // Commission is always held in AUD (legacy rows converted at cutover).
        body: `A referral you sent just converted — ${formatAud(notice.commissionCents)} commission pending.`,
        href: "/delivery-partner/referrals",
      })
      .catch(() => undefined);
  }

  /** Standalone confirm (own transaction) + notice. */
  async confirmReferral(orderId: string): Promise<void> {
    this.notifyReferralConfirmed(await this.confirmReferralInTx(orderId));
  }

  /** A duplicate payment is returned as store credit and never fulfilled,
   *  so its referral can never earn — close it instead of leaving it
   *  PENDING forever. Runs inside the fulfilment transaction. */
  async closeUnearnedReferral(orderId: string, tx: Db): Promise<void> {
    await this.repo.closePendingReferral(orderId, tx);
  }

  // ── campaigns (admin-created; discount + commission at checkout) ─────────
  /** Admin-only: creates a new campaign for an approved partner. A partner
   *  may hold any number of campaigns, including several active ones with
   *  overlapping or identical date ranges — each is redeemed by its own
   *  distinct code, so there's no ambiguity at checkout regardless of how
   *  many are live at once. */
  /** Validates every id in `courseIds` exists and is PUBLISHED — a campaign
   *  can discount any published course in the catalog, independent of
   *  whether that course is assigned to this (or any) partner. */
  private async assertCoursesPublished(courseIds: string[]): Promise<void> {
    if (courseIds.length === 0) return;
    const count = await this.repo.countPublishedCourses(courseIds);
    if (count !== new Set(courseIds).size) {
      throw new BadRequestException("One or more selected courses could not be found");
    }
  }

  async createCampaign(
    partnerId: string,
    input: CreatePartnerCampaignInput,
  ): Promise<DeliveryPartnerCampaignDto> {
    const partner = await this.repo.findPartnerById(partnerId);
    if (!partner) throw new NotFoundException("Delivery partner not found");
    if (partner.status !== "APPROVED") {
      throw new BadRequestException("Only an approved partner can have a campaign");
    }
    const courseIds = input.scope === "SPECIFIC" ? [...new Set(input.courseIds ?? [])] : [];
    await this.assertCoursesPublished(courseIds);
    const row = await this.repo.createCampaign(partnerId, this.generateCampaignCode(), {
      discountPercent: input.discountPercent,
      startDate: input.startDate,
      endDate: input.endDate,
      usageLimit: input.usageLimit,
      scope: input.scope,
      courseIds,
    });
    return this.toCampaignDto(row);
  }

  async listCampaigns(partnerId: string): Promise<DeliveryPartnerCampaignDto[]> {
    const rows = await this.repo.findCampaignsForPartner(partnerId);
    return rows.map((r) => this.toCampaignDto(r));
  }

  async updateCampaign(
    partnerId: string,
    campaignId: string,
    input: UpdatePartnerCampaignInput,
  ): Promise<DeliveryPartnerCampaignDto> {
    const campaign = await this.repo.findCampaignById(campaignId);
    if (!campaign || campaign.partnerId !== partnerId) {
      throw new NotFoundException("Campaign not found");
    }
    // Merge against the DB row, not just the partial input — a PATCH that
    // only sends courseIds (scope unchanged) must still be validated against
    // whatever the campaign's *current* scope actually is, and vice versa.
    const nextScope = input.scope ?? campaign.scope;
    let courseIds: string[] | undefined;
    if (input.scope !== undefined || input.courseIds !== undefined) {
      courseIds =
        nextScope === "SPECIFIC"
          ? [...new Set(input.courseIds ?? campaign.campaignCourses.map((cc) => cc.courseId))]
          : [];
      if (nextScope === "SPECIFIC" && courseIds.length === 0) {
        throw new BadRequestException("Select at least one course for a course-specific campaign");
      }
      await this.assertCoursesPublished(courseIds);
    }
    const row = await this.repo.updateCampaign(
      campaignId,
      {
        discountPercent: input.discountPercent,
        startDate: input.startDate,
        endDate: input.endDate,
        usageLimit: input.usageLimit,
        active: input.active,
        scope: input.scope,
      },
      courseIds,
    );
    return this.toCampaignDto(row);
  }

  /** Blocked once a campaign has any redemptions — same "don't delete
   *  accounting-relevant records" rule as DELETE /admin/users. Deactivate
   *  (`active: false`) is the normal way to stop a used campaign. */
  async deleteCampaign(partnerId: string, campaignId: string): Promise<{ ok: true }> {
    const campaign = await this.repo.findCampaignById(campaignId);
    if (!campaign || campaign.partnerId !== partnerId) {
      throw new NotFoundException("Campaign not found");
    }
    if (campaign.usageCount > 0) {
      throw new BadRequestException(
        "This campaign has already been used and can't be deleted — deactivate it instead",
      );
    }
    await this.repo.deleteCampaign(campaignId);
    return { ok: true };
  }

  /** Partner-facing: own campaign history (current + past), newest first. */
  async myCampaigns(user: RequestUser): Promise<DeliveryPartnerCampaignDto[]> {
    const partner = await this.repo.findPartnerIdByUserId(user.id);
    if (!partner) return [];
    return this.listCampaigns(partner.id);
  }

  private generateCampaignCode(): string {
    return `CMP-${randomUUID().slice(0, 6).toUpperCase()}`;
  }

  /** Validates a campaign code against the cart's lines — same shape as
   *  CouponsService.evaluate so CheckoutService.quote can treat the two
   *  symmetrically. A GLOBAL campaign discounts the whole cart; a SPECIFIC
   *  one discounts only the lines whose courseId it covers (a partial
   *  overlap still validates — see validatePartnerCampaign's doc comment). */
  async evaluateCampaign(
    code: string,
    lines: { courseId: string; priceCents: number }[],
  ): Promise<{ result: PartnerCampaignResult; discountCents: number; eligibleCourseIds: string[] }> {
    const row = await this.repo.findCampaignByCode(code.trim().toUpperCase());
    const like: PartnerCampaignLike | null = row
      ? {
          code: row.code,
          partnerName: row.partner.user.name,
          discountPercent: row.discountPercent,
          startDate: row.startDate,
          endDate: row.endDate,
          active: row.active,
          usageLimit: row.usageLimit,
          usageCount: row.usageCount,
          partnerApproved: row.partner.status === "APPROVED",
          scope: row.scope,
          courseIds: row.campaignCourses.map((cc) => cc.courseId),
        }
      : null;
    const cartCourseIds = lines.map((l) => l.courseId);
    const result = validatePartnerCampaign(like, cartCourseIds);
    if (!result.ok || !like) return { result, discountCents: 0, eligibleCourseIds: [] };
    const eligibleCourseIds = eligibleCampaignCourseIds(like, cartCourseIds);
    const eligibleCents = lines
      .filter((l) => eligibleCourseIds.includes(l.courseId))
      .reduce((s, l) => s + l.priceCents, 0);
    const discountCents = partnerCampaignDiscountCents(like, eligibleCents);
    return { result, discountCents, eligibleCourseIds };
  }
}

/** Bytes → "1.2 MB" style. Mirrors the identical helper in InstructorService. */
function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIdx]}`;
}
