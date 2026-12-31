import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { COURSE_SUMMARY_INCLUDE } from "../courses/course.mapper";
import type { Db } from "../../common/types";

export const ORG_INCLUDE = {
  // Active roster only — a soft-removed member (see OrgMember.removedAt) is
  // no longer part of the org's day-to-day view; their history is admin-only,
  // via findMembershipHistory below.
  members: {
    where: { removedAt: null },
    orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
    // The account's current name; OrgMember.name is a copy from joining.
    include: { user: { select: { name: true } } },
  },
  _count: { select: { courseAssignments: true } },
  plan: { select: { name: true, isFree: true } },
} satisfies Prisma.OrganizationInclude;

export type OrgRow = Prisma.OrganizationGetPayload<{
  include: typeof ORG_INCLUDE;
}>;

/** The only org columns ordinary members get back (see MyOrganizationDto). */
const MY_ORG_SELECT = {
  id: true,
  slug: true,
  name: true,
  status: true,
  accessLocksAt: true,
  _count: { select: { courseAssignments: true } },
} satisfies Prisma.OrganizationSelect;
export type MyOrgRow = Prisma.OrganizationGetPayload<{ select: typeof MY_ORG_SELECT }>;

@Injectable()
export class OrganizationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findOrgBySlugOrId(idOrSlug: string) {
    return this.prisma.organization
      .findFirstOrThrow({
        where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
        include: ORG_INCLUDE,
      });
  }

  /** `allowStaff` also accepts the org's STAFF (team) users. */
  findAdminMembership(orgId: string, userId: string, allowStaff = false) {
    return this.prisma.orgMember.findFirst({
      where: { orgId, userId, role: { in: allowStaff ? ["ADMIN", "STAFF"] : ["ADMIN"] }, removedAt: null },
    });
  }

  /** Active STAFF users plus pending STAFF invites — checked against ORG_STAFF_LIMIT. */
  async countStaff(orgId: string) {
    const [members, invites] = await Promise.all([
      this.prisma.orgMember.count({ where: { orgId, role: "STAFF", removedAt: null } }),
      this.prisma.orgInvitation.count({
        where: { orgId, role: "STAFF", claimedAt: null, declinedAt: null, expiresAt: { gt: new Date() } },
      }),
    ]);
    return members + invites;
  }

  /** A removed STAFF user goes back to STUDENT unless they still help run another org. */
  revertStaffRole(userId: string) {
    return this.prisma.user.updateMany({
      where: {
        id: userId,
        role: "ORG_ADMIN",
        orgMemberships: { none: { role: { in: ["ADMIN", "STAFF"] }, removedAt: null } },
      },
      data: { role: "STUDENT" },
    });
  }

  findOrgBySlug(slug: string) {
    return this.prisma.organization.findUnique({
      where: { slug },
    });
  }

  findUserByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email }, select: { id: true } });
  }

  findUsersByIds(ids: string[]) {
    return this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
  }

  createOrganization(data: Prisma.OrganizationCreateInput) {
    return this.prisma.organization.create({
      data,
      include: ORG_INCLUDE,
    });
  }

  findManyOrganizations() {
    return this.prisma.organization.findMany({
      include: ORG_INCLUDE,
      orderBy: { createdAt: "desc" },
    });
  }

  findOrgAdminAvatarRows(orgIds: string[]) {
    return this.prisma.orgMember.findMany({
      where: {
        orgId: { in: orgIds },
        role: "ADMIN",
        removedAt: null,
        userId: { not: null },
      },
      select: {
        orgId: true,
        name: true,
        user: { select: { avatar: true, avatarKey: true } },
      },
    });
  }

  updateOrganization(
    orgId: string,
    data: Prisma.OrganizationUpdateInput,
    tx?: Db,
  ) {
    return this.db(tx).organization.update({ where: { id: orgId }, data });
  }

  findPendingOrganizationApplications() {
    return this.prisma.organizationApplication.findMany({
      where: { status: "PENDING" },
      orderBy: { appliedAt: "asc" },
      select: { id: true, orgName: true, name: true, email: true, country: true, seatCount: true, businessNumber: true, customFields: true, appliedAt: true },
    });
  }

  findOrganizationApplication(id: string) {
    return this.prisma.organizationApplication.findUnique({ where: { id } });
  }

  /** Only a PENDING application changes; count 0 means someone else already decided. */
  reviewOrganizationApplication(id: string, status: "APPROVED" | "REJECTED", reviewedBy: string | null, note: string | null, tx?: Db) {
    return this.db(tx).organizationApplication.updateMany({
      where: { id, status: "PENDING" },
      data: { status, reviewedBy, note, reviewedAt: new Date() },
    });
  }

  createOrganizationWithAdmin(
    org: Omit<Prisma.OrganizationCreateInput, "usedSeats">,
    admin: { email: string; name: string },
    tx: Db,
  ) {
    return this.db(tx).organization.create({
      data: {
        ...org,
        usedSeats: 0,
        members: {
          create: {
            email: admin.email,
            name: admin.name,
            role: "ADMIN",
            user: {
              create: {
                email: admin.email,
                name: admin.name,
                role: "ORG_ADMIN",
              },
            },
          },
        },
      },
      include: ORG_INCLUDE,
    });
  }

  createInvitation(data: Prisma.OrgInvitationUncheckedCreateInput, tx?: Db) {
    return this.db(tx).orgInvitation.create({ data });
  }

  /** Lifetime counter — incremented alongside createInvitation, in the same
   *  transaction, and never decremented anywhere. */
  incrementTotalInvitesSent(orgId: string, tx?: Db) {
    return this.db(tx).organization.update({
      where: { id: orgId },
      data: { totalInvitesSent: { increment: 1 } },
    });
  }

  /** An open (unclaimed, undeclined, unexpired) invitation for this email —
   *  used to reject a duplicate invite before creating another one. */
  findPendingInvitation(orgId: string, email: string, tx?: Db) {
    return this.db(tx).orgInvitation.findFirst({
      where: { orgId, email, claimedAt: null, declinedAt: null, expiresAt: { gt: new Date() } },
    });
  }

  /** An active (non-removed) member with this email — used alongside
   *  findPendingInvitation so inviting someone already on the roster is
   *  rejected the same way as re-inviting a pending one. */
  findActiveMemberByEmail(orgId: string, email: string, tx?: Db) {
    return this.db(tx).orgMember.findFirst({
      where: { orgId, email, removedAt: null },
    });
  }

  findInvitationByToken(token: string) {
    return this.prisma.orgInvitation.findUnique({
      where: { token },
      include: { org: { select: { name: true, slug: true } } },
    });
  }

  findInvitationByTokenPlain(token: string, tx?: Db) {
    return this.db(tx).orgInvitation.findUnique({ where: { token } });
  }

  findUserByIdOrThrow(userId: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
  }

  findOrgByIdOrThrow(orgId: string, tx?: Db) {
    return this.db(tx).organization.findUniqueOrThrow({
      where: { id: orgId },
    });
  }

  /** Not a Prisma `upsert` — the unique key on (orgId, email) is now a
   *  *partial* index (active rows only, see the migration), which Prisma's
   *  generated compound-unique input can't target. Idempotent for a
   *  still-active membership (re-claiming updates it in place); if the only
   *  match is a soft-removed historical row, a genuinely new membership row
   *  is created rather than reviving the old one — reviving a specific past
   *  removal is what the admin-only restore flow is for. */
  async upsertOrgMember(
    orgId: string,
    userId: string,
    email: string,
    name: string,
    role: Prisma.OrgMemberCreateInput["role"],
    tx?: Db,
    title: string | null = null,
  ) {
    const db = this.db(tx);
    const active = await db.orgMember.findFirst({
      where: { orgId, email, removedAt: null },
    });
    if (active) {
      return db.orgMember.update({ where: { id: active.id }, data: { userId, role, title } });
    }
    return db.orgMember.create({ data: { orgId, userId, name, email, role, title } });
  }

  incrementUsedSeats(orgId: string, tx?: Db) {
    return this.db(tx).organization.update({
      where: { id: orgId },
      data: { usedSeats: { increment: 1 } },
    });
  }

  /** Single use: false when the token was already claimed/declined/expired. */
  async markInvitationClaimed(token: string, tx?: Db): Promise<boolean> {
    const { count } = await this.db(tx).orgInvitation.updateMany({
      where: { token, claimedAt: null, declinedAt: null, expiresAt: { gt: new Date() } },
      data: { claimedAt: new Date() },
    });
    return count > 0;
  }

  /** Takes one seat only if one is free (Prisma can't compare two columns). */
  async takeSeat(orgId: string, tx?: Db): Promise<boolean> {
    const updated = await this.db(tx).$executeRaw(Prisma.sql`
      UPDATE "Organization" SET "usedSeats" = "usedSeats" + 1
       WHERE "id" = ${orgId} AND "usedSeats" < "seatCount"`);
    return updated > 0;
  }

  countPendingInvites(orgId: string, role: "MEMBER" | "STAFF") {
    return this.prisma.orgInvitation.count({
      where: { orgId, role, claimedAt: null, declinedAt: null, expiresAt: { gt: new Date() } },
    });
  }

  markInvitationDeclined(token: string, tx?: Db) {
    return this.db(tx).orgInvitation.update({
      where: { token },
      data: { declinedAt: new Date() },
    });
  }

  /** What would make deleting this org destructive beyond the org itself:
   *  courses it authored, and certificates issued with its branding. */
  countDeletionBlockers(orgId: string) {
    return Promise.all([
      this.prisma.course.count({ where: { ownerOrgId: orgId } }),
      this.prisma.certificate.count({ where: { branding: { orgId } } }),
      this.prisma.order.count({ where: { orgId, purpose: "ORG_SUBSCRIPTION" } }),
    ]);
  }

  /** Deletes the org (members, invitations and course assignments cascade)
   *  and returns its provisioned ORG_ADMIN accounts to STUDENT unless they
   *  still admin another org. */
  async deleteOrganization(orgId: string, tx: Db) {
    const admins = await tx.orgMember.findMany({
      where: { orgId, role: "ADMIN", userId: { not: null } },
      select: { userId: true },
    });
    await tx.orgCertificateBranding.deleteMany({ where: { orgId } });
    await tx.organization.delete({ where: { id: orgId } });
    await tx.user.updateMany({
      where: {
        id: { in: admins.map((a) => a.userId!) },
        role: "ORG_ADMIN",
        orgMemberships: { none: { role: "ADMIN", removedAt: null } },
      },
      data: { role: "STUDENT" },
    });
  }

  updateUserRole(
    userId: string,
    role: Prisma.UserUpdateInput["role"],
    tx?: Db,
  ) {
    return this.db(tx).user.update({
      where: { id: userId },
      data: { role },
    });
  }

  findMember(memberId: string, orgId: string) {
    return this.prisma.orgMember.findFirst({
      where: { id: memberId, orgId, removedAt: null },
    });
  }

  countAdmins(orgId: string) {
    return this.prisma.orgMember.count({
      where: { orgId, role: "ADMIN", removedAt: null },
    });
  }

  /** Soft delete — the row is kept (with removedAt/removedBy/removedReason
   *  set) so a platform admin can see and restore it later. See OrgMember's
   *  doc comment in schema.prisma. */
  softRemoveMember(memberId: string, removedBy: string, removedReason: string | null, tx?: Db) {
    return this.db(tx).orgMember.update({
      where: { id: memberId },
      data: { removedAt: new Date(), removedBy, removedReason },
    });
  }

  /** Every membership row (active + soft-removed) this student has ever had
   *  in any org — admin-only view, see AdminService.studentMemberships. */
  findMembershipHistory(userId: string) {
    return this.prisma.orgMember.findMany({
      where: { userId },
      include: { org: { select: { id: true, name: true } } },
      orderBy: { joinedAt: "desc" },
    });
  }

  findMostRecentRemovedMembership(userId: string, orgId: string) {
    return this.prisma.orgMember.findFirst({
      where: { userId, orgId, removedAt: { not: null } },
      orderBy: { removedAt: "desc" },
    });
  }

  /** Un-deletes the same row (preserves the original joinedAt) rather than
   *  creating a new one — see softRemoveMember's doc comment. */
  restoreMember(memberId: string, tx?: Db) {
    return this.db(tx).orgMember.update({
      where: { id: memberId },
      data: { removedAt: null, removedBy: null, removedReason: null },
    });
  }

  decrementUsedSeats(orgId: string, tx?: Db) {
    return this.db(tx).organization.updateMany({
      where: { id: orgId, usedSeats: { gt: 0 } },
      data: { usedSeats: { decrement: 1 } },
    });
  }

  /** Precondition check for assignment — a course must be Published before
   *  it can appear in any org's list (public or private assignment). */
  findCourseStatus(courseId: string) {
    return this.prisma.course.findUnique({
      where: { id: courseId },
      select: { title: true, status: true, archivedAt: true, ownerOrgId: true },
    });
  }

  /** Many-to-many — a course keeps whatever `visibility` it already has.
   *  Assignment is pure distribution: for a PUBLIC course it's curation (the
   *  course was already open to everyone); for a PRIVATE course this row is
   *  what actually grants that org's members access. */
  assignCourseToOrg(courseId: string, orgId: string, tx?: Db) {
    return this.db(tx).courseOrgAssignment.create({ data: { courseId, orgId } });
  }

  findCourseInOrg(courseId: string, orgId: string) {
    return this.prisma.courseOrgAssignment.findUnique({
      where: { courseId_orgId: { courseId, orgId } },
    });
  }

  /** Never touches `visibility` — a PRIVATE course stays PRIVATE (even with
   *  zero remaining assignments) until an admin deliberately flips it back to
   *  PUBLIC via course CRUD (AuthoringService.update, blocked while any
   *  assignment remains). */
  unassignCourseFromOrg(courseId: string, orgId: string, tx?: Db) {
    return this.db(tx).courseOrgAssignment.deleteMany({ where: { courseId, orgId } });
  }

  findActiveInvitations(orgId: string) {
    return this.prisma.orgInvitation.findMany({
      where: { orgId, claimedAt: null, declinedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
  }

  findInvitationById(inviteId: string) {
    return this.prisma.orgInvitation.findUnique({
      where: { id: inviteId },
    });
  }

  deleteInvitation(inviteId: string) {
    return this.prisma.orgInvitation.delete({ where: { id: inviteId } });
  }

  findOrgMembership(orgId: string, userId: string) {
    return this.prisma.orgMember.findFirst({
      where: { orgId, userId, removedAt: null },
    });
  }

  findOrgCourses(orgId: string) {
    return this.prisma.course.findMany({
      where: { archivedAt: null, orgAssignments: { some: { orgId } } },
      include: COURSE_SUMMARY_INCLUDE,
      orderBy: { updatedAt: "desc" },
    });
  }

  findOrgLearningCourses(orgId: string) {
    return this.prisma.course.findMany({
      where: { orgAssignments: { some: { orgId } } },
      select: {
        id: true,
        title: true,
        sections: {
          where: { archivedAt: null },
          select: {
            lessons: { where: { archivedAt: null }, select: { id: true } },
          },
        },
      },
    });
  }

  findOrgLearnerUserIds(orgId: string) {
    return this.prisma.orgMember.findMany({
      where: { orgId, role: "MEMBER", removedAt: null, userId: { not: null } },
      select: { userId: true },
    });
  }

  findOrgMemberEnrollments(courseIds: string[], userIds: string[]) {
    if (courseIds.length === 0 || userIds.length === 0) return Promise.resolve([]);
    return this.prisma.enrollment.findMany({
      where: { courseId: { in: courseIds }, userId: { in: userIds } },
      select: {
        userId: true,
        courseId: true,
        watchTimeSec: true,
        enrolledAt: true,
        lastActivityAt: true,
        lessonProgress: {
          where: {
            completed: true,
            lesson: { archivedAt: null, section: { archivedAt: null } },
          },
          select: { lessonId: true },
        },
      },
      orderBy: { lastActivityAt: "desc" },
    });
  }

  findUserMemberships(userId: string) {
    return this.prisma.orgMember.findMany({
      where: { userId, removedAt: null },
      select: { orgId: true },
    });
  }

  findOrganizationsByIds(ids: string[]) {
    return this.prisma.organization.findMany({
      where: { id: { in: ids } },
      select: MY_ORG_SELECT,
    });
  }

  /** Real recipients for org-admin notifications — an org can have more than
   *  one ADMIN member, and a still-pending admin invite has no `userId` yet. */
  findOrgAdminUserIds(orgId: string, tx?: Db) {
    return this.db(tx).orgMember.findMany({
      where: { orgId, role: "ADMIN", userId: { not: null }, removedAt: null },
      select: { userId: true },
    });
  }

  /** Invitations that expired since the last sweep and were never claimed —
   *  the window (not a stored "already notified" flag) is what keeps a
   *  nightly job from re-notifying the same expiry forever. */
  findRecentlyExpiredUnclaimedInvitations(since: Date, now: Date) {
    return this.prisma.orgInvitation.findMany({
      where: { claimedAt: null, declinedAt: null, expiresAt: { gte: since, lt: now } },
      include: { org: { select: { id: true, slug: true, name: true } } },
    });
  }
}
