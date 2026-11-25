import { Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { CertificateVerificationDto } from "@grslearning/shared";
import { CertificatesRepository } from "./certificates.repository";
import { apiBaseUrl, certificateVerifyUrl } from "../../common/utils/urls";
import type { Env } from "../../config/env";
import { CertificatePdfService } from "./certificate-pdf.service";

@Injectable()
export class CertificatesService {
  constructor(
    private readonly repo: CertificatesRepository,
    private readonly config: ConfigService<Env, true>,
    private readonly certificatePdfService: CertificatePdfService,
  ) {}

  /**
   * New verification links use the Unique ID; previously issued serial links
   * remain valid. The lookup is public, but it exposes a learner's name, so
   * nothing else about the
   * account (email, id, other enrolments) is ever returned.
   */
  private async findBySerial(serial: string) {
    const cert = await this.repo.findBySerial(serial);
    if (!cert) throw new NotFoundException("Certificate not found");
    return cert;
  }

  async verify(serial: string): Promise<CertificateVerificationDto> {
    // Unique IDs now have no prefix; still accept previously issued UID- IDs
    // and certificate numbers that old verification links used.
    const cert = await this.repo.findByUniqueId(serial) ?? await this.repo.findBySerial(serial);
    if (!cert) {
      const legacy = await this.repo.findLegacyByUniqueId(serial.trim());
      if (!legacy) throw new NotFoundException("Certificate not found");
      return {
        valid: true,
        legacy: true,
        serial: legacy.serial,
        uniqueId: legacy.uniqueId,
        learnerName: legacy.learnerName,
        courseTitle: `Lead Auditor — ${legacy.standard}`,
        courseSlug: "",
        courseNumber: legacy.courseNumber,
        courseStartDate: legacy.courseStartDate.toISOString(),
        courseEndDate: legacy.courseEndDate.toISOString(),
        issuedAt: legacy.issuedAt.toISOString(),
        isoStandard: legacy.standard,
        verificationUrl: certificateVerifyUrl(
          this.config.get("FRONTEND_URL", { infer: true }),
          legacy.uniqueId,
        ),
      };
    }
    const verificationUrl = certificateVerifyUrl(
      this.config.get("FRONTEND_URL", { infer: true }),
      cert.uniqueId,
    );
    return {
      valid: true,
      serial: cert.serial,
      learnerName: cert.learnerName,
      courseTitle: cert.enrollment.course.title,
      courseSlug: cert.enrollment.course.slug,
      uniqueId: cert.uniqueId,
      courseNumber: cert.courseNumber,
      courseStartDate: cert.enrollment.enrolledAt.toISOString(),
      courseEndDate: (cert.enrollment.completedAt ?? cert.issuedAt).toISOString(),
      verificationUrl,
      isoStandard: cert.enrollment.course.isoStandard,
      issuedAt: cert.issuedAt.toISOString(),
    };
  }

  async pdf(serial: string): Promise<Buffer> {
    const cert = await this.findBySerial(serial);
    return this.certificatePdfService.render(cert.serial);
  }

  async pdfForUser(serial: string, userId: string): Promise<Buffer> {
    const cert = await this.repo.findBySerialForUser(serial, userId);
    if (!cert) throw new NotFoundException("Certificate not found");
    return this.certificatePdfService.render(cert.serial);
  }


  /** Where `CertificateDto.pdfUrl` points when the row has no stored file. */
  pdfUrlFor(serial: string): string {
    return `${apiBaseUrl(this.config)}/certificates/${serial}/pdf`;
  }
}
