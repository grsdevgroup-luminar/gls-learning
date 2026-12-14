import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import {
  CERTIFICATE_ALIGNMENTS,
  CERTIFICATE_POSITIONS,
  CERTIFICATE_BORDERS,
  CERTIFICATE_FONT_PRESETS,
  CERTIFICATE_WATERMARKS,
  isOrgAccessLocked,
  type OrgCertificateBrandingInput,
  type OrgCertificateBrandingStateDto,
} from "@grslearning/shared";
import type { RequestUser } from "../../common/decorators/decorators";
import { PrismaService } from "../../prisma/prisma.service";

const BRANDING_SELECT = {
  id: true,
  issuerName: true,
  logo: true,
  logoAlignment: true,
  signature: true,
  signatureAlignment: true,
  footerAlignment: true,
  signatoryName: true,
  signatoryTitle: true,
  address: true,
  phone: true,
  email: true,
  website: true,
  fontPreset: true,
  alignment: true,
  accentColor: true,
  textColor: true,
  paperColor: true,
  border: true,
  watermark: true,
  watermarkImage: true,
  createdAt: true,
} as const;

type BrandingRow = Prisma.OrgCertificateBrandingGetPayload<{ select: typeof BRANDING_SELECT }>;

const pick = <T extends string>(allowed: readonly T[], value: string, fallback: T): T =>
  (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

/** Stored presets are plain strings; narrow them (unknown → default). */
function toCurrent(row: BrandingRow): NonNullable<OrgCertificateBrandingStateDto["current"]> {
  return {
    ...row,
    fontPreset: pick(CERTIFICATE_FONT_PRESETS, row.fontPreset, "classic"),
    alignment: pick(CERTIFICATE_ALIGNMENTS, row.alignment, "left"),
    logoAlignment: pick(CERTIFICATE_POSITIONS, row.logoAlignment, "center"),
    signatureAlignment: pick(CERTIFICATE_POSITIONS, row.signatureAlignment, "left"),
    footerAlignment: pick(CERTIFICATE_POSITIONS, row.footerAlignment, "left"),
    border: pick(CERTIFICATE_BORDERS, row.border, "double"),
    // Older versions saved with the retired GRS "R" watermark read as none.
    watermark: pick(CERTIFICATE_WATERMARKS, row.watermark, "none"),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * An organization's certificate branding (logo, signatory, footer), used on
 * certificates for courses the organization owns once GRS Learning has
 * switched `customCertificatesEnabled` on. Saving appends a new version —
 * certificates keep the version they were issued with.
 */
@Injectable()
export class OrgCertificateBrandingService {
  constructor(private readonly prisma: PrismaService) {}

  async get(user: RequestUser, idOrSlug: string): Promise<OrgCertificateBrandingStateDto> {
    const org = await this.assertOrgAdmin(user, idOrSlug);
    const current = await this.current(org.id);
    return {
      enabled: org.customCertificatesEnabled,
      current: current ? toCurrent(current) : null,
    };
  }

  /** Goes live immediately for newly issued certificates; audited. */
  async save(user: RequestUser, idOrSlug: string, input: OrgCertificateBrandingInput): Promise<OrgCertificateBrandingStateDto> {
    const org = await this.assertOrgAdmin(user, idOrSlug);
    if (!org.customCertificatesEnabled) {
      throw new ForbiddenException("Custom certificates aren't enabled for your organization. Contact GRS Learning.");
    }
    const saved = await this.prisma.$transaction(async (tx) => {
      const row = await tx.orgCertificateBranding.create({
        data: { ...input, orgId: org.id, createdById: user.id },
        select: BRANDING_SELECT,
      });
      // Strict, in-transaction audit (see certificate-admin.utils writeAudit).
      // Images are summarised by size, not stored again.
      await tx.auditLog.create({
        data: {
          actorUserId: user.id,
          action: "ORG_CERTIFICATE_BRANDING_UPDATED",
          entity: "OrgCertificateBranding",
          entityId: row.id,
          metadata: {
            orgId: org.id,
            issuerName: input.issuerName,
            signatoryName: input.signatoryName,
            signatoryTitle: input.signatoryTitle,
            address: input.address,
            phone: input.phone,
            email: input.email,
            website: input.website,
            fontPreset: input.fontPreset,
            alignment: input.alignment,
            logoAlignment: input.logoAlignment,
            signatureAlignment: input.signatureAlignment,
            footerAlignment: input.footerAlignment,
            accentColor: input.accentColor,
            textColor: input.textColor,
            paperColor: input.paperColor,
            border: input.border,
            watermark: input.watermark,
            logoBytes: input.logo.length,
            signatureBytes: input.signature.length,
            watermarkImageBytes: input.watermarkImage.length,
          },
        },
      });
      return row;
    });
    return { enabled: true, current: toCurrent(saved) };
  }

  private current(orgId: string) {
    return this.prisma.orgCertificateBranding.findFirst({
      where: { orgId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: BRANDING_SELECT,
    });
  }

  /** Same rule as OrganizationsService.assertOrgAdmin: platform admins, or an
   *  active admin of this org whose access isn't locked. */
  private async assertOrgAdmin(user: RequestUser, idOrSlug: string) {
    const org = await this.prisma.organization.findFirst({
      where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
      select: { id: true, status: true, accessLocksAt: true, customCertificatesEnabled: true },
    });
    if (!org) throw new NotFoundException("Organization not found");
    if (user.role === "ADMIN") return org;
    const member = await this.prisma.orgMember.findFirst({
      where: { orgId: org.id, userId: user.id, role: "ADMIN", removedAt: null },
      select: { id: true },
    });
    if (!member) throw new ForbiddenException("Not an admin of this organization");
    if (isOrgAccessLocked(org)) {
      throw new ForbiddenException("This organization's access is currently suspended");
    }
    return org;
  }
}
