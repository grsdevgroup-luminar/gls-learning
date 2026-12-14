import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import type { RequestUser } from "../../../common/decorators/decorators";
import type { PrismaService } from "../../../prisma/prisma.service";
import { OrgCertificateBrandingSchema, type OrgCertificateBrandingInput } from "@grslearning/shared";
import { OrgCertificateBrandingService } from "../org-certificate-branding.service";

const platformAdmin: RequestUser = { id: "admin_1", email: "a@grs.dev", role: "ADMIN", mustChangePassword: false };
const orgAdmin: RequestUser = { id: "org_admin_1", email: "o@acme.io", role: "ORG_ADMIN", mustChangePassword: false };

const input: OrgCertificateBrandingInput = {
  fontPreset: "elegant",
  alignment: "center",
  logoAlignment: "right",
  signatureAlignment: "center",
  footerAlignment: "right",
  accentColor: "#1f3a93",
  textColor: "#222222",
  paperColor: "#fbf7ee",
  border: "simple",
  watermark: "logo",
  watermarkImage: "",
  issuerName: "Acme Safety Institute",
  logo: "data:image/webp;base64,AAAA",
  signature: "data:image/png;base64,BBBBBB",
  signatoryName: "Jane Doe",
  signatoryTitle: "Head of Training",
  address: "1 Main St, Dhaka",
  phone: "+880 1234",
  email: "training@acme.io",
  website: "acme.io",
};

function makePrisma(opts: { enabled?: boolean; member?: boolean; org?: boolean; auditFails?: boolean } = {}) {
  const { enabled = true, member = true, org = true, auditFails = false } = opts;
  const created = { id: "brand_1", ...input, createdAt: new Date("2026-12-07T00:00:00Z") };
  const tx = {
    orgCertificateBranding: { create: vi.fn().mockResolvedValue(created) },
    auditLog: {
      create: auditFails ? vi.fn().mockRejectedValue(new Error("audit down")) : vi.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    organization: {
      findFirst: vi.fn().mockResolvedValue(org
        ? { id: "org_1", status: "ACTIVE", accessLocksAt: null, customCertificatesEnabled: enabled }
        : null),
    },
    orgMember: { findFirst: vi.fn().mockResolvedValue(member ? { id: "m_1" } : null) },
    orgCertificateBranding: { findFirst: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return { prisma, tx };
}

describe("OrgCertificateBrandingSchema style presets", () => {
  const base = { ...input };
  it("defaults the style for older clients that don't send it", () => {
    const {
      fontPreset: _f, alignment: _a, logoAlignment: _l, signatureAlignment: _s, footerAlignment: _o, accentColor: _c, textColor: _t, paperColor: _p,
      border: _b, watermark: _w, watermarkImage: _i, ...legacy
    } = base;
    expect(OrgCertificateBrandingSchema.parse(legacy)).toMatchObject({
      fontPreset: "classic", alignment: "left", logoAlignment: "center", signatureAlignment: "left", footerAlignment: "left",
      accentColor: "#303030", textColor: "#303030", paperColor: "#e9e9e9", border: "double", watermark: "none",
      watermarkImage: "",
    });
  });
  it("rejects accent colours too light to read on the paper", () => {
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, accentColor: "#f5d76e" }).success).toBe(false);
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, accentColor: "#1F3A93" }).data?.accentColor).toBe("#1f3a93");
  });
  it("accepts pale page colours and rejects ones too dark for the text", () => {
    for (const paper of ["#ffffff", "#e9e9e9", "#F5EEDC", "#eef3f8"]) {
      expect(OrgCertificateBrandingSchema.safeParse({ ...base, paperColor: paper }).success).toBe(true);
    }
    expect(OrgCertificateBrandingSchema.parse({ ...base, paperColor: "#F5EEDC" }).paperColor).toBe("#f5eedc");
    for (const paper of ["#9e9e9e", "#1f3a93", "#000000", "white"]) {
      expect(OrgCertificateBrandingSchema.safeParse({ ...base, paperColor: paper }).success).toBe(false);
    }
  });
  it("checks the accent against the chosen page colour", () => {
    // Readable on white, not on the GRS grey.
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, accentColor: "#707070", paperColor: "#ffffff" }).success).toBe(true);
    const onGrey = OrgCertificateBrandingSchema.safeParse({ ...base, accentColor: "#707070", paperColor: "#e9e9e9" });
    expect(onGrey.success).toBe(false);
    expect(onGrey.error?.issues[0]?.path).toEqual(["accentColor"]);
  });
  it("lets the logo and signature be removed", () => {
    const parsed = OrgCertificateBrandingSchema.parse({ ...base, logo: "", signature: "" });
    expect(parsed).toMatchObject({ logo: "", signature: "" });
    const { logo: _l, signature: _s, ...withoutImages } = base;
    expect(OrgCertificateBrandingSchema.parse(withoutImages)).toMatchObject({ logo: "", signature: "" });
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, logo: "not-an-image" }).success).toBe(false);
  });
  it("treats address, phone and email as optional, but still checks an email that is given", () => {
    const { address: _a, phone: _p, email: _e, ...noContact } = base;
    expect(OrgCertificateBrandingSchema.parse(noContact)).toMatchObject({ address: "", phone: "", email: "" });
    expect(OrgCertificateBrandingSchema.parse({ ...base, address: " ", email: "" })).toMatchObject({ address: "", email: "" });
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, email: "not-an-email" }).success).toBe(false);
  });
  it("checks the text colour against the page colour, like the accent", () => {
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, textColor: "#f5d76e" }).success).toBe(false);
    expect(OrgCertificateBrandingSchema.parse({ ...base, textColor: "#0F5132" }).textColor).toBe("#0f5132");
  });
  it("no longer accepts the GRS watermark on organization certificates", () => {
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, watermark: "grs" }).success).toBe(false);
  });
  it("positions the logo and signature separately: left, center or right", () => {
    for (const p of ["left", "center", "right"]) {
      expect(OrgCertificateBrandingSchema.parse({ ...base, logoAlignment: p, signatureAlignment: p, footerAlignment: p }))
        .toMatchObject({ logoAlignment: p, signatureAlignment: p, footerAlignment: p });
    }
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, logoAlignment: "top" }).success).toBe(false);
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, signatureAlignment: "middle" }).success).toBe(false);
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, footerAlignment: "bottom" }).success).toBe(false);
  });
  it("requires an image for a custom watermark and drops it otherwise", () => {
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, watermark: "custom", watermarkImage: "" }).success).toBe(false);
    const img = "data:image/png;base64,CCCC";
    expect(OrgCertificateBrandingSchema.parse({ ...base, watermark: "custom", watermarkImage: img }).watermarkImage).toBe(img);
    expect(OrgCertificateBrandingSchema.parse({ ...base, watermark: "none", watermarkImage: img }).watermarkImage).toBe("");
  });
  it("rejects unknown presets", () => {
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, fontPreset: "comic" }).success).toBe(false);
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, watermark: "url" }).success).toBe(false);
    expect(OrgCertificateBrandingSchema.safeParse({ ...base, border: "dotted" }).success).toBe(false);
  });
});

describe("OrgCertificateBrandingService", () => {
  let mocks: ReturnType<typeof makePrisma>;
  const svc = () => new OrgCertificateBrandingService(mocks.prisma as unknown as PrismaService);

  beforeEach(() => {
    mocks = makePrisma();
  });

  it("returns the enabled flag and no branding when none saved", async () => {
    await expect(svc().get(orgAdmin, "acme")).resolves.toEqual({ enabled: true, current: null });
  });

  it("saves a new branding version with a strict audit row", async () => {
    const res = await svc().save(orgAdmin, "acme", input);
    expect(mocks.tx.orgCertificateBranding.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { ...input, orgId: "org_1", createdById: "org_admin_1" } }),
    );
    const audit = mocks.tx.auditLog.create.mock.calls[0][0].data;
    expect(audit).toMatchObject({ action: "ORG_CERTIFICATE_BRANDING_UPDATED", entityId: "brand_1" });
    // Images are summarised by size, not duplicated into the audit log.
    expect(audit.metadata).toMatchObject({ logoBytes: input.logo.length, signatureBytes: input.signature.length });
    expect(audit.metadata).not.toHaveProperty("logo");
    expect(res.current?.id).toBe("brand_1");
  });

  it("refuses to save until GRS Learning enables custom certificates", async () => {
    mocks = makePrisma({ enabled: false });
    await expect(svc().save(orgAdmin, "acme", input)).rejects.toBeInstanceOf(ForbiddenException);
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects users who aren't an admin of the organization", async () => {
    mocks = makePrisma({ member: false });
    await expect(svc().save(orgAdmin, "acme", input)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().get(orgAdmin, "acme")).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("lets platform admins manage any organization", async () => {
    mocks = makePrisma({ member: false });
    await expect(svc().save(platformAdmin, "acme", input)).resolves.toMatchObject({ enabled: true });
    expect(mocks.prisma.orgMember.findFirst).not.toHaveBeenCalled();
  });

  it("404s for an unknown organization", async () => {
    mocks = makePrisma({ org: false });
    await expect(svc().get(platformAdmin, "nope")).rejects.toBeInstanceOf(NotFoundException);
  });

  it("narrows unknown stored presets back to defaults", async () => {
    mocks.prisma.orgCertificateBranding.findFirst.mockResolvedValue({
      id: "brand_0", ...input, fontPreset: "comic-sans", alignment: "diagonal", border: "wavy", watermark: "grs",
      logoAlignment: "up", signatureAlignment: "down", footerAlignment: "sideways",
      createdAt: new Date("2026-12-01T00:00:00Z"),
    });
    const res = await svc().get(orgAdmin, "acme");
    expect(res.current).toMatchObject({
      fontPreset: "classic", alignment: "left", border: "double", watermark: "none",
      logoAlignment: "center", signatureAlignment: "left", footerAlignment: "left",
    });
  });

  it("fails the save when the audit write fails", async () => {
    mocks = makePrisma({ auditFails: true });
    await expect(svc().save(orgAdmin, "acme", input)).rejects.toThrow("audit down");
  });
});
