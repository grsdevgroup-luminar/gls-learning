import { describe, expect, it } from "vitest";
import { addInterval, formatPlanDate, planDay, planDayEnd } from "@grslearning/shared";

describe("plan dates read in the plan time zone (Australia/Sydney)", () => {
  it("an admin's paid-until day ends at the end of that day and shows as that day", () => {
    const end = planDayEnd("2026-12-30");
    expect(end.toISOString()).toBe("2026-12-30T12:59:59.999Z"); // 23:59:59 AEDT
    expect(planDay(end)).toBe("2026-12-30");
    expect(formatPlanDate(end)).toBe("30 Dec 2026");
  });

  it("handles winter time and the daylight-saving change day", () => {
    expect(planDayEnd("2027-07-15").toISOString()).toBe("2027-07-15T13:59:59.999Z"); // AEST
    expect(planDay(planDayEnd("2027-04-04"))).toBe("2027-04-04");
  });

  it("an online payment's month ends on the same Sydney day it was paid", () => {
    const paid = new Date("2027-01-14T22:00:00Z"); // 9 am 15 Jan in Sydney
    expect(formatPlanDate(addInterval(paid, "MONTHLY"))).toBe("15 Feb 2027");
  });
});

describe("plan names in messages", () => {
  it("adds 'plan' only when the name doesn't already end with it", async () => {
    const { planLabel } = await import("../org-plan");
    expect(planLabel("Standard")).toBe("Standard plan");
    expect(planLabel("ACN Technologies Custom Plan")).toBe("ACN Technologies Custom Plan");
    expect(planLabel("Custom: 50 seats, 10 courses")).toBe("Custom: 50 seats, 10 courses plan");
  });
});
