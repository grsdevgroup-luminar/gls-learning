import { describe, expect, it, vi } from "vitest";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { RequestUser } from "../../../common/decorators/decorators";
import type { PrismaService } from "../../../prisma/prisma.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import type { StorageDriver } from "../../storage/storage.driver";
import type { InstructorRepository } from "../instructor.repository";
import { InstructorService } from "../instructor.service";
import { InstructorController } from "../instructor.controller";
import type { Response } from "express";

const user = {
  id: "applicant_1",
  email: "applicant@example.com",
  role: "STUDENT",
} as RequestUser;
const input = {
  cvKey: "cvs/applicant_1/new.pdf",
  cvName: "resume.pdf",
  cvSizeLabel: "20 KB",
};

function setup() {
  const pending = { id: "application_1", cvKey: null };
  const application = {
    ...pending,
    name: "Applicant",
    email: user.email,
    expertise: "Teaching",
    headline: "Instructor",
    bio: "Experience",
    sampleUrl: null,
    linkedinUrl: null,
    twitterUrl: null,
    youtubeUrl: null,
    facebookUrl: null,
    otherUrl: null,
    cvName: input.cvName,
    cvSizeLabel: input.cvSizeLabel,
    status: "PENDING",
    appliedAt: new Date(),
    reviewedAt: null,
    note: null,
  };
  const repo = {
    findPendingApplication: vi.fn().mockResolvedValue(pending),
    attachPendingCv: vi.fn().mockResolvedValue({ count: 1 }),
    findApplicationById: vi.fn().mockResolvedValue(application),
  };
  const storage = {
    getUrl: vi.fn().mockResolvedValue("https://example.com/resume.pdf"),
    getBuffer: vi.fn().mockResolvedValue(Buffer.from("%PDF-test")),
    delete: vi.fn().mockResolvedValue(undefined),
  };
  const service = new InstructorService(
    {} as PrismaService,
    repo as unknown as InstructorRepository,
    {} as NotificationsService,
    storage as unknown as StorageDriver,
  );
  return { service, repo, storage };
}

describe("pending instructor CV attachment", () => {
  it("rejects a CV key belonging to another account", async () => {
    const { service, repo } = setup();
    await expect(service.attachPendingCv(user, { ...input, cvKey: "cvs/other/new.pdf" }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(repo.attachPendingCv).not.toHaveBeenCalled();
  });

  it("does not attach a CV after the application leaves review", async () => {
    const { service, repo } = setup();
    repo.attachPendingCv.mockResolvedValue({ count: 0 });
    await expect(service.attachPendingCv(user, input)).rejects.toBeInstanceOf(BadRequestException);
  });

  it("attaches the CV to the applicant's pending application", async () => {
    const { service, repo } = setup();
    const result = await service.attachPendingCv(user, input);
    expect(repo.attachPendingCv).toHaveBeenCalledWith("application_1", user.id, input);
    expect(result.cvName).toBe("resume.pdf");
  });
});

describe("admin instructor CV actions", () => {
  it("serves the CV with inline and attachment headers over HTTP", async () => {
    const adminApplicationCv = vi.fn().mockResolvedValue({
      buffer: Buffer.from("%PDF-test"),
      fileName: "resume.pdf",
      contentType: "application/pdf",
    });
    const moduleRef = await Test.createTestingModule({ controllers: [InstructorController] }).compile();
    // Vitest does not emit constructor metadata for Nest's dependency injection.
    Object.assign(moduleRef.get(InstructorController), { instructor: { adminApplicationCv } });
    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    try {
      await app.listen(0, "127.0.0.1");
      const base = `${await app.getUrl()}/api/admin/instructor-applications/application_1/cv`;
      const view = await fetch(base);
      expect(view.status).toBe(200);
      expect(view.headers.get("content-disposition")).toContain("inline; filename=\"resume.pdf\"");
      expect(await view.text()).toBe("%PDF-test");

      const download = await fetch(`${base}?download=1`);
      expect(download.status).toBe(200);
      expect(download.headers.get("content-disposition")).toContain("attachment; filename=\"resume.pdf\"");
      expect(await download.text()).toBe("%PDF-test");
      expect(adminApplicationCv).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });

  it("reads the stored CV for an application and sets view or download headers", async () => {
    const { service, repo, storage } = setup();
    repo.findApplicationById.mockResolvedValue({
      ...await repo.findApplicationById(),
      cvKey: input.cvKey,
    });
    const controller = new InstructorController(service);
    const setHeader = vi.fn();
    const response = { setHeader } as unknown as Response;

    const viewed = await controller.applicationCv("application_1", undefined, response);
    expect(viewed.getStream()).toBeDefined();
    expect(storage.getBuffer).toHaveBeenCalledWith(input.cvKey);
    expect(setHeader).toHaveBeenCalledWith("Content-Type", "application/pdf");
    expect(setHeader).toHaveBeenCalledWith("Content-Disposition", expect.stringContaining("inline; filename=\"resume.pdf\""));

    setHeader.mockClear();
    await controller.applicationCv("application_1", "1", response);
    expect(setHeader).toHaveBeenCalledWith("Content-Disposition", expect.stringContaining("attachment; filename=\"resume.pdf\""));
  });

  it("does not read a CV when the application has none", async () => {
    const { service, storage } = setup();
    await expect(service.adminApplicationCv("application_1")).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.getBuffer).not.toHaveBeenCalled();
  });
});

describe("applying to teach while another role application is pending", () => {
  it("refuses when a delivery partner application is under review", async () => {
    const { service, repo } = setup();
    Object.assign(repo, {
      findUserByIdOrThrow: vi.fn().mockResolvedValue({ id: user.id, name: "Learner", email: user.email }),
      findPendingApplication: vi.fn().mockResolvedValue(null),
      findPendingDeliveryPartnerApplication: vi.fn().mockResolvedValue({ id: "dpa_1" }),
    });
    await expect(
      service.apply(user as never, { headline: "Trainer", expertise: "Sales", bio: "Ten years of sales training." } as never),
    ).rejects.toThrow("already has a delivery partner application under review");
  });

  it("refuses a learner account that never applied to teach", async () => {
    const { service, repo } = setup();
    Object.assign(repo, {
      findUserByIdOrThrow: vi.fn().mockResolvedValue({ id: user.id, name: "Learner", email: user.email }),
      findPendingApplication: vi.fn().mockResolvedValue(null),
      findPendingDeliveryPartnerApplication: vi.fn().mockResolvedValue(null),
      findLatestApplicationByUser: vi.fn().mockResolvedValue(null),
    });
    await expect(
      service.apply(user as never, { headline: "Trainer", expertise: "Sales", bio: "Ten years of sales training." } as never),
    ).rejects.toThrow("already registered as a learner account");
  });
});
