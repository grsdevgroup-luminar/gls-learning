CREATE TABLE "LegacyCertificate" (
    "id" TEXT NOT NULL,
    "serial" TEXT NOT NULL,
    "uniqueId" TEXT NOT NULL,
    "learnerName" TEXT NOT NULL,
    "standard" TEXT NOT NULL,
    "courseNumber" TEXT NOT NULL,
    "courseStartDate" DATE NOT NULL,
    "courseEndDate" DATE NOT NULL,
    "issuedAt" DATE NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'previous_site',
    "importedById" TEXT NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LegacyCertificate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LegacyCertificate_serial_key" ON "LegacyCertificate"("serial");
CREATE UNIQUE INDEX "LegacyCertificate_uniqueId_key" ON "LegacyCertificate"("uniqueId");
