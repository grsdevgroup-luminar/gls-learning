import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { ISSUER_BRANDING_SELECT } from "./certificate-issuer";

@Injectable()
export class CertificatesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findLegacyByUniqueId(uniqueId: string) {
    return this.prisma.legacyCertificate.findFirst({
      where: { uniqueId: { equals: uniqueId, mode: "insensitive" } },
    });
  }

  findLegacyBySerial(serial: string) {
    return this.prisma.legacyCertificate.findFirst({
      where: { serial: { equals: serial, mode: "insensitive" } },
    });
  }

  findBySerial(serial: string) {
    return this.prisma.certificate.findUnique({
      where: { serial },
      select: {
        id: true,
        serial: true,
        uniqueId: true,
        learnerName: true,
        courseNumber: true,
        issuedAt: true,
        courseStartDate: true,
        courseEndDate: true,
        revokedAt: true,
        branding: ISSUER_BRANDING_SELECT,
        enrollment: {
          select: {
            userId: true,
            enrolledAt: true,
            completedAt: true,
            course: { select: { courseNumber: true, title: true, slug: true, isoStandard: true, certifiedBy: true, certifiedFor: true } },
          },
        },
      },
    });
  }

  findByUniqueId(uniqueId: string) {
    return this.prisma.certificate.findUnique({
      where: { uniqueId },
      select: {
        id: true,
        serial: true,
        uniqueId: true,
        learnerName: true,
        courseNumber: true,
        issuedAt: true,
        courseStartDate: true,
        courseEndDate: true,
        revokedAt: true,
        branding: ISSUER_BRANDING_SELECT,
        enrollment: {
          select: {
            userId: true,
            enrolledAt: true,
            completedAt: true,
            course: { select: { courseNumber: true, title: true, slug: true, isoStandard: true, certifiedBy: true, certifiedFor: true } },
          },
        },
      },
    });
  }

  findBySerialForUser(serial: string, userId: string) {
    return this.prisma.certificate.findFirst({
      where: {
        serial,
        enrollment: { userId },
      },
      select: {
        id: true,
        serial: true,
        uniqueId: true,
        learnerName: true,
        courseNumber: true,
        issuedAt: true,
        courseStartDate: true,
        courseEndDate: true,
        revokedAt: true,
        branding: ISSUER_BRANDING_SELECT,
        enrollment: {
          select: {
            userId: true,
            enrolledAt: true,
            completedAt: true,
            course: { select: { courseNumber: true, title: true, slug: true, isoStandard: true, certifiedBy: true, certifiedFor: true } },
          },
        },
      },
    });
  }
}
