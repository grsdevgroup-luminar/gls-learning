import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { formatStandardName } from "@grslearning/shared";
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
  uniqueId: string;
  learnerName: string;
  standard: string;
  courseNumber: string;
  courseStartDate: string;
  courseEndDate: string;
  issuedAt: string;
};

type RowError = { row: number; message: string };

const fields: (keyof ImportRow)[] = [
  "serial", "uniqueId", "learnerName", "standard", "courseNumber",
  "courseStartDate", "courseEndDate", "issuedAt",
];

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
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        errors.push({ row: rowNumber, message: "Invalid certificate row." });
        return;
      }
      const data = raw as Record<string, unknown>;
      const row = {} as ImportRow;
      let invalid = false;
      for (const field of fields) {
        const value = data[field];
        if (typeof value !== "string" || !value.trim() || value.length > 300) {
          errors.push({ row: rowNumber, message: `${field} is required and must be at most 300 characters.` });
          invalid = true;
        } else {
          row[field] = field === "standard" ? formatStandardName(value) : value.trim();
        }
      }
      if (invalid) return;
      const start = dateValue(row.courseStartDate);
      const end = dateValue(row.courseEndDate);
      const issued = dateValue(row.issuedAt);
      const invalidDate = !start ? ["Course start", row.courseStartDate] :
        !end ? ["Course end", row.courseEndDate] :
        !issued ? ["Issue", row.issuedAt] : null;
      if (invalidDate) {
        errors.push({ row: rowNumber, message: `${invalidDate[0]} date "${invalidDate[1]}" is invalid. Use YYYY-MM-DD.` });
      } else if (start! > end! || end! > issued!) {
        errors.push({ row: rowNumber, message: `Date order is invalid: start ${row.courseStartDate}, end ${row.courseEndDate}, issue ${row.issuedAt}.` });
      }
      const idKey = row.uniqueId.toLowerCase();
      const serialKey = row.serial.toLowerCase();
      if (seenIds.has(idKey) || seenSerials.has(serialKey)) {
        errors.push({ row: rowNumber, message: "Duplicate Unique ID or Certificate Number in this batch." });
      }
      seenIds.add(idKey);
      seenSerials.add(serialKey);
      rows.push(row);
      rowNumbers.push(rowNumber);
    });

    // A Unique ID must not equal another row's certificate number either.
    rows.forEach((row, index) => {
      if (rows.some((other, otherIndex) => otherIndex !== index &&
        (other.serial.toLowerCase() === row.uniqueId.toLowerCase() || other.uniqueId.toLowerCase() === row.serial.toLowerCase()))) {
        errors.push({ row: rowNumbers[index], message: "An ID matches another row's Certificate Number." });
      }
    });

    if (rows.length) {
      const identifiers = rows.flatMap((row) => [row.uniqueId, row.serial]);
      const [current, legacy] = await Promise.all([
        this.prisma.certificate.findMany({
          where: { OR: identifiers.flatMap((value) => [
            { uniqueId: { equals: value, mode: "insensitive" as const } },
            { serial: { equals: value, mode: "insensitive" as const } },
          ]) },
          select: { uniqueId: true, serial: true },
        }),
        this.prisma.legacyCertificate.findMany({
          where: { OR: identifiers.flatMap((value) => [
            { uniqueId: { equals: value, mode: "insensitive" as const } },
            { serial: { equals: value, mode: "insensitive" as const } },
          ]) },
          select: { uniqueId: true, serial: true },
        }),
      ]);
      const existing = new Set([...current, ...legacy].flatMap((item) => [item.uniqueId.toLowerCase(), item.serial.toLowerCase()]));
      rows.forEach((row, index) => {
        if (existing.has(row.uniqueId.toLowerCase()) || existing.has(row.serial.toLowerCase())) {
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
        data: preview.rows.map((row) => ({
          ...row,
          courseStartDate: dateValue(row.courseStartDate)!,
          courseEndDate: dateValue(row.courseEndDate)!,
          issuedAt: dateValue(row.issuedAt)!,
          importedById: adminId,
        })),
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
   *  Course Number or standard (case-insensitive, partial). */
  async list(query: { page?: string; pageSize?: string; q?: string }) {
    const { pageSize, requestedPage } = pageParams(query);
    const q = (query.q ?? "").trim().slice(0, 200);
    const where = q
      ? {
          OR: (["learnerName", "serial", "uniqueId", "courseNumber", "standard"] as const).map((field) => ({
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
    if (await identifierClash(this.prisma, [row.uniqueId, row.serial], { legacyId: id })) throw new ConflictException("Another certificate already uses this Unique ID or Certificate Number.");

    const data = {
      ...row,
      courseStartDate: dateValue(row.courseStartDate)!,
      courseEndDate: dateValue(row.courseEndDate)!,
      issuedAt: dateValue(row.issuedAt)!,
    };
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
  id: true, serial: true, uniqueId: true, learnerName: true, standard: true,
  courseNumber: true, courseStartDate: true, courseEndDate: true,
  issuedAt: true, source: true, importedAt: true,
} as const;

type ListRow = {
  serial: string; uniqueId: string; learnerName: string; standard: string; courseNumber: string;
  courseStartDate: Date; courseEndDate: Date; issuedAt: Date;
};

/** Plain, JSON-friendly copy of the printed fields for the audit log. */
function snapshot(row: ListRow) {
  return {
    serial: row.serial,
    uniqueId: row.uniqueId,
    learnerName: row.learnerName,
    standard: row.standard,
    courseNumber: row.courseNumber,
    courseStartDate: row.courseStartDate.toISOString().slice(0, 10),
    courseEndDate: row.courseEndDate.toISOString().slice(0, 10),
    issuedAt: row.issuedAt.toISOString().slice(0, 10),
  };
}

/** Field and date checks shared by add, import and edit. */
function validateRow(raw: unknown): { row: ImportRow | null; errors: string[] } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { row: null, errors: ["Invalid certificate row."] };
  }
  const data = raw as Record<string, unknown>;
  const errors: string[] = [];
  const row = {} as ImportRow;
  for (const field of fields) {
    const value = data[field];
    if (typeof value !== "string" || !value.trim() || value.length > 300) {
      errors.push(`${field} is required and must be at most 300 characters.`);
    } else {
      row[field] = field === "standard" ? formatStandardName(value) : value.trim();
    }
  }
  if (errors.length) return { row: null, errors };
  const start = dateValue(row.courseStartDate);
  const end = dateValue(row.courseEndDate);
  const issued = dateValue(row.issuedAt);
  const invalidDate = !start ? ["Course start", row.courseStartDate] :
    !end ? ["Course end", row.courseEndDate] :
    !issued ? ["Issue", row.issuedAt] : null;
  if (invalidDate) {
    errors.push(`${invalidDate[0]} date "${invalidDate[1]}" is invalid. Use YYYY-MM-DD.`);
  } else if (start! > end! || end! > issued!) {
    errors.push(`Date order is invalid: start ${row.courseStartDate}, end ${row.courseEndDate}, issue ${row.issuedAt}.`);
  }
  return { row, errors };
}
