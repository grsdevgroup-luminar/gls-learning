import type { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { describe, expect, it, vi } from "vitest";
import type { Env } from "../../../config/env";
import { CertificatesService, isExpired, legacyCourseTitle } from "../certificates.service";
import { CertificatesController } from "../certificates.controller";
import type { CertificatesRepository } from "../certificates.repository";
import type { CertificatePdfService } from "../certificate-pdf.service";

const issuedAt = new Date("2026-09-01T12:00:00.000Z");

const certRow = {
  serial: "CERT-ABC123DEF456",
  uniqueId: "UID-ABC123DEF4567890ABC123DEF4567890",
  learnerName: "Ada Lovelace",
  courseNumber: "TS-101",
  issuedAt,
  enrollment: {
    userId: "user_1",
    enrolledAt: new Date("2026-08-01T12:00:00.000Z"),
    completedAt: new Date("2026-09-01T12:00:00.000Z"),
    course: {
      courseNumber: "TS-101",
      title: "Advanced TypeScript",
      slug: "advanced-typescript",
      isoStandard: "ISO-9001",
    },
  },
};

function makeService(repo: Partial<CertificatesRepository>) {
  const repository = {
    findBySerial: vi.fn(async (serial: string) => serial === certRow.serial ? certRow : null),
    findByUniqueId: vi.fn(async (uniqueId: string) => uniqueId === certRow.uniqueId ? certRow : null),
    findLegacyBySerial: vi.fn().mockResolvedValue(null),
    findLegacyByUniqueId: vi.fn().mockResolvedValue(null),
    ...repo,
  } as unknown as CertificatesRepository;

  const config = {
    get: vi.fn((key: keyof Env) => {
      if (key === "FRONTEND_URL") return "https://app.example";
      return undefined;
    }),
  } as unknown as ConfigService<Env, true>;

  const pdfService = {
    render: vi.fn().mockResolvedValue(Buffer.from("%PDF-test")),
  } as unknown as CertificatePdfService;

  return {
    service: new CertificatesService(repository, config, pdfService),
    repository,
  };
}

describe("CertificatesService persistence after progress changes", () => {
  it("verifies a slash-containing legacy number through the query endpoint", async () => {
    const legacy = {
      serial: "GTO/G63Y/09",
      uniqueId: "OLD-UNIQUE-09",
      learnerName: "Example Holder",
      standard: "ISO 39001:2012",
      courseNumber: "G63Y",
      courseStartDate: new Date("2026-11-02T00:00:00.000Z"),
      courseEndDate: new Date("2026-11-06T00:00:00.000Z"),
      issuedAt: new Date("2026-11-17T00:00:00.000Z"),
    };
    const { service, repository } = makeService({
      findLegacyBySerial: vi.fn().mockResolvedValue(legacy),
    });
    const controller = new CertificatesController(service);

    const result = await controller.verifyByNumber(" GTO/G63Y/09 ");
    expect(repository.findLegacyBySerial).toHaveBeenCalledWith(legacy.serial);
    expect(result).toMatchObject({ legacy: true, serial: legacy.serial });
    expect(result.verificationUrl).toBe("https://app.example/verify/GTO%2FG63Y%2F09");
  });

  it("treats a revoked certificate as not found for verification and PDFs", async () => {
    const revoked = { ...certRow, revokedAt: new Date("2026-12-01T00:00:00.000Z") };
    const { service } = makeService({
      findBySerial: vi.fn().mockResolvedValue(revoked),
      findByUniqueId: vi.fn().mockResolvedValue(revoked),
    });
    await expect(service.verify(certRow.serial)).rejects.toThrow("Certificate not found");
    await expect(service.pdf(certRow.serial)).rejects.toThrow("Certificate not found");
  });

  it("prints an admin's corrected course dates instead of the enrollment's", async () => {
    const corrected = {
      ...certRow,
      courseStartDate: new Date("2026-07-28T00:00:00.000Z"),
      courseEndDate: new Date("2026-08-30T00:00:00.000Z"),
    };
    const { service } = makeService({ findBySerial: vi.fn().mockResolvedValue(corrected) });
    const result = await service.verify(certRow.serial);
    expect(result.courseStartDate).toBe("2026-07-28T00:00:00.000Z");
    expect(result.courseEndDate).toBe("2026-08-30T00:00:00.000Z");
  });

  it("verify resolves a certificate by serial after it would have been retained", async () => {
    const { service, repository } = makeService({});

    const result = await service.verify(certRow.serial);

    expect(repository.findBySerial).toHaveBeenCalledWith(certRow.serial);
    expect(result).toEqual({
      valid: true,
      serial: certRow.serial,
      learnerName: certRow.learnerName,
      courseTitle: certRow.enrollment.course.title,
      courseSlug: certRow.enrollment.course.slug,
      uniqueId: certRow.uniqueId,
      courseNumber: certRow.courseNumber,
      courseStartDate: certRow.enrollment.enrolledAt.toISOString(),
      courseEndDate: certRow.enrollment.completedAt.toISOString(),
      verificationUrl: `https://app.example/verify/${certRow.serial}`,
      isoStandard: certRow.enrollment.course.isoStandard,
      issuer: null,
      issuedAt: issuedAt.toISOString(),
    });
  });

  it("returns the organization branding the certificate was issued with", async () => {
    const branding = {
      issuerName: "Acme Safety Institute",
      logo: "data:image/webp;base64,AAAA",
      signature: "data:image/png;base64,BBBB",
      signatoryName: "Jane Doe",
      signatoryTitle: "Head of Training",
      address: "1 Main St",
      phone: "",
      email: "training@acme.io",
      website: "",
    };
    const { service } = makeService({ findBySerial: vi.fn().mockResolvedValue({ ...certRow, branding }) });
    const result = await service.verify(certRow.serial);
    const { issuerName, ...rest } = branding;
    expect(result.issuer).toEqual({ name: issuerName, ...rest });
  });

  it("accepts previously issued Unique ID links and returns the certificate-number URL", async () => {
    const { service, repository } = makeService({});
    const result = await service.verify(certRow.uniqueId);

    expect(repository.findByUniqueId).toHaveBeenCalledWith(certRow.uniqueId);
    expect(repository.findBySerial).toHaveBeenCalledWith(certRow.uniqueId);
    expect(result.serial).toBe(certRow.serial);
    expect(result.uniqueId).toBe(certRow.uniqueId);
    expect(result.verificationUrl).toBe(`https://app.example/verify/${certRow.serial}`);
  });

  it("verifies a new 12-character Unique ID without a prefix", async () => {
    const shortId = "0A7K3M9Q2R5T";
    const { service, repository } = makeService({
      findByUniqueId: vi.fn().mockResolvedValue({ ...certRow, uniqueId: shortId }),
    });
    const result = await service.verify(shortId);
    expect(repository.findByUniqueId).toHaveBeenCalledWith(shortId);
    expect(repository.findBySerial).toHaveBeenCalledWith(shortId);
    expect(result.uniqueId).toBe(shortId);
    expect(result.verificationUrl).toBe(`https://app.example/verify/${certRow.serial}`);
  });

  it("verifies a previous-site Unique ID without an enrollment or PDF", async () => {
    const legacy = {
      serial: "GTRT/G631/01",
      uniqueId: "477TMC1768-4778671",
      learnerName: "Example Holder",
      standard: "ISO 39001:2012",
      courseNumber: "4778671",
      courseStartDate: new Date("2026-11-02T00:00:00.000Z"),
      courseEndDate: new Date("2026-11-06T00:00:00.000Z"),
      issuedAt: new Date("2026-11-17T00:00:00.000Z"),
    };
    const { service, repository } = makeService({
      findByUniqueId: vi.fn().mockResolvedValue(null),
      findBySerial: vi.fn().mockResolvedValue(null),
      findLegacyByUniqueId: vi.fn().mockResolvedValue(legacy),
    });
    const result = await service.verify(legacy.uniqueId);
    expect(repository.findLegacyByUniqueId).toHaveBeenCalledWith(legacy.uniqueId);
    expect(result).toMatchObject({ valid: true, legacy: true, uniqueId: legacy.uniqueId, serial: legacy.serial });
    expect(result.verificationUrl).toBe(`https://app.example/verify/${encodeURIComponent(legacy.serial)}`);
  });

  it("verifies a previous-site certificate number and preserves its Unique ID", async () => {
    const legacy = {
      serial: "GTRT/G631/01",
      uniqueId: "477TMC1768-4778671",
      learnerName: "Example Holder",
      standard: "ISO 39001:2012",
      courseType: "Lead Auditor",
      courseNumber: "4778671",
      courseStartDate: new Date("2026-11-02T00:00:00.000Z"),
      courseEndDate: new Date("2026-11-06T00:00:00.000Z"),
      issuedAt: new Date("2026-11-17T00:00:00.000Z"),
    };
    const { service, repository } = makeService({
      findLegacyBySerial: vi.fn().mockResolvedValue(legacy),
    });

    const result = await service.verify(legacy.serial);

    expect(repository.findLegacyBySerial).toHaveBeenCalledWith(legacy.serial);
    expect(repository.findLegacyByUniqueId).not.toHaveBeenCalled();
    expect(result).toMatchObject({ legacy: true, serial: legacy.serial, uniqueId: legacy.uniqueId, courseType: "Lead Auditor" });
    expect(result.verificationUrl).toBe(`https://app.example/verify/${encodeURIComponent(legacy.serial)}`);
  });

  it("verifies a first-aid certificate by its course name, with no Unique ID, and reports expiry", async () => {
    const legacy = {
      serial: "GFA/G163/01",
      uniqueId: null,
      learnerName: "Example Learner",
      courseName: "FIRST AID TRAINING",
      standard: null,
      courseNumber: null,
      courseStartDate: new Date("2026-12-02T00:00:00.000Z"),
      courseEndDate: new Date("2026-12-02T00:00:00.000Z"),
      issuedAt: new Date("2026-12-02T00:00:00.000Z"),
      expiresAt: new Date("2028-12-01T00:00:00.000Z"),
    };
    const { service } = makeService({ findLegacyBySerial: vi.fn().mockResolvedValue(legacy) });
    const result = await service.verify(legacy.serial);
    expect(result).toMatchObject({
      legacy: true, courseTitle: "FIRST AID TRAINING", uniqueId: "", courseNumber: "", isoStandard: "",
      courseType: null, expiresAt: "2028-12-01T00:00:00.000Z",
    });
  });

  it("names legacy courses and works out expiry on the last valid day", () => {
    expect(legacyCourseTitle({ courseName: null, standard: "ISO 9001:2015" })).toBe("ISO 9001:2015");
    expect(legacyCourseTitle({ courseName: null, standard: null })).toBe("Certificate");
    expect(legacyCourseTitle({ courseName: "FIRST AID TRAINING", standard: null })).toBe("FIRST AID TRAINING");
    const lastDay = new Date("2028-12-01T00:00:00.000Z");
    expect(isExpired(null)).toBe(false);
    expect(isExpired(lastDay, new Date("2028-12-01T23:59:00.000Z"))).toBe(false);
    expect(isExpired(lastDay, new Date("2028-12-02T00:00:00.000Z"))).toBe(true);
  });

  it("pdf renders for a retained certificate serial", async () => {
    const { service } = makeService({});

    const pdf = await service.pdf(certRow.serial);

    expect(pdf.length).toBeGreaterThan(0);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  });
});

describe("certificate verification HTTP route", () => {
  it("passes a slash-containing certificate number intact through the query route", async () => {
    const verify = vi.fn().mockResolvedValue({ valid: true, serial: "GTO/G63Y/09" });
    const moduleRef = await Test.createTestingModule({
      controllers: [CertificatesController],
      providers: [{ provide: CertificatesService, useValue: { verify } }],
    }).compile();
    // Vitest does not emit constructor parameter metadata for Nest injection.
    Object.assign(moduleRef.get(CertificatesController), { certificates: { verify } });
    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    try {
      await app.listen(0, "127.0.0.1");
      const response = await fetch(`${await app.getUrl()}/api/certificates/verify?number=GTO%2FG63Y%2F09`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ valid: true, serial: "GTO/G63Y/09" });
      expect(verify).toHaveBeenCalledWith("GTO/G63Y/09");
    } finally {
      await app.close();
    }
  });
});
