/**
 * One-time operator import. Keep the JSON data file outside the repository.
 * Dry run: pnpm --filter @grslearning/api legacy-certificates:import --file="C:\\path\\certificates.json"
 * Apply:   pnpm --filter @grslearning/api legacy-certificates:import --file="C:\\path\\certificates.json" --apply
 */
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { LegacyCertificatesService } from "../../src/modules/certificates/legacy-certificates.service";
import type { PrismaService } from "../../src/prisma/prisma.service";

const fields = [
  "learnerName", "standard", "serial", "uniqueId", "courseNumber",
  "courseStartDate", "courseEndDate", "issuedAt",
] as const;

function sameRecord(input: Record<string, unknown>, existing: Record<string, unknown>): boolean {
  return fields.every((field) => {
    const value = existing[field];
    const stored = value instanceof Date ? value.toISOString().slice(0, 10) : value;
    return typeof input[field] === "string" && input[field].trim() === stored;
  });
}

async function main() {
  const file = process.argv.find((arg) => arg.startsWith("--file="))?.slice(7);
  const apply = process.argv.includes("--apply");
  if (!file) throw new Error("Pass --file=PATH to a JSON array of certificate records.");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must point to the intended database.");
  const target = new URL(process.env.DATABASE_URL);
  console.log(`Database target: ${target.hostname}/${target.pathname.replace(/^\//, "")}`);
  console.log(apply ? "Mode: APPLY" : "Mode: DRY RUN (no writes)");

  const data: unknown = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  if (!Array.isArray(data) || data.length === 0 || data.length > 100) {
    throw new Error("The JSON file must contain an array of 1 to 100 certificates.");
  }

  const prisma = new PrismaClient();
  try {
    const service = new LegacyCertificatesService(prisma as unknown as PrismaService);
    const pending: unknown[] = [];
    let skipped = 0;
    for (const [index, raw] of data.entries()) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        pending.push(raw);
        continue;
      }
      const row = raw as Record<string, unknown>;
      const uniqueId = row.uniqueId;
      if (typeof uniqueId !== "string" || !uniqueId.trim()) {
        pending.push(raw);
        continue;
      }
      const existing = await prisma.legacyCertificate.findFirst({
        where: { uniqueId: { equals: uniqueId.trim(), mode: "insensitive" } },
      });
      if (!existing) {
        pending.push(raw);
      } else if (sameRecord(row, existing as unknown as Record<string, unknown>)) {
        skipped++;
      } else {
        throw new Error(`Record ${index + 1}: Unique ID already exists with different data. Review it before importing.`);
      }
    }
    if (pending.length) {
      const preview = await service.preview({ rows: pending });
      if (preview.errors.length) {
        for (const error of preview.errors) console.error(`Pending record ${error.row}: ${error.message}`);
        throw new Error("Import validation failed; no records were written.");
      }
    }
    console.log(`${data.length} supplied; ${skipped} already match; ${pending.length} ready to add.`);
    if (!apply) {
      console.log("Review the counts and rerun with --apply to write the new records.");
      return;
    }
    if (pending.length) await service.import({ rows: pending }, "script:legacy-certificates");
    console.log(`Added ${pending.length} records. ${skipped} matching records were left unchanged.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
