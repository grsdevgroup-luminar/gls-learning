import Link from 'next/link';
import { cookies } from 'next/headers';
import type { Metadata } from 'next';
import type { CertificateVerificationDto } from '@grslearning/shared';
import { serverApiOptional } from '@/lib/api/server';
import { certificateVerificationUrl } from '@/lib/certificate-config';
import { Button } from '@/components/ui/button';
import { CertificateTemplate } from '@/components/shared/certificate-template';
import { CertificatePrintActions, CertificatePrintClient } from './print-client';

export const metadata: Metadata = {
  title: 'Certificate PDF · GRS Learning',
};

export default async function CertificatePrintPage({
  params,
}: {
  params: Promise<{ serial: string }>;
}) {
  const { serial } = await params;
  const cert = await serverApiOptional<CertificateVerificationDto>(
    `/certificates/${encodeURIComponent(serial)}`,
  );

  if (!cert || cert.legacy) {
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="text-xl font-bold">Printable certificate unavailable</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {cert?.legacy ? "This certificate can be verified online, but its original PDF is not stored here." : "No certificate matches this serial."}
        </p>
        <Button className="mt-6" variant="outline" render={<Link href="/verify" />}>
          Verify a certificate
        </Button>
      </main>
    );
  }

  // People without an account open this from their email or the verify page.
  const backHref = (await cookies()).has('refresh_token')
    ? '/dashboard/certificates'
    : `/verify/${encodeURIComponent(cert.serial)}`;

  return (
    <main className="min-h-screen bg-muted/40 text-foreground print:bg-white">
      <style>{`
        @page {
          size: A4 portrait;
          margin: 0;
        }

        @media print {
          html,
          body {
            width: 210mm;
            height: 297mm;
            margin: 0 !important;
            overflow: hidden !important;
            background: white !important;
          }

          body > div,
          main {
            width: 210mm !important;
            height: 297mm !important;
            min-height: 0 !important;
            overflow: hidden !important;
          }

          * {
            box-sizing: border-box;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
        }
      `}</style>
      <CertificatePrintClient backHref={backHref} />
      <CertificatePrintActions backHref={backHref} />
      <div className="flex min-h-screen items-center justify-center p-6 print:block print:h-[297mm] print:min-h-0 print:w-[210mm] print:overflow-hidden print:p-0">
        <CertificateTemplate
          variant="print"
          data={{
            studentName: cert.learnerName,
            courseName: cert.courseTitle,
            certificateNumber: cert.serial,
            uniqueId: cert.uniqueId,
            courseNumber: cert.courseNumber,
            courseStartDate: formatDate(cert.courseStartDate),
            courseEndDate: formatDate(cert.courseEndDate),
            issueDate: formatDate(cert.issuedAt),
            verificationUrl: certificateVerificationUrl(cert.serial),
            certifiedBy: cert.certifiedBy,
            certifiedFor: cert.certifiedFor,
            issuer: cert.issuer,
          }}
        />
      </div>
    </main>
  );
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString('en-US', {
    month: '2-digit', day: '2-digit', year: 'numeric', timeZone: 'UTC',
  });
}
