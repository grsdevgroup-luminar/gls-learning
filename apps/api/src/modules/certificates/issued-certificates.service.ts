import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { EmailService } from "../email/email.service";
import { NotificationsService, type NotifyInput } from "../notifications/notifications.service";
import { certificateCourse } from "./certificate-issuer";
import {
  dateValue,
  identifierClash,
  isoDay,
  isUniqueViolation,
  pageParams,
  requireConfirmSerial,
  requireReason,
  writeAudit,
} from "./certificate-admin.utils";

const SELECT = {
  id: true,
  serial: true,
  uniqueId: true,
  learnerName: true,
  courseNumber: true,
  issuedAt: true,
  courseStartDate: true,
  courseEndDate: true,
  revokedAt: true,
  revokedReason: true,
  issuedBy: { select: { name: true, role: true } },
  enrollment: {
    select: {
      userId: true,
      enrolledAt: true,
      completedAt: true,
      user: { select: { email: true } },
      course: { select: { title: true, isoStandard: true } },
    },
  },
  // Issued without an account: these stand in for the enrollment.
  learnerEmail: true,
  course: { select: { title: true, isoStandard: true } },
} as const satisfies Prisma.CertificateSelect;

type Row = Prisma.CertificateGetPayload<{ select: typeof SELECT }>;

type Notice = Pick<NotifyInput, "event" | "title" | "body">;

const EDIT_FIELDS = ["learnerName", "serial", "uniqueId", "courseNumber", "courseStartDate", "courseEndDate", "issuedAt"] as const;
type EditFields = Record<(typeof EDIT_FIELDS)[number], string>;

/** Dates as printed: the admin's correction if any, else the enrollment's. */
function printedDates(row: Row) {
  return {
    courseStartDate: isoDay(row.courseStartDate ?? row.enrollment?.enrolledAt ?? row.issuedAt)!,
    courseEndDate: isoDay(row.courseEndDate ?? row.enrollment?.completedAt ?? row.issuedAt)!,
    issuedAt: isoDay(row.issuedAt)!,
  };
}

function toDto(row: Row) {
  const course = certificateCourse(row);
  return {
    id: row.id,
    serial: row.serial,
    uniqueId: row.uniqueId,
    learnerName: row.learnerName,
    /** Null = issued without an account and no email was given. */
    learnerEmail: row.enrollment?.user.email ?? row.learnerEmail,
    hasAccount: !!row.enrollment,
    courseTitle: course.title,
    /** The course's ISO standard — same meaning as a legacy certificate's `standard`. */
    standard: course.isoStandard,
    courseNumber: row.courseNumber,
    ...printedDates(row),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    revokedReason: row.revokedReason,
    /** Who issued it for an in-person class; null = automatic on completion. */
    issuedBy: row.issuedBy,
  };
}

/** JSON-friendly copy of the printed fields for the audit log. */
function snapshot(row: Row) {
  const { learnerEmail: _email, courseTitle: _title, standard: _standard, issuedBy: _issuedBy, hasAccount: _hasAccount, ...rest } = toDto(row);
  return rest;
}

/**
 * Admin tools for certificates issued on this platform. Unlike legacy ones
 * these are tied to an enrollment and created automatically on completion,
 * so "remove" is a revocation: the row stays (which stops a new certificate
 * being issued) but it no longer verifies, prints or shows to the learner.
 */
@Injectable()
export class IssuedCertificatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly email: EmailService,
  ) {}

  /** In-app notice written with the change; the email goes out after commit
   *  so a rolled-back change never emails the learner. No account → no in-app. */
  private async notifyLearner(row: Row, notice: Notice, tx: Prisma.TransactionClient) {
    if (row.enrollment)
      await this.notifications.notify({ ...notice, userId: row.enrollment.userId, href: "/dashboard/certificates" }, tx);
  }

  private emailLearner(row: Row, notice: Notice, guestHref: string) {
    const sent = row.enrollment
      ? this.notifications.notifyEmailAfterCommit({ ...notice, userId: row.enrollment.userId, href: "/dashboard/certificates" })
      : row.learnerEmail
        ? this.email.sendGuestNotice(notice.event, row.learnerEmail, row.learnerName, notice.title, notice.body, guestHref, `${row.id}|${Date.now()}`)
        : undefined;
    void sent?.catch(() => undefined);
  }

  async list(query: { page?: string; pageSize?: string; q?: string; status?: string }) {
    const { pageSize, requestedPage } = pageParams(query);
    const q = (query.q ?? "").trim().slice(0, 200);
    const contains = { contains: q, mode: "insensitive" as const };
    const where: Prisma.CertificateWhereInput = {
      ...(query.status === "revoked" ? { revokedAt: { not: null } } : query.status === "all" ? {} : { revokedAt: null }),
      ...(q
        ? {
            OR: [
              { learnerName: contains },
              { serial: contains },
              { uniqueId: contains },
              { courseNumber: contains },
              { enrollment: { course: { title: contains } } },
              { enrollment: { course: { isoStandard: contains } } },
              { enrollment: { user: { email: contains } } },
              { course: { title: contains } },
              { course: { isoStandard: contains } },
              { learnerEmail: contains },
            ],
          }
        : {}),
    };
    const total = await this.prisma.certificate.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, totalPages);
    const rows = await this.prisma.certificate.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
      select: SELECT,
    });
    return { items: rows.map(toDto), total, page, pageSize, totalPages };
  }

  /**
   * Corrects what the certificate prints. The course title comes from the
   * course itself and isn't edited here. Course dates are stored as
   * corrections on the certificate only — the learner's enrollment is left
   * untouched.
   */
  async update(id: string, body: unknown, adminId: string) {
    const reason = requireReason(body);
    const existing = await this.find(id);
    const input = parseFields(body);
    const before = printedDates(existing);

    if (await identifierClash(this.prisma, [input.serial, input.uniqueId], { certificateId: id })) {
      throw new ConflictException("Another certificate already uses this Unique ID or Certificate Number.");
    }

    // Only store a date correction when it differs from what the enrollment
    // would print anyway, so untouched dates keep following the enrollment.
    // Without an enrollment the dates live on the certificate alone.
    const enrollmentStart = existing.enrollment && isoDay(existing.enrollment.enrolledAt);
    const enrollmentEnd = existing.enrollment && isoDay(existing.enrollment.completedAt ?? existing.issuedAt);
    const data: Prisma.CertificateUpdateInput = {
      learnerName: input.learnerName,
      serial: input.serial,
      uniqueId: input.uniqueId,
      courseNumber: input.courseNumber,
      courseStartDate: input.courseStartDate === enrollmentStart ? null : dateValue(input.courseStartDate),
      courseEndDate: input.courseEndDate === enrollmentEnd ? null : dateValue(input.courseEndDate),
      // Keep the original timestamp unless the date itself changed.
      ...(input.issuedAt !== before.issuedAt ? { issuedAt: dateValue(input.issuedAt)! } : {}),
      // Any stored PDF file would show the old details; the live render takes over.
      pdfUrl: null,
    };

    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.certificate.update({ where: { id }, data, select: SELECT });
        await writeAudit(tx, {
          actorUserId: adminId,
          action: "CERTIFICATE_UPDATED",
          entity: "Certificate",
          entityId: id,
          metadata: { reason, before: snapshot(existing), after: snapshot(updated) },
        });
        return updated;
      });
      return toDto(saved);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException("Another certificate already uses this Unique ID or Certificate Number.");
      }
      throw error;
    }
  }

  /** Revoke: needs the exact Certificate Number typed and a reason. */
  async revoke(id: string, body: unknown, adminId: string) {
    const reason = requireReason(body);
    const existing = await this.find(id);
    requireConfirmSerial(body, existing.serial);
    if (existing.revokedAt) throw new BadRequestException("This certificate is already revoked.");
    // The admin's reason stays internal (audit log + admin list); the
    // learner gets a neutral notice and a way to follow up.
    const notice: Notice = {
      event: "CERTIFICATE_REVOKED",
      title: "Certificate revoked",
      body: `Your certificate ${existing.serial} for ${certificateCourse(existing).title} has been revoked and can no longer be verified. If you think this is a mistake, please contact GRS Learning.`,
    };
    const saved = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.certificate.update({
        where: { id },
        data: { revokedAt: new Date(), revokedReason: reason },
        select: SELECT,
      });
      await writeAudit(tx, {
        actorUserId: adminId,
        action: "CERTIFICATE_REVOKED",
        entity: "Certificate",
        entityId: id,
        metadata: { reason, certificate: snapshot(existing) },
      });
      await this.notifyLearner(existing, notice, tx);
      return updated;
    });
    this.emailLearner(existing, notice, "/contact");
    return toDto(saved);
  }

  /** Undo a revocation; the certificate verifies and shows again. */
  async restore(id: string, body: unknown, adminId: string) {
    const reason = requireReason(body);
    const existing = await this.find(id);
    if (!existing.revokedAt) throw new BadRequestException("This certificate is not revoked.");
    const notice: Notice = {
      event: "CERTIFICATE_RESTORED",
      title: "Certificate restored",
      body: `Your certificate ${existing.serial} for ${certificateCourse(existing).title} has been restored. It can be verified again${existing.enrollment ? " and is back on your dashboard" : ""}.`,
    };
    const saved = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.certificate.update({
        where: { id },
        data: { revokedAt: null, revokedReason: null },
        select: SELECT,
      });
      await writeAudit(tx, {
        actorUserId: adminId,
        action: "CERTIFICATE_RESTORED",
        entity: "Certificate",
        entityId: id,
        metadata: { reason, previousRevocation: { at: existing.revokedAt?.toISOString(), reason: existing.revokedReason } },
      });
      await this.notifyLearner(existing, notice, tx);
      return updated;
    });
    this.emailLearner(existing, notice, `/verify/${encodeURIComponent(existing.serial)}`);
    return toDto(saved);
  }

  private async find(id: string) {
    const row = await this.prisma.certificate.findUnique({ where: { id }, select: SELECT });
    if (!row) throw new NotFoundException("Certificate not found.");
    return row;
  }
}

function parseFields(body: unknown): EditFields {
  if (!body || typeof body !== "object") throw new BadRequestException("Invalid certificate details.");
  const data = body as Record<string, unknown>;
  const fields = {} as EditFields;
  const errors: string[] = [];
  for (const field of EDIT_FIELDS) {
    const value = data[field];
    if (typeof value !== "string" || !value.trim() || value.length > 300) {
      errors.push(`${field} is required and must be at most 300 characters.`);
    } else {
      fields[field] = value.trim();
    }
  }
  if (errors.length) throw new BadRequestException(errors);
  const start = dateValue(fields.courseStartDate);
  const end = dateValue(fields.courseEndDate);
  const issued = dateValue(fields.issuedAt);
  if (!start || !end || !issued) throw new BadRequestException("Dates must be valid and use YYYY-MM-DD.");
  // Not end ≤ issue: re-completing a course moves the enrollment's completion
  // date past the original issue date, and that must not block a name fix.
  if (start > end || start > issued) {
    throw new BadRequestException("Course start must be on or before both the course end and the issue date.");
  }
  return fields;
}
