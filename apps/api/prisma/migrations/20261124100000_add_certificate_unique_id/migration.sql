ALTER TABLE "Certificate" ADD COLUMN "uniqueId" TEXT;

UPDATE "Certificate"
SET "uniqueId" = 'UID-' || upper(replace(gen_random_uuid()::text, '-', ''));

ALTER TABLE "Certificate" ALTER COLUMN "uniqueId" SET NOT NULL;
CREATE UNIQUE INDEX "Certificate_uniqueId_key" ON "Certificate"("uniqueId");
