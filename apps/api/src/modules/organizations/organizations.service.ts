import { OrgApplicationLinks } from "./org-application-links";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { ORG_SUSPENDED_GROWTH_MESSAGE, isOrgAccessLocked, parsePartnerCustomFields } from "@grslearning/shared";
import { findFreePlan, lockOrg, planLimitsData } from "../billing/org-plan";
import type {
  AdminMembershipEntryDto,
  AssignOrgCourseInput,
  CreateOrganizationInput,
  CreateOrganizationResultDto,
  InviteOrgMemberInput,
  MyOrganizationDto,
  OrganizationDto,
  OrganizationApplicationDto,
  OrganizationApplicationStatusDto,
  UpdateOrganizationInput,
  CustomPlanRequestDetailsDto,
} from "@grslearning/shared";
import type { RequestUser } from "../../common/decorators/decorators";
import { PrismaService } from "../../prisma/prisma.service";
import { orgCourseUsage } from "./org-course-usage";
import { AuditService } from "../../common/audit/audit.service";
import { EmailService } from "../email/email.service";
import {
  NotificationsService,
  type NotifyInput,
} from "../notifications/notifications.service";
import { AdminService } from "../admin/admin.service";
import { toCourseSummary } from "../courses/course.mapper";
import { CoursesService } from "../courses/courses.service";
import { STORAGE_DRIVER } from "../storage/storage.constants";
import type { StorageDriver } from "../storage/storage.driver";
import {
  OrganizationsRepository,
  type MyOrgRow,
  type OrgRow,
} from "./organizations.repository";

function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: OrganizationsRepository,
    private readonly email: EmailService,
    private readonly notifications: NotificationsService,
    @Inject(forwardRef(() => AdminService)) private readonly admin: AdminService,
    private readonly audit: AuditService,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    private readonly courses: CoursesService,
    private readonly applicationLinks: OrgApplicationLinks,
  ) {}

  /** `forAdmin`: the viewer is a platform admin. Only they get the estimated
   *  price inside a custom plan request. */
  private toDto(o: OrgRow, forAdmin = false): OrganizationDto {
    // Learners keep their seat in joining order; anyone past the plan's seat
    // count is paused (same rule as EnrollmentRepository.findSeatPausedOrgIds).
    let learnerIndex = 0;
    const seatPaused = new Map(
      o.members.map((m) => [m.id, m.role === "MEMBER" && learnerIndex++ >= o.seatCount]),
    );
    return {
      id: o.id,
      slug: o.slug,
      name: o.name,
      domain: o.domain,
      logoUrl: o.logoUrl,
      adminEmail: o.adminEmail,
      status: o.status,
      suspensionMode: o.suspensionMode,
      accessLocksAt: o.accessLocksAt?.toISOString() ?? null,
      accessLocked: isOrgAccessLocked({
        status: o.status,
        accessLocksAt: o.accessLocksAt,
      }),
      seatCount: o.seatCount,
      usedSeats: o.usedSeats,
      totalInvitesSent: o.totalInvitesSent,
      createdAt: o.createdAt.toISOString(),
      members: o.members.map((m) => ({
        id: m.id,
        orgId: m.orgId,
        userId: m.userId,
        name: m.name,
        email: m.email,
        role: m.role,
        title: m.title,
        joinedAt: m.joinedAt.toISOString(),
        seatPaused: seatPaused.get(m.id) ?? false,
      })),
      assignedCourseCount: o._count.courseAssignments,
      courseUploadEnabled: o.courseUploadEnabled,
      courseLimit: o.courseLimit,
      courseMinutesLimit: o.courseMinutesLimit,
      staffLimit: o.staffLimit,
      storageGbLimit: o.storageGbLimit,
      streamingGbMonthly: o.streamingGbMonthly,
      uploadMinutesMonthly: o.uploadMinutesMonthly,
      planId: o.planId,
      planName: o.plan.name,
      planIsFree: o.plan.isFree,
      planPeriodEnd: o.planPeriodEnd?.toISOString() ?? null,
      requestedSeats: o.requestedSeats,
      customPlanRequestedAt: o.customPlanRequestedAt?.toISOString() ?? null,
      customPlanRequestNote: o.customPlanRequestNote,
      customPlanRequestDetails: forAdmin ? ((o.customPlanRequestDetails as CustomPlanRequestDetailsDto | null) ?? null) : null,
    };
  }

  /** For any member, learners included — never the full toDto. */
  private toMyDto(o: MyOrgRow): MyOrganizationDto {
    return {
      id: o.id,
      slug: o.slug,
      name: o.name,
      accessLocked: isOrgAccessLocked(o),
      assignedCourseCount: o._count.courseAssignments,
    };
  }

  private async withCourseUsage(dtos: OrganizationDto[]): Promise<OrganizationDto[]> {
    const usage = await orgCourseUsage(this.prisma, dtos.map((d) => d.id));
    return dtos.map((d) => {
      const u = usage.get(d.id)!;
      return {
        ...d,
        courseUsage: {
          courses: u.courses,
          publishedCourses: u.publishedCourses,
          minutes: Math.ceil(u.seconds / 60),
        },
      };
    });
  }

  /** Write to each current org admin's feed in the same transaction as the
   * change. Queue email only after commit so rolled-back changes stay silent. */
  private async notifyOrgAdmins(
    orgId: string,
    input: Omit<NotifyInput, "userId">,
    tx: Prisma.TransactionClient,
  ): Promise<NotifyInput[]> {
    const members = await this.repo.findOrgAdminUserIds(orgId, tx);
    const notifications: NotifyInput[] = [];
    for (const userId of new Set(members.map((member) => member.userId).filter((id): id is string => !!id))) {
      const notification = { ...input, userId };
      await this.notifications.notify(notification, tx);
      notifications.push(notification);
    }
    return notifications;
  }

  private sendOrgNotificationEmails(inputs: NotifyInput[]): void {
    for (const input of inputs) {
      void this.notifications.notifyEmailAfterCommit(input).catch(() => undefined);
    }
  }

  private async uniqueSlug(base: string): Promise<string> {
    let slug = slugify(base) || "org";
    let n = 2;
    while (await this.repo.findOrgBySlug(slug)) {
      slug = `${slugify(base) || "org"}-${n++}`;
    }
    return slug;
  }

  /** Platform ADMIN can manage any org; an org's own ADMIN member can manage
   *  it — unless the org's access is currently locked by suspension, which
   *  even its own admin cannot lift (only the platform can reactivate).
   *  `allowStaff` opens read-only endpoints to the org's STAFF users. */
  private async assertOrgAdmin(user: RequestUser, idOrSlug: string, allowStaff = false): Promise<string> {
    const org = await this.getRow(idOrSlug);
    if (user.role === "ADMIN") return org.id;
    const member = await this.repo.findAdminMembership(org.id, user.id, allowStaff);
    if (!member) throw new ForbiddenException("Not an admin of this organization");
    if (isOrgAccessLocked(org))
      throw new ForbiddenException("This organization's access is currently suspended");
    return org.id;
  }

  /** Which courses a company gets is a platform decision, not something a
   *  customer's own admin can grant themselves — same policy as seats/status. */
  private async assertPlatformAdmin(user: RequestUser, idOrSlug: string) {
    if (user.role !== "ADMIN")
      throw new ForbiddenException(
        "Course assignments are managed by GRS Learning — contact support",
      );
    return this.getRow(idOrSlug);
  }

  /** Accepts either the org id or its slug (the web app routes by slug). */
  private getRow(idOrSlug: string) {
    return this.repo.findOrgBySlugOrId(idOrSlug).catch(() => {
      throw new NotFoundException("Organization not found");
    });
  }

  // ── platform admin ───────────────────────────────────────────────────────
  /**
   * Creates the org and provisions its admin account directly — a "your
   * organization is ready" email (they sign in with an emailed one-time code),
   * not the self-service invite/claim flow ordinary members use. The slug is generated from the
   * name; admins never type one.
   */
  async create(input: CreateOrganizationInput, reviewerId?: string): Promise<CreateOrganizationResultDto> {
    const adminEmail = input.adminEmail.toLowerCase();
    if (await this.repo.findUserByEmail(adminEmail))
      throw new BadRequestException(
        "This email already has a GRS Learning account — use a different admin email",
      );

    const slug = await this.uniqueSlug(input.name);
    const adminName = input.adminName?.trim() || adminEmail.split("@")[0];

    const org = await this.prisma.$transaction(async (tx) => {
      let requestedSeats: number | null = null;
      if (input.applicationId) {
        const { count } = await this.repo.reviewOrganizationApplication(input.applicationId, "APPROVED", reviewerId ?? null, null, tx);
        if (!count) throw new ConflictException("This application was already reviewed");
        // Keep the seat count the applicant asked for: it drives the upgrade prompt.
        const application = await tx.organizationApplication.findUnique({
          where: { id: input.applicationId },
          select: { seatCount: true },
        });
        requestedSeats = application?.seatCount ?? null;
      }
      // Every new org starts on the Free plan (limits copied from it).
      const free = await findFreePlan(tx);
      const created = await this.repo.createOrganizationWithAdmin(
        {
          name: input.name,
          slug,
          domain: input.domain,
          adminEmail,
          status: "TRIAL",
          ...planLimitsData(free),
          plan: { connect: { id: free.id } },
          planChangedAt: new Date(),
          requestedSeats,
        },
        { email: adminEmail, name: adminName },
        tx,
      );
      await this.notifyOrgAdmins(created.id, {
        event: "ORG_INVITE_RECEIVED",
        title: "Welcome to GRS Learning",
        body: `${created.name} is ready on GRS Learning and you're its admin. Invite your team and assign courses to get started.`,
        href: `/org/${created.slug}`,
        skipEmail: true, // the welcome email below already greets the new admin
      }, tx);
      return created;
    });

    let welcomeEmailSent = true;
    try {
      await this.email.sendOrgAdminWelcome(adminEmail, adminName, org.name);
    } catch {
      welcomeEmailSent = false;
    }

    return { ...this.toDto(org), welcomeEmailSent };
  }

  /** Public, read-only: the applicant's own status page. A wrong key and an
   *  unknown id give the same 404 so links can't be probed. */
  async applicationStatus(id: string, key: unknown): Promise<OrganizationApplicationStatusDto> {
    if (!this.applicationLinks.verify(id, key)) throw new NotFoundException("Application not found");
    const app = await this.repo.findOrganizationApplication(id);
    if (!app) throw new NotFoundException("Application not found");
    return {
      orgName: app.orgName,
      name: app.name,
      email: app.email,
      country: app.country,
      seatCount: app.seatCount,
      businessNumber: app.businessNumber,
      customFields: parsePartnerCustomFields(app.customFields),
      appliedAt: app.appliedAt.toISOString(),
      status: app.status,
      reviewedAt: app.reviewedAt?.toISOString() ?? null,
      note: app.status === "REJECTED" ? app.note : null,
    };
  }

  async listApplications(): Promise<OrganizationApplicationDto[]> {
    const rows = await this.repo.findPendingOrganizationApplications();
    return rows.map((r) => ({ ...r, customFields: parsePartnerCustomFields(r.customFields), appliedAt: r.appliedAt.toISOString() }));
  }

  async rejectApplication(id: string, note: string, reviewerId: string): Promise<{ ok: true }> {
    const app = await this.repo.findOrganizationApplication(id);
    if (!app) throw new NotFoundException("Application not found");
    const { count } = await this.repo.reviewOrganizationApplication(id, "REJECTED", reviewerId, note);
    if (!count) throw new ConflictException("This application was already reviewed");
    // No account exists yet, so email is the only channel.
    this.email
      .sendNotificationEmail(
        "ORG_APPLICATION_REJECTED", app.email, app.name,
        "Organization application update",
        `Your application for ${app.orgName} was not approved. Reason: ${note}`,
        this.applicationLinks.statusPath(app.id),
      )
      .catch(() => {});
    return { ok: true };
  }

  /** Refuses when deletion would take learner-facing data with it (authored
   *  courses, branded certificates) — suspend those orgs instead. */
  async remove(idOrSlug: string): Promise<{ ok: true }> {
    const org = await this.getRow(idOrSlug);
    const [courses, certificates, subscriptionOrders] = await this.repo.countDeletionBlockers(org.id);
    if (subscriptionOrders)
      throw new ConflictException(
        `${org.name} has subscription payments on record — suspend the organization instead of deleting it`,
      );
    if (courses)
      throw new ConflictException(
        `${org.name} owns ${courses} course${courses === 1 ? "" : "s"} — suspend the organization instead of deleting it`,
      );
    if (certificates)
      throw new ConflictException(
        `${org.name} has issued ${certificates} branded certificate${certificates === 1 ? "" : "s"} — suspend the organization instead of deleting it`,
      );
    await this.prisma.$transaction((tx) => this.repo.deleteOrganization(org.id, tx));
    return { ok: true };
  }

  async list(): Promise<OrganizationDto[]> {
    const rows = await this.repo.findManyOrganizations();
    const adminRows = await this.repo.findOrgAdminAvatarRows(
      rows.map((org) => org.id),
    );
    const adminByOrgId = new Map(adminRows.map((row) => [row.orgId, row]));
    const dtos = await Promise.all(
      rows.map(async (org) => {
        const admin = adminByOrgId.get(org.id);
        const adminAvatar = admin?.user?.avatarKey
          ? await this.storage
              .getUrl(admin.user.avatarKey)
              .catch(() => admin.user?.avatar ?? null)
          : admin?.user?.avatar ?? null;
        return {
          ...this.toDto(org, true),
          ...(admin ? { adminName: admin.name } : {}),
          adminAvatar,
        };
      }),
    );
    return this.withCourseUsage(dtos);
  }

  async get(user: RequestUser, orgId: string): Promise<OrganizationDto> {
    const row = await this.getRow(orgId);
    // Let the authenticated organization admin read the lock state so the
    // portal can render a suspension screen. Every operational org endpoint
    // still goes through assertOrgAdmin and remains blocked while locked.
    const dto = this.toDto(row, user.role === "ADMIN");
    if (user.role !== "ADMIN") {
      const member = await this.repo.findAdminMembership(row.id, user.id, true);
      if (!member) throw new ForbiddenException("Not an admin of this organization");
      // Billing is the owner's: team users don't see its dates or requests.
      if (member.role === "STAFF")
        Object.assign(dto, { planPeriodEnd: null, customPlanRequestedAt: null, customPlanRequestNote: null });
    }
    return (await this.withCourseUsage([dto]))[0];
  }

  /**
   * Org admins may edit only their own branding (name, domain, logo) — an
   * allowlist, so a new commercial field can never become self-serve by
   * omission. Status/suspension are platform-admin only; seats, course quotas
   * and certificates come solely from the org's plan (billing module).
   */
  async update(
    user: RequestUser,
    idOrSlug: string,
    input: UpdateOrganizationInput,
  ): Promise<OrganizationDto> {
    const orgId = await this.assertOrgAdmin(user, idOrSlug);
    const SELF_SERVE = new Set(["name", "domain", "logoUrl"]);
    if (user.role !== "ADMIN" && Object.keys(input).some((k) => !SELF_SERVE.has(k)))
      throw new ForbiddenException(
        "Plan limits and status are managed by GRS Learning — see Billing to change your plan",
      );

    const { suspensionMode, graceDays, name, domain, logoUrl, status, requestedSeats } = input;
    const previousOrg = status ? await this.getRow(orgId) : null;
    const data: Prisma.OrganizationUpdateInput = { name, domain, logoUrl, status, requestedSeats };
    if (input.status === "SUSPENDED") {
      const mode = suspensionMode ?? "LOCK_NOW";
      if (mode === "GRACE_PERIOD" && !graceDays)
        throw new BadRequestException("graceDays is required for a grace-period suspension");
      data.suspensionMode = mode;
      data.accessLocksAt =
        mode === "GRACE_PERIOD"
          ? new Date(Date.now() + graceDays! * 86_400_000)
          : new Date();
    } else if (input.status === "ACTIVE" || input.status === "TRIAL") {
      data.suspensionMode = null;
      data.accessLocksAt = null;
    }

    const notifications = await this.prisma.$transaction(async (tx) => {
      await this.repo.updateOrganization(orgId, data, tx);
      const sent: NotifyInput[] = [];
      if (!input.status || input.status === previousOrg?.status) return sent;
      const statusCopy = input.status === "SUSPENDED"
        ? {
            title: "Organization suspended",
            body: suspensionMode === "GRACE_PERIOD"
              ? `${previousOrg!.name} is suspended. Access will lock in ${graceDays} days.`
              : `${previousOrg!.name} is suspended. Access is now locked.`,
          }
        : input.status === "ACTIVE"
          ? { title: "Organization active", body: `${previousOrg!.name} is now active.` }
          : { title: "Organization trial", body: `${previousOrg!.name} is now on trial.` };
      sent.push(...(await this.notifyOrgAdmins(orgId, {
        event: "ORG_STATUS_CHANGED",
        ...statusCopy,
        href: `/org/${previousOrg!.slug}`,
      }, tx)));
      return sent;
    });
    this.sendOrgNotificationEmails(notifications);
    return this.toDto(await this.getRow(orgId), user.role === "ADMIN");
  }

  // ── members / invitations ─────────────────────────────────────────────────
  async invite(user: RequestUser, idOrSlug: string, input: InviteOrgMemberInput) {
    const orgId = await this.assertOrgAdmin(user, idOrSlug);
    const org = await this.getRow(orgId);
    // Suspended (grace period): no growth until a platform admin reactivates.
    if (user.role !== "ADMIN" && org.status === "SUSPENDED")
      throw new ForbiddenException(ORG_SUSPENDED_GROWTH_MESSAGE);
    // Org admins invite members or STAFF — additional org admins are
    // provisioned at org creation, not via the self-service invite flow.
    if (user.role !== "ADMIN" && input.role === "ADMIN")
      throw new BadRequestException("Org admins can only invite members or team users");
    const title = input.role === "STAFF" ? input.title! : null;
    // Pending invites hold a seat too, so a plan's seats can't be over-invited.
    if (input.role === "MEMBER" && org.usedSeats + (await this.repo.countPendingInvites(orgId, "MEMBER")) >= org.seatCount)
      throw new BadRequestException("No seats remaining — remove a member, cancel a pending invite, or upgrade your plan");
    if (input.role === "STAFF" && (await this.repo.countStaff(orgId)) >= org.staffLimit)
      throw new BadRequestException(`Your plan allows up to ${org.staffLimit} team users`);
    const email = input.email.toLowerCase();
    if (await this.repo.findActiveMemberByEmail(orgId, email))
      throw new ConflictException("This student is already a member.");
    if (await this.repo.findPendingInvitation(orgId, email))
      throw new ConflictException("This student has already been invited.");
    const token = randomUUID();
    const invitation = await this.prisma.$transaction(async (tx) => {
      const created = await this.repo.createInvitation(
        {
          orgId,
          email,
          role: input.role,
          title,
          token,
          expiresAt: new Date(Date.now() + 7 * 86_400_000),
        },
        tx,
      );
      await this.repo.incrementTotalInvitesSent(orgId, tx);
      return created;
    });
    // Deliver the join link. Non-blocking: the admin still gets the invitation
    // (with token) back so the link can be copied if email delivery fails.
    this.email
      .sendOrgInvite(invitation.email, org.name, invitation.role, token, title)
      .catch(() => {});
    // If the invited email already belongs to a platform user, also surface
    // the invite in their in-app notification feed, not just via email.
    const existingUser = await this.repo.findUserByEmail(email);
    void this.audit.record({
      actorUserId: user.id,
      action: "ORG_INVITE_CREATED",
      entity: "OrgInvitation",
      entityId: invitation.id,
      affectedUserId: existingUser?.id ?? null,
      metadata: { orgId, email, role: input.role },
    });
    if (existingUser) {
      this.notifications
        .notify({
          userId: existingUser.id,
          event: "ORG_INVITE_RECEIVED",
          title: "Organization invitation",
          body: `You've been invited to join ${org.name} as ${title ?? (input.role === "ADMIN" ? "an admin" : "a member")}.`,
          href: `/join/${token}`,
          skipEmail: true, // the invite email above already covers delivery
        })
        .catch(() => {});
    }
    return invitation;
  }

  /** Public: minimal invitation info for the join page (prefill + validity).
   *  The token is an unguessable secret, so returning the invited email is safe. */
  async invitationInfo(token: string) {
    const invite = await this.repo.findInvitationByToken(token);
    const valid =
      !!invite && !invite.claimedAt && !invite.declinedAt && invite.expiresAt > new Date();
    return {
      valid,
      email: invite?.email ?? null,
      role: invite?.role ?? null,
      title: invite?.title ?? null,
      orgName: invite?.org.name ?? null,
      orgSlug: invite?.org.slug ?? null,
    };
  }

  /** A logged-in user claims an invitation, becoming an org member + consuming a seat.
   *
   *  Two checks guard this beyond validity/expiry:
   *  - The invite is only good for the account it was actually sent to —
   *    otherwise a different logged-in user sharing the browser/link could
   *    take someone else's seat. Compared case-insensitively since email
   *    lookups elsewhere in this module are normalized to lowercase.
   *  - Instructors don't join organizations as a learner-level member —
   *    instructor and learner roles are kept separate (see the certificate/
   *    enrollment ownership checks in EnrollmentService for the same rule
   *    applied the other direction). */
  async claimInvitation(user: RequestUser, token: string): Promise<MyOrganizationDto> {
    const invite = await this.repo.findInvitationByTokenPlain(token);
    if (!invite || invite.claimedAt || invite.declinedAt || invite.expiresAt < new Date())
      throw new BadRequestException("Invalid or expired invitation");

    const dbUser = await this.repo.findUserByIdOrThrow(user.id);

    if (dbUser.email.toLowerCase() !== invite.email.toLowerCase())
      throw new ForbiddenException(
        `This invitation was sent to ${invite.email} — log in with that account to accept it.`,
      );
    if (dbUser.role === "INSTRUCTOR")
      throw new ForbiddenException(
        "Instructor accounts can't join organizations as a member",
      );
    // A team invite turns the account into ORG_ADMIN — never let it overwrite
    // a platform admin / partner identity.
    if (invite.role !== "MEMBER" && dbUser.role !== "STUDENT" && dbUser.role !== "ORG_ADMIN")
      throw new ForbiddenException("This account can't join an organization's team");

    // Built inside the transaction, sent after it commits — see
    // NotificationsService's notify()/notifyEmailAfterCommit() split.
    const seatWarning: NotifyInput[] = [];

    await this.prisma.$transaction(async (tx) => {
      const org = await this.repo.findOrgByIdOrThrow(invite.orgId, tx);
      if (org.status === "SUSPENDED")
        throw new BadRequestException("This organization is suspended, so it can't take new members right now. Please try again later.");
      // Both are conditional writes, so two concurrent claims can't both
      // take the last seat or reuse one token.
      if (!(await this.repo.markInvitationClaimed(token, tx)))
        throw new BadRequestException("Invalid or expired invitation");
      if (invite.role === "MEMBER" && !(await this.repo.takeSeat(invite.orgId, tx)))
        throw new BadRequestException("Organization is full");
      // Team users: re-checked here under the org lock, so parallel invites or
      // invites sent before a downgrade can't exceed the plan.
      if (invite.role === "STAFF") {
        await lockOrg(tx, invite.orgId);
        const staff = await tx.orgMember.count({ where: { orgId: invite.orgId, role: "STAFF", removedAt: null } });
        if (staff >= org.staffLimit)
          throw new BadRequestException("This organization's plan has no room for another team user");
      }

      await this.repo.upsertOrgMember(
        invite.orgId,
        user.id,
        dbUser.email,
        dbUser.name,
        invite.role,
        tx,
        invite.title,
      );
      if (invite.role !== "MEMBER")
        await this.repo.updateUserRole(user.id, "ORG_ADMIN", tx);

      const admins = (await this.repo.findOrgAdminUserIds(invite.orgId, tx))
        .map((m) => m.userId!)
        .filter((id) => id !== user.id);

      for (const adminId of admins) {
        await this.notifications.notify(
          {
            userId: adminId,
            event: "ORG_MEMBER_JOINED",
            title: "New team member",
            body: `${dbUser.name} joined ${org.name}.`,
            href: `/org/${org.slug}/members`,
            skipEmail: true, // in-app only, P2 — see Phase 3 taxonomy
          },
          tx,
        );
      }

      // Notify once per threshold crossed by *this* join, not on every join
      // once already over it. Only member invites consume a seat.
      const updatedSeats =
        invite.role === "MEMBER" ? org.usedSeats + 1 : org.usedSeats;
      const nearingAt = Math.ceil(org.seatCount * 0.8);
      const justFilled = org.usedSeats < org.seatCount && updatedSeats >= org.seatCount;
      const justNearing =
        invite.role === "MEMBER" &&
        !justFilled &&
        org.usedSeats < nearingAt &&
        updatedSeats >= nearingAt;

      if (justFilled || justNearing) {
        const body = justFilled
          ? `${org.name} is out of seats (${updatedSeats}/${org.seatCount} used).`
          : `${org.name} is nearing its seat limit (${updatedSeats}/${org.seatCount} used).`;
        for (const adminId of admins) {
          const input: NotifyInput = {
            userId: adminId,
            event: "ORG_SEATS_LOW",
            title: justFilled ? "Seats full" : "Seats running low",
            body,
            href: `/org/${org.slug}/members`,
          };
          await this.notifications.notify(input, tx);
          seatWarning.push(input);
        }
      }
    });

    for (const input of seatWarning) {
      void this.notifications.notifyEmailAfterCommit(input).catch(() => undefined);
    }

    return this.toMyDto(await this.getRow(invite.orgId));
  }

  /** The invited person turning down an invite — no seat is consumed, so
   *  unlike claim this doesn't need the email-match/role checks; it just
   *  needs to stop the token from being claimable and let the org's admins
   *  know not to expect that member. */
  async declineInvitation(token: string): Promise<{ ok: true }> {
    const invite = await this.repo.findInvitationByTokenPlain(token);
    if (!invite || invite.claimedAt || invite.declinedAt || invite.expiresAt < new Date())
      throw new BadRequestException("Invalid or expired invitation");

    const org = await this.repo.findOrgByIdOrThrow(invite.orgId);
    await this.repo.markInvitationDeclined(token);

    const admins = (await this.repo.findOrgAdminUserIds(invite.orgId)).map(
      (m) => m.userId!,
    );
    for (const adminId of admins) {
      void this.notifications
        .notify({
          userId: adminId,
          event: "ORG_INVITE_DECLINED",
          title: "Invitation declined",
          body: `${invite.email} declined the invitation to join ${org.name}.`,
          href: `/org/${org.slug}/members`,
        })
        .catch(() => undefined);
    }

    return { ok: true };
  }

  /** An org admin viewing one of their members' learning profile — same rich
   *  DTO the platform admin sees at GET /admin/students/:id/profile, reused
   *  rather than re-aggregated, just gated by org-admin + membership instead
   *  of platform-admin. `studentProfile` itself is scoped to role STUDENT, so
   *  this naturally 404s for e.g. the org's own ADMIN member — which is fine,
   *  the ask was to see *students* the org is responsible for. */
  async memberProfile(user: RequestUser, idOrSlug: string, memberId: string) {
    const orgId = await this.assertOrgAdmin(user, idOrSlug, true);
    const member = await this.repo.findMember(memberId, orgId);
    if (!member) throw new NotFoundException("Member not found");
    if (!member.userId) throw new NotFoundException("This member has no account yet");
    return this.admin.studentProfile(member.userId);
  }

  async removeMember(
    user: RequestUser,
    idOrSlug: string,
    memberId: string,
    reason: string,
  ) {
    const orgId = await this.assertOrgAdmin(user, idOrSlug);
    const member = await this.repo.findMember(memberId, orgId);
    if (!member) throw new NotFoundException("Member not found");
    if (member.role === "ADMIN") {
      const admins = await this.repo.countAdmins(orgId);
      if (admins <= 1)
        throw new BadRequestException("An organization must keep one admin");
    }
    const org = await this.getRow(orgId);
    await this.prisma.$transaction(async (tx) => {
      await this.repo.softRemoveMember(memberId, user.id, reason, tx);
      if (member.role === "MEMBER") await this.repo.decrementUsedSeats(orgId, tx);
    });
    if (member.role === "STAFF" && member.userId)
      await this.repo.revertStaffRole(member.userId);
    void this.audit.record({
      actorUserId: user.id,
      action: "ORG_MEMBER_REMOVED",
      entity: "OrgMember",
      entityId: memberId,
      affectedUserId: member.userId,
      metadata: { orgId, reason },
    });
    if (member.userId) {
      void this.notifications
        .notify({
          userId: member.userId,
          event: "ORG_MEMBER_REMOVED",
          title: "Removed from organization",
          body: `You were removed from ${org.name} — reason: ${reason}`,
        })
        .catch(() => undefined);
    }
    return this.toDto(await this.getRow(orgId), user.role === "ADMIN");
  }

  // ── admin (platform-admin only; see AdminService.studentMemberships) ────
  /** Every org membership — current + past — this student has ever had,
   *  mapped to the shared admin DTO shape. */
  async adminMembershipHistory(userId: string): Promise<AdminMembershipEntryDto[]> {
    const rows = await this.repo.findMembershipHistory(userId);
    const removedByIds = [...new Set(rows.map((r) => r.removedBy).filter((id): id is string => !!id))];
    const actors = removedByIds.length
      ? await this.repo.findUsersByIds(removedByIds)
      : [];
    const actorById = new Map(actors.map((a) => [a.id, a.name]));
    return rows.map((r) => ({
      id: r.orgId,
      kind: "ORGANIZATION" as const,
      orgName: r.org.name,
      role: r.role,
      joinedAt: r.joinedAt.toISOString(),
      removedAt: r.removedAt?.toISOString() ?? null,
      removedBy: r.removedBy
        ? { id: r.removedBy, name: actorById.get(r.removedBy) ?? "Unknown" }
        : null,
      removedReason: r.removedReason,
    }));
  }

  /** Restores the most recently removed membership for this student in this
   *  org — un-deletes the row (keeps original joinedAt) rather than creating
   *  a new one. Always succeeds, even over the org's normal seat cap: an
   *  admin override must not be blocked by the same org's own seat settings
   *  (confirmed product decision — see the plan doc). */
  async adminRestoreMember(
    studentUserId: string,
    orgId: string,
    adminUserId: string,
  ): Promise<{ ok: true }> {
    const removed = await this.repo.findMostRecentRemovedMembership(studentUserId, orgId);
    if (!removed) throw new NotFoundException("No removed membership found for this student in this organization");

    await this.prisma.$transaction(async (tx) => {
      await this.repo.restoreMember(removed.id, tx);
      if (removed.role === "MEMBER") await this.repo.incrementUsedSeats(orgId, tx);
      await this.audit.record(
        {
          actorUserId: adminUserId,
          action: "ADMIN_RESTORE_ORG_MEMBER",
          entity: "OrgMember",
          entityId: removed.id,
          affectedUserId: studentUserId,
          metadata: { orgId },
        },
        tx,
      );
    });

    const org = await this.getRow(orgId);
    void this.notifications
      .notify({
        userId: studentUserId,
        event: "ORG_MEMBER_RESTORED",
        title: "Access restored",
        body: `A GRS Learning admin restored your access to ${org.name}.`,
        href: `/dashboard/team`,
      })
      .catch(() => undefined);

    return { ok: true };
  }

  // ── course assignment (many-to-many; public or private, admin only) ───────
  /** Assignment is pure distribution/curation — it never changes a course's
   *  visibility. A course must be Published (regardless of Public/Private)
   *  so an org's list never shows a broken "Enroll" button. */
  async assignCourse(
    user: RequestUser,
    idOrSlug: string,
    input: AssignOrgCourseInput,
  ): Promise<OrganizationDto> {
    const org = await this.assertPlatformAdmin(user, idOrSlug);
    const course = await this.repo.findCourseStatus(input.courseId);
    if (!course) throw new NotFoundException("Course not found");
    if (course.ownerOrgId)
      throw new BadRequestException(
        course.ownerOrgId === org.id
          ? "This organization's own courses are added automatically when published"
          : "This course belongs to another organization and is private to it",
      );
    if (course.status !== "PUBLISHED" || course.archivedAt)
      throw new BadRequestException("Publish and restore this course before assigning it to an organization");
    if (await this.repo.findCourseInOrg(input.courseId, org.id))
      throw new BadRequestException("This course is already assigned to this organization");
    const notifications = await this.prisma.$transaction(async (tx) => {
      await this.repo.assignCourseToOrg(input.courseId, org.id, tx);
      return this.notifyOrgAdmins(org.id, {
        event: "ORG_COURSE_ASSIGNED",
        title: "Course assigned to your organization",
        body: `${course.title} is now available to ${org.name}.`,
        href: `/org/${org.slug}/courses`,
      }, tx);
    });
    this.sendOrgNotificationEmails(notifications);
    return this.toDto(await this.getRow(org.id), true);
  }

  /** Detach a course from this org — a Private course stays Private (it may
   *  still be assigned to other orgs); visibility is never touched here. */
  async unassignCourse(
    user: RequestUser,
    idOrSlug: string,
    courseId: string,
  ): Promise<OrganizationDto> {
    const org = await this.assertPlatformAdmin(user, idOrSlug);
    const course = await this.repo.findCourseInOrg(courseId, org.id);
    if (!course) throw new NotFoundException("Course is not assigned to this organization");
    const courseDetails = await this.repo.findCourseStatus(courseId);
    if (courseDetails?.ownerOrgId === org.id)
      throw new BadRequestException(
        "This is the organization's own course. It stays assigned while published",
      );
    const notifications = await this.prisma.$transaction(async (tx) => {
      const removed = await this.repo.unassignCourseFromOrg(courseId, org.id, tx);
      if (removed.count === 0) return [];
      return this.notifyOrgAdmins(org.id, {
        event: "ORG_COURSE_UNASSIGNED",
        title: "Course removed from your organization",
        body: `${courseDetails?.title ?? "A course"} is no longer assigned to ${org.name}.`,
        href: `/org/${org.slug}/courses`,
      }, tx);
    });
    this.sendOrgNotificationEmails(notifications);
    return this.toDto(await this.getRow(org.id), true);
  }

  /** Read-only full-content access for an active organization admin. */
  async coursePreview(user: RequestUser, idOrSlug: string, courseId: string) {
    const orgId = await this.assertOrgAdmin(user, idOrSlug, true);
    const assignment = await this.repo.findCourseInOrg(courseId, orgId);
    if (!assignment) throw new NotFoundException("Course is not assigned to this organization");
    return this.courses.organizationPreview(courseId);
  }

  // ── invitation management ─────────────────────────────────────────────────
  async listInvitations(user: RequestUser, idOrSlug: string) {
    const orgId = await this.assertOrgAdmin(user, idOrSlug, true);
    return this.repo.findActiveInvitations(orgId);
  }

  async revokeInvitation(user: RequestUser, idOrSlug: string, inviteId: string) {
    const orgId = await this.assertOrgAdmin(user, idOrSlug);
    const invite = await this.repo.findInvitationById(inviteId);
    if (!invite || invite.orgId !== orgId)
      throw new NotFoundException("Invitation not found");
    await this.repo.deleteInvitation(inviteId);
    void this.audit.record({
      actorUserId: user.id,
      action: "ORG_INVITE_REVOKED",
      entity: "OrgInvitation",
      entityId: inviteId,
      metadata: { orgId, email: invite.email },
    });
    return { ok: true as const };
  }

  /** Courses assigned to an org — visible to any member (or platform admin),
   *  unless the org's access is currently locked by suspension. */
  async learningDashboard(user: RequestUser, idOrSlug: string) {
    const orgId = await this.assertOrgAdmin(user, idOrSlug, true);
    const [courses, memberRows] = await Promise.all([
      this.repo.findOrgLearningCourses(orgId),
      this.repo.findOrgLearnerUserIds(orgId),
    ]);
    const userIds = memberRows.flatMap((member) => member.userId ? [member.userId] : []);
    const enrollments = await this.repo.findOrgMemberEnrollments(
      courses.map((course) => course.id),
      userIds,
    );
    const lessonCounts = new Map(
      courses.map((course) => [
        course.id,
        course.sections.reduce((total, section) => total + section.lessons.length, 0),
      ]),
    );
    const uniqueLearners = new Set(enrollments.map((row) => row.userId));
    const activeSince = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const courseMetrics = courses.map((course) => {
      const matching = enrollments.filter((row) => row.courseId === course.id);
      return {
        courseId: course.id,
        enrolledLearners: new Set(matching.map((row) => row.userId)).size,
        activeLearners: new Set(
          matching
            .filter((row) => row.lastActivityAt > row.enrolledAt && row.lastActivityAt.getTime() >= activeSince)
            .map((row) => row.userId),
        ).size,
      };
    });
    const activeLearners = new Set(
      enrollments
        .filter((row) => row.lastActivityAt > row.enrolledAt && row.lastActivityAt.getTime() >= activeSince)
        .map((row) => row.userId),
    );
    const totalPossibleCompletions = enrollments.reduce(
      (total, row) => total + (lessonCounts.get(row.courseId) ?? 0),
      0,
    );
    const totalCompletedLessons = enrollments.reduce(
      (total, row) => total + row.lessonProgress.length,
      0,
    );

    return {
      enrolledLearners: uniqueLearners.size,
      activeLearners: activeLearners.size,
      completionRate: totalPossibleCompletions
        ? Math.round((totalCompletedLessons / totalPossibleCompletions) * 100)
        : 0,
      watchTimeMinutes: Math.floor(
        enrollments.reduce((total, row) => total + row.watchTimeSec, 0) / 60,
      ),
      courses: courseMetrics,
    };
  }

  async listCourses(user: RequestUser, idOrSlug: string) {
    const org = await this.getRow(idOrSlug);
    if (user.role !== "ADMIN") {
      const member = await this.repo.findOrgMembership(org.id, user.id);
      if (!member) throw new ForbiddenException("Not a member of this organization");
      if (isOrgAccessLocked(org))
        throw new ForbiddenException("This organization's access is currently suspended");
    }
    const rows = await this.repo.findOrgCourses(org.id);
    return rows.map(toCourseSummary);
  }

  /** Orgs the current user belongs to (for the member/org-admin portal). */
  async myOrganizations(user: RequestUser): Promise<MyOrganizationDto[]> {
    const memberships = await this.repo.findUserMemberships(user.id);
    if (!memberships.length) return [];
    const rows = await this.repo.findOrganizationsByIds(
      memberships.map((m) => m.orgId),
    );
    return rows.map((o) => this.toMyDto(o));
  }

  // ── scheduled ─────────────────────────────────────────────────────────────
  /** Nightly sweep (MaintenanceProcessor) — invitations that expired unclaimed
   *  since the last run. In-app only; no email, matching the Phase 3 taxonomy. */
  async checkExpiredInvitations(sinceHoursAgo = 25): Promise<void> {
    const now = new Date();
    const since = new Date(now.getTime() - sinceHoursAgo * 3600_000);
    const expired = await this.repo.findRecentlyExpiredUnclaimedInvitations(since, now);

    for (const invite of expired) {
      const admins = (await this.repo.findOrgAdminUserIds(invite.orgId))
        .map((m) => m.userId!);
      for (const adminId of admins) {
        await this.notifications.notify({
          userId: adminId,
          event: "ORG_INVITE_EXPIRED",
          title: "Invite expired",
          body: `The invite to ${invite.email} for ${invite.org.name} expired unclaimed.`,
          href: `/org/${invite.org.slug}/members`,
          skipEmail: true,
        });
      }
    }
  }
}
