-- Organization-branded certificates for courses an organization owns.

ALTER TABLE "Organization" ADD COLUMN "customCertificatesEnabled" BOOLEAN NOT NULL DEFAULT false;

-- Versioned, append-only branding: each save is a new row.
CREATE TABLE "OrgCertificateBranding" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "issuerName" TEXT NOT NULL,
    "logo" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "signatoryName" TEXT NOT NULL,
    "signatoryTitle" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL,
    "website" TEXT NOT NULL DEFAULT '',
    -- Style presets. Defaults give the standard organization certificate.
    "fontPreset" TEXT NOT NULL DEFAULT 'classic',
    "alignment" TEXT NOT NULL DEFAULT 'left',
    "accentColor" TEXT NOT NULL DEFAULT '#303030',
    "paperColor" TEXT NOT NULL DEFAULT '#e9e9e9',
    "border" TEXT NOT NULL DEFAULT 'double',
    "watermark" TEXT NOT NULL DEFAULT 'grs',
    "watermarkImage" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrgCertificateBranding_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OrgCertificateBranding_orgId_createdAt_idx" ON "OrgCertificateBranding"("orgId", "createdAt");

ALTER TABLE "OrgCertificateBranding" ADD CONSTRAINT "OrgCertificateBranding_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Which branding version a certificate was issued with (null = GRS template).
ALTER TABLE "Certificate" ADD COLUMN "brandingId" TEXT;

CREATE INDEX "Certificate_brandingId_idx" ON "Certificate"("brandingId");

ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_brandingId_fkey"
    FOREIGN KEY ("brandingId") REFERENCES "OrgCertificateBranding"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
