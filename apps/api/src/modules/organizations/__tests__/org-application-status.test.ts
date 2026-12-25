import { describe, expect, it, vi } from "vitest";
import { NotFoundException } from "@nestjs/common";
import { OrgApplicationLinks } from "../org-application-links";
import { OrganizationsService } from "../organizations.service";

const links = new OrgApplicationLinks({ get: () => "test-secret-that-is-long-enough-123" } as never);
const otherServerLinks = new OrgApplicationLinks({ get: () => "a-different-secret-value-xxxxxxxxxx" } as never);

const row = {
  id: "app_1", orgName: "Acme", name: "Ann Lee", email: "ann@acme.co", country: "AU", seatCount: 25,
  businessNumber: "51824753556", customFields: [{ label: "Industry", value: "Mining" }],
  appliedAt: new Date("2026-12-20T00:00:00Z"), reviewedAt: null as Date | null,
  status: "PENDING" as "PENDING" | "APPROVED" | "REJECTED", note: null as string | null, reviewedBy: null,
};

function service(found: unknown = row) {
  const repo = { findOrganizationApplication: vi.fn().mockResolvedValue(found) };
  const s = new OrganizationsService(
    {} as never, repo as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, links,
  );
  return { s, repo };
}

describe("organization application links", () => {
  it("verifies only the key made for that application by this server", () => {
    const key = links.key("app_1");
    expect(links.verify("app_1", key)).toBe(true);
    expect(links.verify("app_2", key)).toBe(false);
    expect(links.verify("app_1", otherServerLinks.key("app_1"))).toBe(false);
    for (const bad of [undefined, "", "short", key.slice(0, -1), `${key}x`, ["array"]]) {
      expect(links.verify("app_1", bad)).toBe(false);
    }
    expect(links.statusPath("app_1")).toBe(`/organization-application/app_1?key=${key}`);
  });
});

describe("applicationStatus", () => {
  it("returns the applicant's details for a valid key", async () => {
    const { s } = service();
    await expect(s.applicationStatus("app_1", links.key("app_1"))).resolves.toMatchObject({
      orgName: "Acme", status: "PENDING", seatCount: 25, customFields: [{ label: "Industry", value: "Mining" }], note: null,
    });
  });

  it("gives the same 404 for a wrong key (without touching the database) and for an unknown id", async () => {
    const bad = service();
    await expect(bad.s.applicationStatus("app_1", "wrong")).rejects.toBeInstanceOf(NotFoundException);
    expect(bad.repo.findOrganizationApplication).not.toHaveBeenCalled();
    const missing = service(null);
    await expect(missing.s.applicationStatus("app_9", links.key("app_9"))).rejects.toBeInstanceOf(NotFoundException);
  });

  it("shows the rejection reason only for a rejected application", async () => {
    const rejected = service({ ...row, status: "REJECTED", note: "ABN not verified", reviewedAt: new Date() });
    await expect(rejected.s.applicationStatus("app_1", links.key("app_1"))).resolves.toMatchObject({ status: "REJECTED", note: "ABN not verified" });
    const approved = service({ ...row, status: "APPROVED", note: "internal note", reviewedAt: new Date() });
    await expect(approved.s.applicationStatus("app_1", links.key("app_1"))).resolves.toMatchObject({ status: "APPROVED", note: null });
  });
});
