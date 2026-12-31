import { Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { CertificateVerificationDto } from "@grslearning/shared";
import { CertificatesRepository } from "./certificates.repository";
import { apiBaseUrl, certificateVerifyUrl } from "../../common/utils/urls";
import type { Env } from "../../config/env";
import { CertificatePdfService } from "./certificate-pdf.service";
import { certificateCourse, toIssuer } from "./certificate-issuer";

@Injectable()
export class CertificatesService {
  constructor(
    private readonly repo: CertificatesRepository,
    private readonly config: ConfigService<Env, true>,
    private readonly certificatePdfService: CertificatePdfService,
  ) {}

  /**
   * New verification links use the certificate number. Previously issued
   * Unique ID links remain valid. The lookup is public, but it exposes a learner's name, so
   * nothing else about the
   * account (email, id, other enrolments) is ever returned.
   */
  private async findBySerial(serial: string) {
    const cert = await this.repo.findBySerial(serial);
    // A revoked certificate is treated exactly like one that doesn't exist.
    if (!cert || cert.revokedAt) throw new NotFoundException("Certificate not found");
    return cert;
  }

  async verify(serial: string): Promise<CertificateVerificationDto> {
    const found = await this.repo.findBySerial(serial) ?? await this.repo.findByUniqueId(serial);
    const cert = found && !found.revokedAt ? found : null;
    if (!cert) {
      const legacy = await this.repo.findLegacyBySerial(serial.trim())
        ?? await this.repo.findLegacyByUniqueId(serial.trim());
      if (!legacy) throw new NotFoundException("Certificate not found");
      return {
        valid: true,
        legacy: true,
        serial: legacy.serial,
        uniqueId: legacy.uniqueId ?? "",
        learnerName: legacy.learnerName,
        courseTitle: legacyCourseTitle(legacy),
        courseSlug: "",
        courseNumber: legacy.courseNumber ?? "",
        courseType: legacy.courseType ?? null,
        courseStartDate: legacy.courseStartDate.toISOString(),
        courseEndDate: legacy.courseEndDate.toISOString(),
        issuedAt: legacy.issuedAt.toISOString(),
        expiresAt: legacy.expiresAt?.toISOString() ?? null,
        expired: isExpired(legacy.expiresAt),
        isoStandard: legacy.standard ?? "",
        certifiedBy: "",
        certifiedFor: "",
        issuer: null,
        verificationUrl: certificateVerifyUrl(
          this.config.get("FRONTEND_URL", { infer: true }),
          legacy.serial,
        ),
      };
    }
    const verificationUrl = certificateVerifyUrl(
      this.config.get("FRONTEND_URL", { infer: true }),
      cert.serial,
    );
    const course = certificateCourse(cert);
    return {
      valid: true,
      serial: cert.serial,
      learnerName: cert.learnerName,
      courseTitle: course.title,
      courseSlug: course.slug,
      uniqueId: cert.uniqueId,
      courseNumber: cert.courseNumber,
      courseStartDate: (cert.courseStartDate ?? cert.enrollment?.enrolledAt ?? cert.issuedAt).toISOString(),
      courseEndDate: (cert.courseEndDate ?? cert.enrollment?.completedAt ?? cert.issuedAt).toISOString(),
      verificationUrl,
      isoStandard: course.isoStandard,
      certifiedBy: course.certifiedBy,
      certifiedFor: course.certifiedFor,
      issuer: toIssuer(cert.branding),
      issuedAt: cert.issuedAt.toISOString(),
    };
  }

  async pdf(serial: string): Promise<Buffer> {
    const cert = await this.findBySerial(serial);
    return this.certificatePdfService.render(cert.serial);
  }

  async pdfForUser(serial: string, userId: string): Promise<Buffer> {
    const cert = await this.repo.findBySerialForUser(serial, userId);
    if (!cert || cert.revokedAt) throw new NotFoundException("Certificate not found");
    return this.certificatePdfService.render(cert.serial);
  }


  /** Where `CertificateDto.pdfUrl` points when the row has no stored file. */
  pdfUrlFor(serial: string): string {
    return `${apiBaseUrl(this.config)}/certificates/${serial}/pdf`;
  }
}

/** Course line for a legacy certificate: its printed course name, or the
 *  standard when it has none. No "Lead Auditor" prefix: not every course was one. */
export function legacyCourseTitle(legacy: { courseName: string | null; standard: string | null }): string {
  if (legacy.courseName) return legacy.courseName;
  return legacy.standard || "Certificate";
}

/** Expired once the last valid day (a UTC date) is over. */
export function isExpired(expiresAt: Date | null, now = new Date()): boolean {
  if (!expiresAt) return false;
  return now.getTime() >= expiresAt.getTime() + 24 * 60 * 60 * 1000;
}
