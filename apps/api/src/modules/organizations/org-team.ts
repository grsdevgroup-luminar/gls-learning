import type { OrgMemberRole, Prisma } from "@prisma/client";
import type { RequestUser } from "../../common/decorators/decorators";
import type { Db } from "../../common/types";

/** The people who run an organization: its owner (ADMIN) and the team users
 *  the owner invited (STAFF). Team users author courses, upload videos, set
 *  the certificate design and manage billing like the owner. Only the owner
 *  manages people, edits the organization's details or requests a course's
 *  deletion; those checks look for ADMIN alone. */
export const ORG_TEAM_ROLES: OrgMemberRole[] = ["ADMIN", "STAFF"];

const matchesOrg = (idOrSlug: string): Prisma.OrganizationWhereInput => ({
  OR: [{ id: idOrSlug }, { slug: idOrSlug }],
});

/** The user's active team membership in one organization, or null. */
export function findOrgTeamMember(db: Db, userId: string, orgId: string) {
  return db.orgMember.findFirst({
    where: { orgId, userId, role: { in: ORG_TEAM_ROLES }, removedAt: null },
    select: { id: true, role: true },
  });
}

/** The organization the user authors courses for, when its plan allows
 *  authoring. Pass the organization whenever it's known: someone can be on
 *  the team of several. Without it, one they own comes first. */
export async function findAuthoringOrg(db: Db, userId: string, orgIdOrSlug?: string | null) {
  const member = await db.orgMember.findFirst({
    where: {
      userId,
      role: { in: ORG_TEAM_ROLES },
      removedAt: null,
      org: { courseUploadEnabled: true, ...(orgIdOrSlug ? matchesOrg(orgIdOrSlug) : {}) },
    },
    orderBy: [{ role: "asc" }, { joinedAt: "asc" }], // ADMIN sorts first
    select: {
      org: {
        select: {
          id: true,
          status: true,
          accessLocksAt: true,
          courseLimit: true,
          courseMinutesLimit: true,
          storageGbLimit: true,
          uploadMinutesMonthly: true,
        },
      },
    },
  });
  return member?.org ?? null;
}

export interface AuthoredCourse {
  instructorId: string;
  ownerOrgId?: string | null;
  /** A revision copy has no ownerOrgId of its own; its original does. */
  revisionOf?: { ownerOrgId: string | null } | null;
}

export const owningOrgId = (course: AuthoredCourse) =>
  course.ownerOrgId ?? course.revisionOf?.ownerOrgId ?? null;

/** Whether the user may open a course in the builder. An organization's course
 *  belongs to its whole team, whoever created it, and only while they're on
 *  that team: someone removed loses access to courses they made there. */
export async function canAuthorCourse(
  db: Db,
  user: Pick<RequestUser, "id"> & { role?: string },
  course: AuthoredCourse,
): Promise<boolean> {
  if (user.role === "ADMIN") return true;
  const orgId = owningOrgId(course);
  if (orgId) return !!(await findOrgTeamMember(db, user.id, orgId));
  return course.instructorId === user.id;
}
