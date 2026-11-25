import { describe, expect, it, vi } from "vitest";
import { LegacyCertificatesService } from "../legacy-certificates.service";
import type { PrismaService } from "../../../prisma/prisma.service";

const row = {
  learnerName: "Example Holder",
  standard: "ISO 39001:2012",
  serial: "GTRT/G631/01",
  uniqueId: "477TMC1768-4778671",
  courseNumber: "4778671",
  courseStartDate: "2026-11-02",
  courseEndDate: "2026-11-06",
  issuedAt: "2026-11-17",
};

function setup(existing: { uniqueId: string; serial: string }[] = []) {
  const certificate = { findMany: vi.fn().mockResolvedValue([]) };
  const legacyCertificate = { findMany: vi.fn().mockResolvedValue(existing), createMany: vi.fn().mockResolvedValue({ count: 1 }) };
  const service = new LegacyCertificatesService({ certificate, legacyCertificate } as unknown as PrismaService);
  return { service, legacyCertificate };
}

describe("legacy certificate import", () => {
  it("previews and imports valid records with original identifiers", async () => {
    const { service, legacyCertificate } = setup();
    expect(await service.preview({ rows: [row] })).toMatchObject({ total: 1, valid: 1, errors: [] });
    expect(await service.import({ rows: [row] }, "admin-1")).toEqual({ imported: 1 });
    expect(legacyCertificate.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
      serial: row.serial, uniqueId: row.uniqueId, importedById: "admin-1",
      courseStartDate: new Date("2026-11-02T00:00:00.000Z"),
    })] });
  });

  it("blocks duplicates and invalid dates before writing", async () => {
    const { service, legacyCertificate } = setup([{ uniqueId: row.uniqueId, serial: row.serial }]);
    const preview = await service.preview({ rows: [row, { ...row, uniqueId: "OTHER", issuedAt: "2026-02-30" }] });
    expect(preview.errors.some((error) => error.message.includes("already exists"))).toBe(true);
    expect(preview.errors.some((error) => error.message.includes('Issue date "2026-02-30" is invalid'))).toBe(true);
    await expect(service.import({ rows: [row] }, "admin-1")).rejects.toThrow();
    expect(legacyCertificate.createMany).not.toHaveBeenCalled();
  });

  it("adds one certificate through the admin form and returns the recent list", async () => {
    const { service, legacyCertificate } = setup();
    expect(await service.add(row, "admin-1")).toEqual({ created: true });
    expect(legacyCertificate.createMany).toHaveBeenCalledTimes(1);
    await service.list();
    expect(legacyCertificate.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }));
  });
});
