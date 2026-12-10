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

const firstAid = {
  learnerName: "Example Learner",
  courseName: "FIRST AID TRAINING",
  serial: "GFA/G163/01",
  courseStartDate: "2026-12-02",
  courseEndDate: "2026-12-02",
  issuedAt: "2026-12-02",
  expiresAt: "2028-12-01",
};

describe("legacy certificates without a Unique ID or standard (e.g. first aid)", () => {
  it("imports a course-name certificate with no Unique ID, standard or course number, keeping its expiry", async () => {
    const { service, legacyCertificate } = setup();
    expect(await service.preview({ rows: [firstAid] })).toMatchObject({ valid: 1, errors: [] });
    await service.add(firstAid, "admin-1");
    expect(legacyCertificate.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
      serial: "GFA/G163/01", courseName: "FIRST AID TRAINING",
      uniqueId: null, standard: null, courseNumber: null,
      courseStartDate: new Date("2026-12-02T00:00:00.000Z"),
      expiresAt: new Date("2028-12-01T00:00:00.000Z"),
    })] });
  });

  it("treats blank optional fields as empty, and lets several certificates share no Unique ID", async () => {
    const { service, legacyCertificate } = setup();
    const second = { ...firstAid, serial: "GFA/G163/02", uniqueId: "  ", courseNumber: "" };
    expect(await service.preview({ rows: [firstAid, second] })).toMatchObject({ valid: 2, errors: [] });
    await service.import({ rows: [firstAid, second] }, "admin-1");
    const data = vi.mocked(legacyCertificate.createMany).mock.calls[0][0].data;
    expect(data.map((item: { uniqueId: string | null }) => item.uniqueId)).toEqual([null, null]);
  });

  it("still rejects a Unique ID that another certificate uses", async () => {
    const { service } = setup([{ uniqueId: "DUP-1", serial: "OTHER/1" }]);
    const preview = await service.preview({ rows: [{ ...firstAid, uniqueId: "dup-1" }] });
    expect(preview.errors[0].message).toContain("already exists");
  });

  it("needs a course name or a standard", async () => {
    const { service } = setup();
    const { courseName: _omit, ...noCourse } = firstAid;
    const preview = await service.preview({ rows: [noCourse] });
    expect(preview.errors[0].message).toContain("course name or a standard");
  });

  it("rejects an expiry date that isn't after the issue date", async () => {
    const { service } = setup();
    const preview = await service.preview({ rows: [{ ...firstAid, expiresAt: "2026-12-02" }] });
    expect(preview.errors[0].message).toContain("must be after the issue date");
    const invalid = await service.preview({ rows: [{ ...firstAid, expiresAt: "2028-02-30" }] });
    expect(invalid.errors[0].message).toContain('Expiry date "2028-02-30" is invalid');
  });

  it("edits a certificate without a Unique ID, checking only its Certificate Number for clashes", async () => {
    const { service, legacyCertificate } = setup();
    await service.update("legacy-1", { ...firstAid, reason: "Corrected course details" }, "admin-1");
    const where = vi.mocked(legacyCertificate.findFirst).mock.calls[0][0].where;
    expect(where.OR).toHaveLength(2);
    expect(JSON.stringify(where.OR)).toContain("GFA/G163/01");
    expect(legacyCertificate.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ uniqueId: null, courseName: "FIRST AID TRAINING" }),
    }));
  });
});

describe("legacy certificate course type", () => {
  it("spells ready-made types consistently, keeps custom types, and leaves blanks empty", async () => {
    const { service, legacyCertificate } = setup();
    const rows = [
      { ...row, serial: "T/1", uniqueId: "U1", courseType: "lead auditor" },
      { ...row, serial: "T/2", uniqueId: "U2", courseType: "  Internal   Auditor " },
      { ...row, serial: "T/3", uniqueId: "U3", courseType: "1-Day Awareness Training" },
      { ...row, serial: "T/4", uniqueId: "U4", courseType: "Transition Training" },
      { ...firstAid, courseType: "" },
    ];
    expect(await service.preview({ rows })).toMatchObject({ valid: 5, errors: [] });
    await service.import({ rows }, "admin-1");
    const data = vi.mocked(legacyCertificate.createMany).mock.calls[0][0].data;
    expect(data.map((item: { courseType: string | null }) => item.courseType))
      .toEqual(["Lead Auditor", "Internal Auditor", "1-Day Awareness Training", "Transition Training", null]);
  });

  it("rejects a course type that is too long", async () => {
    const { service } = setup();
    const preview = await service.preview({ rows: [{ ...row, courseType: "x".repeat(301) }] });
    expect(preview.errors[0].message).toContain("courseType must be at most 300 characters");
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
