import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { formatStandardName, normalizeLegacyCourseType } from "@grslearning/shared";
import { PrismaService } from "../../prisma/prisma.service";
import {
  dateValue,
  identifierClash,
  isUniqueViolation,
  pageParams,
  requireConfirmSerial,
  requireReason,
  writeAudit,
} from "./certificate-admin.utils";

type ImportRow = {
  serial: string;
  /** Optional: some older certificates (e.g. first aid) were printed without one. */
  uniqueId: string | null;
  learnerName: string;
  /** Printed course name. When empty, the course shows as the standard. */
  courseName: string | null;
  /** e.g. "Lead Auditor" or a custom type; null for courses like first aid. */
  courseType: string | null;
  standard: string | null;
  courseNumber: string | null;
  courseStartDate: string;
  courseEndDate: string;
  issuedAt: string;
  /** Last valid day, if the certificate expires. */
  expiresAt: string | null;
};

type RowError = { row: number; message: string };

const MAX_FIELD = 300;

/** The numbers a certificate can be verified by: always its Certificate Number, plus its Unique ID if it has one. */
function identifiersOf(row: { serial: string; uniqueId: string | null }): string[] {
  return row.uniqueId ? [row.serial, row.uniqueId] : [row.serial];
}

function toDates(row: ImportRow) {
  return {
    courseStartDate: dateValue(row.courseStartDate)!,
    courseEndDate: dateValue(row.courseEndDate)!,
    issuedAt: dateValue(row.issuedAt)!,
    expiresAt: row.expiresAt ? dateValue(row.expiresAt)! : null,
  };
}

@Injectable()
export class LegacyCertificatesService {
  constructor(private readonly prisma: PrismaService) {}

  async preview(body: unknown) {
    if (!body || typeof body !== "object" || !Array.isArray((body as { rows?: unknown }).rows)) {
      throw new BadRequestException("Upload a CSV with certificate rows.");
    }
    const rawRows = (body as { rows: unknown[] }).rows;
    if (rawRows.length === 0 || rawRows.length > 100) {
      throw new BadRequestException("Import between 1 and 100 certificates at a time.");
    }

    const errors: RowError[] = [];
    const rows: ImportRow[] = [];
    const rowNumbers: number[] = [];
    const seenIds = new Set<string>();
    const seenSerials = new Set<string>();

    rawRows.forEach((raw, index) => {
      const rowNumber = index + 1;
      const { row, errors: rowErrors } = validateRow(raw);
      rowErrors.forEach((message) => errors.push({ row: rowNumber, message }));
      if (!row) return;
      const serialKey = row.serial.toLowerCase();
      const idKey = row.uniqueId?.toLowerCase();
      if (seenSerials.has(serialKey) || (idKey && seenIds.has(idKey))) {
        errors.push({ row: rowNumber, message: "Duplicate Unique ID or Certificate Number in this batch." });
      }
      seenSerials.add(serialKey);
      if (idKey) seenIds.add(idKey);
      rows.push(row);
      rowNumbers.push(rowNumber);
    });

    // A Unique ID must not equal another row's certificate number either.
    rows.forEach((row, index) => {
      const serial = row.serial.toLowerCase();
      const uniqueId = row.uniqueId?.toLowerCase();
      if (rows.some((other, otherIndex) => otherIndex !== index &&
        ((uniqueId && other.serial.toLowerCase() === uniqueId) || other.uniqueId?.toLowerCase() === serial))) {
        errors.push({ row: rowNumbers[index], message: "An ID matches another row's Certificate Number." });
      }
    });

    if (rows.length) {
      const identifiers = rows.flatMap(identifiersOf);
      const or = identifiers.flatMap((value) => [
        { uniqueId: { equals: value, mode: "insensitive" as const } },
        { serial: { equals: value, mode: "insensitive" as const } },
      ]);
      const [current, legacy] = await Promise.all([
        this.prisma.certificate.findMany({ where: { OR: or }, select: { uniqueId: true, serial: true } }),
        this.prisma.legacyCertificate.findMany({ where: { OR: or }, select: { uniqueId: true, serial: true } }),
      ]);
      const existing = new Set(
        [...current, ...legacy].flatMap((item) => identifiersOf(item).map((value) => value.toLowerCase())),
      );
      rows.forEach((row, index) => {
        if (identifiersOf(row).some((value) => existing.has(value.toLowerCase()))) {
          errors.push({ row: rowNumbers[index], message: "Unique ID or Certificate Number already exists." });
        }
      });
    }
    return { total: rawRows.length, valid: rawRows.length - new Set(errors.map((error) => error.row)).size, errors, rows };
  }

  async import(body: unknown, adminId: string) {
    const preview = await this.preview(body);
    if (preview.errors.length) {
      throw new BadRequestException(preview.errors.map((error) => `Record ${error.row}: ${error.message}`));
    }
    try {
      await this.prisma.legacyCertificate.createMany({
        data: preview.rows.map((row) => ({ ...row, ...toDates(row), importedById: adminId })),
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        throw new ConflictException("A Certificate Number or Unique ID was added by someone else. Refresh and try again.");
      }
      throw error;
    }
    return { imported: preview.rows.length };
  }

  async add(body: unknown, adminId: string) {
    const result = await this.import({ rows: [body] }, adminId);
    return { created: result.imported === 1 };
  }

  /** Paged, newest first. `q` matches holder, Certificate Number, Unique ID,
   *  Course Number, course name or standard (case-insensitive, partial). */
  async list(query: { page?: string; pageSize?: string; q?: string }) {
    const { pageSize, requestedPage } = pageParams(query);
    const q = (query.q ?? "").trim().slice(0, 200);
    const where = q
      ? {
          OR: (["learnerName", "serial", "uniqueId", "courseNumber", "courseName", "standard"] as const).map((field) => ({
            [field]: { contains: q, mode: "insensitive" as const },
          })),
        }
      : {};
    const total = await this.prisma.legacyCertificate.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, totalPages);
    const items = await this.prisma.legacyCertificate.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ importedAt: "desc" }, { id: "desc" }],
      select: LIST_SELECT,
    });
    return { items, total, page, pageSize, totalPages };
  }

  /**
   * Corrects a certificate's printed details. Same validation as adding one,
   * and its new numbers must not clash with any other certificate (legacy or
   * issued here). A reason is required; the before/after values go to the
   * audit log so every change can be traced and undone.
   */
  async update(id: string, body: unknown, adminId: string) {
    const reason = requireReason(body);
    const existing = await this.prisma.legacyCertificate.findUnique({ where: { id }, select: LIST_SELECT });
    if (!existing) throw new NotFoundException("Certificate not found. It may have been removed.");

    const { row, errors } = validateRow(body);
    if (errors.length || !row) throw new BadRequestException(errors);
    if (await identifierClash(this.prisma, identifiersOf(row), { legacyId: id })) throw new ConflictException("Another certificate already uses this Unique ID or Certificate Number.");

    const data = { ...row, ...toDates(row) };
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const saved = await tx.legacyCertificate.update({ where: { id }, data, select: LIST_SELECT });
        await writeAudit(tx, {
          actorUserId: adminId,
          action: "LEGACY_CERTIFICATE_UPDATED",
          entity: "LegacyCertificate",
          entityId: id,
          metadata: { reason, before: snapshot(existing), after: snapshot(saved) },
        });
        return saved;
      });
      return updated;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException("Another certificate already uses this Unique ID or Certificate Number.");
      }
      throw error;
    }
  }

  /**
   * Permanently removes a certificate, after which its numbers no longer
   * verify. Guarded twice: the admin must type the exact Certificate Number
   * and give a reason. The full record is kept in the audit log.
   */
  async remove(id: string, body: unknown, adminId: string) {
    const reason = requireReason(body);
    const existing = await this.prisma.legacyCertificate.findUnique({ where: { id }, select: LIST_SELECT });
    if (!existing) throw new NotFoundException("Certificate not found. It may have been removed.");
    requireConfirmSerial(body, existing.serial);
    await this.prisma.$transaction(async (tx) => {
      await tx.legacyCertificate.delete({ where: { id } });
      await writeAudit(tx, {
        actorUserId: adminId,
        action: "LEGACY_CERTIFICATE_DELETED",
        entity: "LegacyCertificate",
        entityId: id,
        metadata: { reason, deleted: snapshot(existing) },
      });
    });
    return { removed: true };
  }

}

const LIST_SELECT = {
  id: true, serial: true, uniqueId: true, learnerName: true, courseName: true, courseType: true, standard: true,
  courseNumber: true, courseStartDate: true, courseEndDate: true, issuedAt: true, expiresAt: true,
  source: true, importedAt: true,
} as const;

type ListRow = {
  serial: string; uniqueId: string | null; learnerName: string; courseName: string | null;
  courseType: string | null; standard: string | null; courseNumber: string | null;
  courseStartDate: Date; courseEndDate: Date; issuedAt: Date; expiresAt: Date | null;
};

/** Plain, JSON-friendly copy of the printed fields for the audit log. */
function snapshot(row: ListRow) {
  return {
    serial: row.serial,
    uniqueId: row.uniqueId,
    learnerName: row.learnerName,
    courseName: row.courseName,
    courseType: row.courseType,
    standard: row.standard,
    courseNumber: row.courseNumber,
    courseStartDate: row.courseStartDate.toISOString().slice(0, 10),
    courseEndDate: row.courseEndDate.toISOString().slice(0, 10),
    issuedAt: row.issuedAt.toISOString().slice(0, 10),
    expiresAt: row.expiresAt ? row.expiresAt.toISOString().slice(0, 10) : null,
  };
}

/** Field and date checks shared by add, import and edit. */
function validateRow(raw: unknown): { row: ImportRow | null; errors: string[] } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { row: null, errors: ["Invalid certificate row."] };
  }
  const data = raw as Record<string, unknown>;
  const errors: string[] = [];
  /** Trimmed text; null when an optional field is missing or blank. */
  const read = (field: keyof ImportRow, required: boolean): string | null => {
    const value = data[field];
    const blank = value === undefined || value === null || (typeof value === "string" && !value.trim());
    if (blank && !required) return null;
    if (blank || typeof value !== "string" || value.length > MAX_FIELD) {
      errors.push(required
        ? `${field} is required and must be at most ${MAX_FIELD} characters.`
        : `${field} must be at most ${MAX_FIELD} characters.`);
      return null;
    }
    return value.trim();
  };
  const standard = read("standard", false);
  const courseType = read("courseType", false);
  const row: ImportRow = {
    serial: read("serial", true) ?? "",
    uniqueId: read("uniqueId", false),
    learnerName: read("learnerName", true) ?? "",
    courseName: read("courseName", false),
    courseType: normalizeLegacyCourseType(courseType),
    standard: standard === null ? null : formatStandardName(standard),
    courseNumber: read("courseNumber", false),
    courseStartDate: read("courseStartDate", true) ?? "",
    courseEndDate: read("courseEndDate", true) ?? "",
    issuedAt: read("issuedAt", true) ?? "",
    expiresAt: read("expiresAt", false),
  };
  if (errors.length) return { row: null, errors };
  if (!row.courseName && !row.standard) {
    errors.push("Give a course name or a standard, so the certificate shows which course it is for.");
  }
  const start = dateValue(row.courseStartDate);
  const end = dateValue(row.courseEndDate);
  const issued = dateValue(row.issuedAt);
  const expires = row.expiresAt ? dateValue(row.expiresAt) : null;
  const invalidDate = !start ? ["Course start", row.courseStartDate] :
    !end ? ["Course end", row.courseEndDate] :
    !issued ? ["Issue", row.issuedAt] :
    row.expiresAt && !expires ? ["Expiry", row.expiresAt] : null;
  if (invalidDate) {
    errors.push(`${invalidDate[0]} date "${invalidDate[1]}" is invalid. Use YYYY-MM-DD.`);
  } else if (start! > end! || end! > issued!) {
    errors.push(`Date order is invalid: start ${row.courseStartDate}, end ${row.courseEndDate}, issue ${row.issuedAt}.`);
  } else if (expires && expires <= issued!) {
    errors.push(`Expiry date ${row.expiresAt} must be after the issue date ${row.issuedAt}.`);
  }
  return { row, errors };
}
