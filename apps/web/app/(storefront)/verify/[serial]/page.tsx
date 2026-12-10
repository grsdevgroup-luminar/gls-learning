import Link from "next/link";
import type { Metadata } from "next";
import type { CertificateVerificationDto } from "@grslearning/shared";
import { serverApiOptional } from "@/lib/api/server";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { BadgeCheck, CalendarX, Download, ShieldX } from "lucide-react";

export const metadata: Metadata = {
  title: "Verify a certificate · GRS Learning",
  description: "Check that a GRS Learning certificate of completion is genuine.",
};

/** Public — certificate numbers and previously issued Unique IDs can both be verified. */
export default async function VerifyCertificatePage({
  params,
}: {
  params: Promise<{ serial: string }>;
}) {
  const { serial: routeSerial } = await params;
  let serial = routeSerial;
  try {
    // Next may pass an encoded dynamic segment such as GTO%2FG63Y%2F09.
    serial = decodeURIComponent(routeSerial);
  } catch {
    // Leave malformed input untouched so the normal not-found state can render.
  }
  const cert = await serverApiOptional<CertificateVerificationDto>(
    `/certificates/verify?number=${encodeURIComponent(serial)}`,
  );

  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <Card variant="elevated">
        <CardContent className="space-y-5 py-8 text-center">
          {cert ? (
            <>
              {cert.expired ? (
                <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-warning/10 text-warning">
                  <CalendarX className="h-7 w-7" />
                </div>
              ) : (
                <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-success/10 text-success">
                  <BadgeCheck className="h-7 w-7" />
                </div>
              )}
              <div>
                <h1 className="text-xl font-bold tracking-tight">
                  {cert.expired ? "Certificate expired" : "Certificate verified"}
                </h1>
                {cert.expired && cert.expiresAt && (
                  <p className="mt-1 text-sm font-medium text-warning">
                    This certificate is genuine, but it was only valid until {formatDay(cert.expiresAt)}.
                  </p>
                )}
                <p className="mt-1 text-sm text-muted-foreground">
                  {cert.legacy
                    ? "This certificate was issued by the previous GRS site."
                    : cert.issuer
                      ? `This certificate was issued by ${cert.issuer.name} through GRS Learning.`
                      : "This certificate was issued by GRS Learning."}
                </p>
              </div>
              <dl className="grid gap-3 rounded-xl border border-border bg-muted/30 p-5 text-left text-sm">
                <Row label="Awarded to" value={cert.learnerName} />
                {cert.courseType && <Row label="Course type" value={cert.courseType} />}
                <Row label="Course" value={cert.courseTitle} />
                {cert.issuer && <Row label="Issued by" value={cert.issuer.name} />}
                {cert.legacy && (
                  <>
                    {cert.courseNumber && <Row label="Course number" value={cert.courseNumber} />}
                    <Row
                      label={cert.courseStartDate.slice(0, 10) === cert.courseEndDate.slice(0, 10) ? "Training date" : "Course dates"}
                      value={cert.courseStartDate.slice(0, 10) === cert.courseEndDate.slice(0, 10)
                        ? formatDay(cert.courseStartDate)
                        : `${formatDay(cert.courseStartDate)} to ${formatDay(cert.courseEndDate)}`}
                    />
                  </>
                )}
                <Row label="Issued" value={formatDay(cert.issuedAt)} />
                {cert.expiresAt && (
                  <Row label={cert.expired ? "Expired" : "Valid until"} value={formatDay(cert.expiresAt)} />
                )}
                <Row label="Certificate Number" value={cert.serial} mono />
                {!cert.legacy && cert.uniqueId && <Row label="Unique ID Number" value={cert.uniqueId} mono />}
              </dl>
              <div className="flex flex-wrap justify-center gap-2">
                {!cert.legacy && (
                  <>
                    <Button render={<Link href={`/certificates/${cert.serial}/print`} />}>
                      <Download className="mr-1.5 h-4 w-4" /> View PDF
                    </Button>
                    <Button variant="outline" render={<Link href={`/courses/${cert.courseSlug}`} />}>
                      View the course
                    </Button>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-destructive/10 text-destructive">
                <ShieldX className="h-7 w-7" />
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight">Certificate not found</h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  No certificate matches identifier{" "}
                  <span className="font-mono text-foreground">{serial}</span>. Check for
                  typos and try again.
                </p>
              </div>
              <Button variant="outline" render={<Link href="/verify" />}>
                Try another ID
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={mono ? "font-mono text-xs" : "font-medium"}>{value}</dd>
    </div>
  );
}

/** A stored UTC date as "December 2, 2026". */
function formatDay(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}
