import { Module } from "@nestjs/common";
import { CertificatesController } from "./certificates.controller";
import { CertificatesService } from "./certificates.service";
import { CertificatesRepository } from "./certificates.repository";
import { CertificatePdfService } from "./certificate-pdf.service";
import { LegacyCertificatesController } from "./legacy-certificates.controller";
import { LegacyCertificatesService } from "./legacy-certificates.service";
import { IssuedCertificatesController } from "./issued-certificates.controller";
import { IssuedCertificatesService } from "./issued-certificates.service";

@Module({
  controllers: [CertificatesController, LegacyCertificatesController, IssuedCertificatesController],
  providers: [CertificatesService, CertificatesRepository, CertificatePdfService, LegacyCertificatesService, IssuedCertificatesService],
  exports: [CertificatesService],
})
export class CertificatesModule {}
