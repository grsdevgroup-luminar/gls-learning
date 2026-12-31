import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  type OrgPlanOptionDto,
  type OrgPlanOptionKind,
  type OrgPlanOptionsAdminDto,
  type UpsertOrgPlanOptionInput,
} from "@grslearning/shared";
import { AuditService } from "../../common/audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { toOptionDto } from "./org-plan-options";

const KIND_LABEL: Record<OrgPlanOptionKind, string> = {
  SEATS: "seats",
  COURSES: "courses",
  COURSE_MINUTES: "video minutes",
  STAFF: "team users",
  STORAGE_GB: "GB storage",
  STREAMING_GB: "GB streaming",
  UPLOAD_MINUTES: "upload minutes",
};
const n = (v: number) => v.toLocaleString("en-US");

/**
 * Custom plan options: admins price a list of choices per limit; an org's owner
 * picks one per limit to request a custom plan (OrgBillingService), which an
 * admin then creates for them as a normal custom plan.
 */
@Injectable()
export class OrgPlanOptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── platform admin ──────────────────────────────────────────────────────
  async adminList(): Promise<OrgPlanOptionsAdminDto> {
    const options = await this.prisma.orgPlanOption.findMany({ orderBy: [{ kind: "asc" }, { value: "asc" }] });
    return { options: options.map(toOptionDto) };
  }

  async create(adminId: string, input: UpsertOrgPlanOptionInput): Promise<OrgPlanOptionDto> {
    const row = await this.prisma.orgPlanOption.create({ data: optionData(input) }).catch(duplicate(input));
    void this.audit.record({ actorUserId: adminId, action: "ADMIN_ORG_PLAN_OPTION_CREATED", entity: "OrgPlanOption", entityId: row.id, metadata: { after: optionData(input) } });
    return toOptionDto(row);
  }

  /** Requests already sent keep their own copy of the picks and price. */
  async update(adminId: string, id: string, input: UpsertOrgPlanOptionInput): Promise<OrgPlanOptionDto> {
    const before = await this.prisma.orgPlanOption.findUnique({ where: { id } });
    if (!before) throw new NotFoundException("Option not found");
    const row = await this.prisma.orgPlanOption.update({ where: { id }, data: optionData(input) }).catch(duplicate(input));
    void this.audit.record({ actorUserId: adminId, action: "ADMIN_ORG_PLAN_OPTION_UPDATED", entity: "OrgPlanOption", entityId: id, metadata: { before: toOptionDto(before), after: optionData(input) } });
    return toOptionDto(row);
  }

  async remove(adminId: string, id: string): Promise<{ ok: true }> {
    const row = await this.prisma.orgPlanOption.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("Option not found");
    await this.prisma.orgPlanOption.delete({ where: { id } });
    void this.audit.record({ actorUserId: adminId, action: "ADMIN_ORG_PLAN_OPTION_DELETED", entity: "OrgPlanOption", entityId: id, metadata: { before: toOptionDto(row) } });
    return { ok: true };
  }
}

function optionData(i: UpsertOrgPlanOptionInput) {
  return {
    kind: i.kind,
    value: i.value,
    monthlyPriceCents: i.monthlyPriceCents,
    yearlyPriceCents: i.yearlyPriceCents,
    active: i.active ?? true,
  };
}

function duplicate(i: UpsertOrgPlanOptionInput) {
  return (err: unknown): never => {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")
      throw new ConflictException(`There's already a ${n(i.value)} ${KIND_LABEL[i.kind]} option`);
    throw err;
  };
}
