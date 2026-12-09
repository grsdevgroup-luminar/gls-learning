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

const stored = {
  id: "legacy-1",
  ...row,
  courseStartDate: new Date("2026-11-02T00:00:00.000Z"),
  courseEndDate: new Date("2026-11-06T00:00:00.000Z"),
  issuedAt: new Date("2026-11-17T00:00:00.000Z"),
  source: "previous_site",
  importedAt: new Date("2026-11-20T00:00:00.000Z"),
};

function setup(existing: { uniqueId: string; serial: string }[] = []) {
  const certificate = { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) };
  const legacyCertificate = {
    findMany: vi.fn().mockResolvedValue(existing),
    createMany: vi.fn().mockResolvedValue({ count: 1 }),
    count: vi.fn().mockResolvedValue(60),
    findUnique: vi.fn().mockResolvedValue(stored),
    findFirst: vi.fn().mockResolvedValue(null),
    update: vi.fn().mockImplementation(({ data }) => Promise.resolve({ ...stored, ...data })),
    delete: vi.fn().mockResolvedValue(stored),
  };
  const auditLog = { create: vi.fn().mockResolvedValue({}) };
  const prisma = { certificate, legacyCertificate, auditLog } as Record<string, unknown>;
  prisma.$transaction = vi.fn((fn: (tx: unknown) => unknown) => fn(prisma));
  const service = new LegacyCertificatesService(prisma as unknown as PrismaService);
  return { service, legacyCertificate, audit: auditLog };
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

  it("adds one certificate through the admin form", async () => {
    const { service, legacyCertificate } = setup();
    expect(await service.add(row, "admin-1")).toEqual({ created: true });
    expect(legacyCertificate.createMany).toHaveBeenCalledTimes(1);
  });

  it("writes the standard with a long dash when typed with a hyphen", async () => {
    const { service, legacyCertificate } = setup();
    await service.add({ ...row, standard: "ISO 39001:2012 - Road Traffic Safety" }, "admin-1");
    await service.import({ rows: [{ ...row, standard: "ISO 39001:2012 -- Road Traffic Safety" }] }, "admin-1");
    for (const [call] of vi.mocked(legacyCertificate.createMany).mock.calls) {
      expect(call.data[0].standard).toBe("ISO 39001:2012 — Road Traffic Safety");
    }
  });
});

describe("legacy certificate management", () => {
  it("lists one page at a time and clamps out-of-range pages", async () => {
    const { service, legacyCertificate } = setup();
    legacyCertificate.findMany.mockResolvedValue([stored]);
    const result = await service.list({ page: "9", pageSize: "25", q: "  holder " });
    expect(result).toMatchObject({ total: 60, page: 3, pageSize: 25, totalPages: 3 });
    expect(legacyCertificate.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 50, take: 25 }));
    const where = legacyCertificate.count.mock.calls[0][0].where;
    expect(where.OR).toContainEqual({ learnerName: { contains: "holder", mode: "insensitive" } });
  });

  it("requires a reason to edit and records before/after in the audit log", async () => {
    const { service, legacyCertificate, audit } = setup();
    await expect(service.update("legacy-1", { ...row, learnerName: "Fixed Name" }, "admin-1")).rejects.toThrow(/reason/i);
    expect(legacyCertificate.update).not.toHaveBeenCalled();

    await service.update("legacy-1", { ...row, learnerName: "Fixed Name", reason: "Name misspelled" }, "admin-1");
    expect(legacyCertificate.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "legacy-1" },
      data: expect.objectContaining({ learnerName: "Fixed Name" }),
    }));
    expect(audit.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "LEGACY_CERTIFICATE_UPDATED",
      entityId: "legacy-1",
      metadata: expect.objectContaining({
        reason: "Name misspelled",
        before: expect.objectContaining({ learnerName: "Example Holder" }),
        after: expect.objectContaining({ learnerName: "Fixed Name" }),
      }),
    }) });
  });

  it("rejects an edit whose numbers clash with another certificate", async () => {
    const { service, legacyCertificate } = setup();
    legacyCertificate.findFirst.mockResolvedValue({ id: "legacy-2" });
    await expect(service.update("legacy-1", { ...row, serial: "TAKEN", reason: "Fix number" }, "admin-1"))
      .rejects.toThrow(/already uses/);
    expect(legacyCertificate.update).not.toHaveBeenCalled();
  });

  it("removes only with the exact Certificate Number and a reason, keeping a copy in the audit log", async () => {
    const { service, legacyCertificate, audit } = setup();
    await expect(service.remove("legacy-1", { confirmSerial: "WRONG", reason: "Duplicate record" }, "admin-1"))
      .rejects.toThrow(/Certificate Number/);
    await expect(service.remove("legacy-1", { confirmSerial: row.serial }, "admin-1")).rejects.toThrow(/reason/i);
    expect(legacyCertificate.delete).not.toHaveBeenCalled();

    expect(await service.remove("legacy-1", { confirmSerial: row.serial.toLowerCase(), reason: "Duplicate record" }, "admin-1"))
      .toEqual({ removed: true });
    expect(legacyCertificate.delete).toHaveBeenCalledWith({ where: { id: "legacy-1" } });
    expect(audit.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      action: "LEGACY_CERTIFICATE_DELETED",
      metadata: expect.objectContaining({ deleted: expect.objectContaining({ serial: row.serial }) }),
    }) });
  });
});
