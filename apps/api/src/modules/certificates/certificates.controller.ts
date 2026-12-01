import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Param,
  Query,
  Res,
  StreamableFile,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { CurrentUser, Public, type RequestUser } from "../../common/decorators/decorators";
import { CertificatesService } from "./certificates.service";

@ApiTags("certificates")
@Controller("certificates")
export class CertificatesController {
  constructor(
    private readonly certificates: CertificatesService,
  ) {}

  /** A query parameter preserves certificate numbers containing slashes through
   * proxies that decode %2F before matching API path segments. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Get("verify")
  @ApiOperation({ summary: "Verify a certificate by its printed number" })
  @ApiQuery({ name: "number", required: true, description: "Certificate Number, including any printed slashes" })
  verifyByNumber(@Query("number") number?: string) {
    const identifier = typeof number === "string" ? number.trim() : "";
    if (!identifier || identifier.length > 300) {
      throw new BadRequestException("Enter a Certificate Number of at most 300 characters.");
    }
    return this.certificates.verify(identifier);
  }

  /** Private download; the public serial is checked against the authenticated user. */
  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Get("me/:serial/pdf")
  @Header("Content-Type", "application/pdf")
  @Header("Cache-Control", "private, no-store")
  @ApiProduces("application/pdf")
  @ApiOperation({ summary: "Download the authenticated user's certificate" })
  async myPdf(
    @CurrentUser() user: RequestUser,
    @Param("serial") serial: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const pdf = await this.certificates.pdfForUser(serial, user.id);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="grslearning-certificate-${serial}.pdf"`,
    );
    return new StreamableFile(pdf);
  }

  /**
   * Public verification: an employer pasting a certificate number or older Unique ID gets back who earned it,
   * for what, and when — nothing else about the account. Rate-limited well
   * below the default so the endpoint can't be used to enumerate serials.
   */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Get(":serial")
  @ApiOperation({
    summary: "Verify a certificate by certificate number or Unique ID",
    description:
      "Public. Returns the learner name, course and issue date for a valid certificate number or previously issued Unique ID; 404 otherwise.",
  })
  @ApiOkResponse({
    schema: {
      type: "object",
      properties: {
        valid: { type: "boolean", example: true },
        serial: { type: "string", example: "CERT-9F2C71A0B4D3" },
        uniqueId: { type: "string", example: "0A7K3M9Q2R5T" },
        learnerName: { type: "string", example: "Ada Lovelace" },
        courseTitle: { type: "string", example: "Advanced TypeScript" },
        courseSlug: { type: "string", example: "advanced-typescript" },
        issuedAt: { type: "string", format: "date-time" },
      },
    },
  })
  verify(@Param("serial") serial: string) {
    return this.certificates.verify(serial);
  }

  /** The printable certificate. Public for the same reason as verification. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Get(":serial/pdf")
  @Header("Content-Type", "application/pdf")
  @Header("Cache-Control", "public, max-age=300")
  @ApiProduces("application/pdf")
  @ApiOperation({ summary: "Download a certificate as a PDF" })
  async pdf(
    @Param("serial") serial: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const pdf = await this.certificates.pdf(serial);
    res.setHeader(
      "Content-Disposition",
      `inline; filename="grslearning-certificate-${serial}.pdf"`,
    );
    return new StreamableFile(pdf);
  }
}
