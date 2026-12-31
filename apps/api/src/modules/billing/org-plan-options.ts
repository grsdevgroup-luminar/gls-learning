import { ConflictException } from "@nestjs/common";
import type { OrgPlanOption } from "@prisma/client";
import {
  ORG_PLAN_OPTION_KINDS,
  planBuildPrice,
  type CustomPlanRequestDetailsDto,
  type OrgPlanBuilderDto,
  type OrgPlanLimitsDto,
  type OrgPlanOptionDto,
  type OrgPlanOptionKind,
  type PlanBuildSelection,
} from "@grslearning/shared";
import type { Db } from "../../common/types";

/** Custom plan options: helpers shared by billing and the admin options
 *  service (no service imports, so neither imports the other). */
export function toOptionDto(o: OrgPlanOption): OrgPlanOptionDto {
  return {
    id: o.id,
    kind: o.kind,
    value: o.value,
    monthlyPriceCents: o.monthlyPriceCents,
    yearlyPriceCents: o.yearlyPriceCents,
    active: o.active,
  };
}

/** What Billing builds from, or null until every limit has an active option.
 *  Goes to the organization, so it carries no prices. */
export async function loadPlanBuilder(db: Db): Promise<OrgPlanBuilderDto | null> {
  const options = await db.orgPlanOption.findMany({ where: { active: true }, orderBy: [{ kind: "asc" }, { value: "asc" }] });
  if (!ORG_PLAN_OPTION_KINDS.every((k) => options.some((o) => o.kind === k))) return null;
  return { options: options.map(({ id, kind, value }) => ({ id, kind, value })) };
}

/** A saved request as its organization sees it: the limits, not our estimate. */
export function requestedLimits(d: CustomPlanRequestDetailsDto): OrgPlanLimitsDto {
  return {
    seatLimit: d.seatLimit,
    courseLimit: d.courseLimit,
    courseMinutesLimit: d.courseMinutesLimit,
    staffLimit: d.staffLimit,
    storageGbLimit: d.storageGbLimit,
    streamingGbMonthly: d.streamingGbMonthly,
    uploadMinutesMonthly: d.uploadMinutesMonthly,
  };
}

/** The owner's picks as limits and an estimated price, read from the database
 *  (never the client). Refuses a pick that's switched off, deleted, or sent for
 *  the wrong limit. */
export async function customPlanRequestDetails(db: Db, selection: PlanBuildSelection): Promise<CustomPlanRequestDetailsDto> {
  const rows = await db.orgPlanOption.findMany({
    where: { id: { in: ORG_PLAN_OPTION_KINDS.map((k) => selection[k]) }, active: true },
  });
  const pick = (kind: OrgPlanOptionKind) => {
    const o = rows.find((r) => r.id === selection[kind] && r.kind === kind);
    if (!o) throw new ConflictException("One of the options you picked is no longer offered — please review your choices and try again");
    return o;
  };
  const chosen = Object.fromEntries(ORG_PLAN_OPTION_KINDS.map((k) => [k, pick(k)])) as Record<OrgPlanOptionKind, OrgPlanOption>;
  const all = Object.values(chosen);
  return {
    seatLimit: chosen.SEATS.value,
    courseLimit: chosen.COURSES.value,
    courseMinutesLimit: chosen.COURSE_MINUTES.value,
    staffLimit: chosen.STAFF.value,
    storageGbLimit: chosen.STORAGE_GB.value,
    streamingGbMonthly: chosen.STREAMING_GB.value,
    uploadMinutesMonthly: chosen.UPLOAD_MINUTES.value,
    monthlyPriceCents: planBuildPrice(all, "MONTHLY")!,
    yearlyPriceCents: planBuildPrice(all, "YEARLY"),
  };
}
