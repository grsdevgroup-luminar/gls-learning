import { z } from "zod";
import { OrgStatus, OrgMemberRole, OrgSuspensionMode } from "../enums";

export const CreateOrganizationSchema = z.object({
  name: z.string().min(2).max(120),
  domain: z.string().optional(),
  adminEmail: z.string().email(),
  adminName: z.string().min(1).max(120).optional(),
  seatCount: z.number().int().min(1).max(10000),
});
export type CreateOrganizationInput = z.infer<typeof CreateOrganizationSchema>;

export const UpdateOrganizationSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  domain: z.string().optional(),
  logoUrl: z.string().url().optional(),
  seatCount: z.number().int().min(1).max(10000).optional(),
  status: z.nativeEnum(OrgStatus).optional(),
  /** Only meaningful when `status` is being set to SUSPENDED. */
  suspensionMode: z.nativeEnum(OrgSuspensionMode).optional(),
  /** Required when `suspensionMode` is GRACE_PERIOD. */
  graceDays: z.number().int().min(1).max(90).optional(),
  /** Platform-admin only: org course authoring switch and quotas. */
  courseUploadEnabled: z.boolean().optional(),
  courseLimit: z.number().int().min(0).max(10000).optional(),
  courseMinutesLimit: z.number().int().min(0).max(1_000_000).optional(),
});
export type UpdateOrganizationInput = z.infer<typeof UpdateOrganizationSchema>;

export const InviteOrgMemberSchema = z.object({
  email: z.string().email(),
  role: z.nativeEnum(OrgMemberRole),
});
export type InviteOrgMemberInput = z.infer<typeof InviteOrgMemberSchema>;

export const RemoveOrgMemberSchema = z.object({
  reason: z.string().trim().min(1, "A reason is required.").max(500),
});
export type RemoveOrgMemberInput = z.infer<typeof RemoveOrgMemberSchema>;

export const AssignOrgCourseSchema = z.object({
  courseId: z.string(),
});
export type AssignOrgCourseInput = z.infer<typeof AssignOrgCourseSchema>;

export const OrgMemberDto = z.object({
  id: z.string(),
  orgId: z.string(),
  userId: z.string().nullable(),
  name: z.string(),
  email: z.string(),
  role: z.nativeEnum(OrgMemberRole),
  joinedAt: z.string(),
});
export type OrgMemberDto = z.infer<typeof OrgMemberDto>;

export const OrganizationDto = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  domain: z.string().nullable(),
  logoUrl: z.string().nullable(),
  adminEmail: z.string(),
  /** Admin account identity/photo, populated only in the platform-admin list. */
  adminName: z.string().optional(),
  adminAvatar: z.string().nullable().optional(),
  status: z.nativeEnum(OrgStatus),
  suspensionMode: z.nativeEnum(OrgSuspensionMode).nullable(),
  accessLocksAt: z.string().nullable(),
  /** Server-computed via `isOrgAccessLocked` — the frontend should never
   *  re-derive this from status/accessLocksAt itself. */
  accessLocked: z.boolean(),
  seatCount: z.number(),
  usedSeats: z.number(),
  /** Lifetime invites ever sent — never decreases, unlike usedSeats. See
   *  Organization.totalInvitesSent. */
  totalInvitesSent: z.number(),
  createdAt: z.string(),
  members: z.array(OrgMemberDto),
  /** Courses assigned to this org — public or private; assignment is
   *  distribution/curation, not a privacy signal, so this counts both. */
  assignedCourseCount: z.number(),
  courseUploadEnabled: z.boolean(),
  courseLimit: z.number(),
  courseMinutesLimit: z.number(),
  /** Org-authored course usage — populated by the admin list and GET /organizations/:id. */
  courseUsage: z
    .object({ courses: z.number(), publishedCourses: z.number(), minutes: z.number() })
    .optional(),
});
export type OrganizationDto = z.infer<typeof OrganizationDto>;

/** Returned only by POST /organizations — the one time the raw temp password
 *  is ever exposed, mirroring how invite() returns its raw token. */
export const CreateOrganizationResultDto = OrganizationDto.extend({
  tempPassword: z.string(),
  credentialsEmailSent: z.boolean(),
});
export type CreateOrganizationResultDto = z.infer<typeof CreateOrganizationResultDto>;
