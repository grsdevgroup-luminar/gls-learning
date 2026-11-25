import { Module } from "@nestjs/common";
import { CertificatesController } from "./certificates.controller";
import { CertificatesService } from "./certificates.service";
import { CertificatesRepository } from "./certificates.repository";
import { CertificatePdfService } from "./certificate-pdf.service";
import { LegacyCertificatesController } from "./legacy-certificates.controller";
import { LegacyCertificatesService } from "./legacy-certificates.service";

@Module({
  controllers: [CertificatesController, LegacyCertificatesController],
  providers: [CertificatesService, CertificatesRepository, CertificatePdfService, LegacyCertificatesService],
  exports: [CertificatesService],
})
export class CertificatesModule {}
