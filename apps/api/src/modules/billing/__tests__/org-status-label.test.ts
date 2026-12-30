import { describe, expect, it, vi } from "vitest";
import { NO_PERIOD, applyPlan } from "../org-plan";

function db() {
  return {
    order: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    organization: { updateMany: vi.fn().mockResolvedValue({ count: 1 }), update: vi.fn().mockResolvedValue({ id: "org_1" }) },
  };
}
const plan = (isFree: boolean) => ({ id: isFree ? "free" : "standard", isFree, streamingGbMonthly: null, seatLimit: 15, courseLimit: 3, courseMinutesLimit: 0, staffLimit: 1, storageGbLimit: null, uploadMinutesMonthly: null, customCertificates: false });

describe("applyPlan status label", () => {
  it.each([[false, "ACTIVE"], [true, "TRIAL"]])("isFree=%s sets %s, never touching a suspended org", async (isFree, status) => {
    const d = db();
    await applyPlan(d as never, "org_1", plan(isFree) as never, NO_PERIOD);
    expect(d.organization.updateMany).toHaveBeenCalledWith({ where: { id: "org_1", status: { not: "SUSPENDED" } }, data: { status } });
  });
});
