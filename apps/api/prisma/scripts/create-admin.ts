/**
 * Creates the platform admin from env, without booting the API. The API also
 * does this on every boot, so this is only needed for one-offs. The admin then
 * signs in with a one-time code emailed to ADMIN_EMAIL.
 *
 *   ADMIN_EMAIL=you@grslearning.dev pnpm --filter @grslearning/api admin:create
 */
import { PrismaClient } from "@prisma/client";
import { envAdminFrom, syncEnvAdmin } from "../../src/modules/auth/env-admin";

const prisma = new PrismaClient();

async function main() {
  const admin = envAdminFrom(process.env);
  if (!admin) throw new Error("ADMIN_EMAIL is required");
  console.log(await syncEnvAdmin(prisma, admin));
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
