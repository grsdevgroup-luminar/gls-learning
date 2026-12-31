import type { Metadata } from "next";
import Link from "next/link";
import { Building2, CheckCircle2, Clock, LinkIcon, XCircle } from "lucide-react";
import { COUNTRIES, businessNumberLabel, type OrganizationApplicationStatusDto } from "@grslearning/shared";
import { serverApiOptional } from "@/lib/api/server";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

// The URL carries the access key, so keep it out of search engines and out of
// the Referer header sent to any page linked from here.
export const metadata: Metadata = {
  title: "Organization application",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ key?: string | string[] }>;
};

const STATUS = {
  PENDING: {
    label: "Under review",
    icon: Clock,
    tone: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
    next: "Our team is reviewing your application. We'll email you as soon as a decision has been made, usually within 1–2 business days.",
  },
  APPROVED: {
    label: "Approved",
    icon: CheckCircle2,
    tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    next: "Your organization is ready. Sign in with this email; we'll send you a one-time code, no password needed.",
  },
  REJECTED: {
    label: "Not approved",
    icon: XCircle,
    tone: "bg-destructive/10 text-destructive",
    next: "You're welcome to apply again with updated details.",
  },
} as const;

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });

export default async function OrganizationApplicationPage({ params, searchParams }: Props) {
  const { id } = await params;
  const { key } = await searchParams;
  const keyValue = Array.isArray(key) ? key[0] : key;
  const app = keyValue
    ? await serverApiOptional<OrganizationApplicationStatusDto>(
        `/organization-applications/${encodeURIComponent(id)}/status?key=${encodeURIComponent(keyValue)}`,
      ).catch(() => null)
    : null;

  if (!app) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 md:py-24">
        <Card>
          <CardContent className="space-y-4 text-center">
            <span className="mx-auto grid size-12 place-items-center rounded-full bg-muted">
              <LinkIcon className="size-5 text-muted-foreground" />
            </span>
            <h1 className="text-xl font-semibold">We couldn&apos;t open this application</h1>
            <p className="text-sm text-muted-foreground">
              The link may be incomplete. Open the full link from your GRS Learning email, or contact support if the
              problem continues.
            </p>
            <Button variant="outline" render={<Link href="/" />}>Back to home</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const status = STATUS[app.status];
  const StatusIcon = status.icon;
  const country = COUNTRIES.find((c) => c.code === app.country)?.name ?? app.country;
  const details: [string, string][] = [
    ["Organization", app.orgName],
    ["Applicant", app.name],
    ["Email", app.email],
    ["Country", country],
    ...(app.businessNumber ? [[businessNumberLabel(app.country), app.businessNumber] as [string, string]] : []),
    ["Learners", app.seatCount.toLocaleString()],
    ...app.customFields.map((f): [string, string] => [f.label, f.value]),
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-12 md:py-16">
      <header className="flex items-start gap-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary/10">
          <Building2 className="size-6 text-primary" />
        </span>
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">Organization application</p>
          <h1 className="text-display break-words text-2xl md:text-3xl">{app.orgName}</h1>
        </div>
      </header>

      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ${status.tone}`}>
              <StatusIcon className="size-4" /> {status.label}
            </span>
            <span className="text-xs text-muted-foreground">
              Submitted {formatDate(app.appliedAt)}
              {app.reviewedAt && ` · Reviewed ${formatDate(app.reviewedAt)}`}
            </span>
          </div>
          {app.status === "REJECTED" && app.note && (
            <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm">
              <p className="font-medium">Reason</p>
              <p className="mt-1 whitespace-pre-line break-words text-muted-foreground">{app.note}</p>
            </div>
          )}
          <p className="text-sm text-muted-foreground">{status.next}</p>
          {app.status === "APPROVED" && <Button render={<Link href="/login" />}>Sign in</Button>}
          {app.status === "REJECTED" && <Button render={<Link href="/signup?type=organization" />}>Apply again</Button>}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3">
          <h2 className="font-semibold">Application details</h2>
          <dl className="divide-y text-sm">
            {details.map(([label, value], i) => (
              <div key={i} className="grid gap-1 py-2.5 sm:grid-cols-[12rem_1fr] sm:gap-4">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-words font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <p className="text-center text-xs text-muted-foreground">
        This page is private to the email address that applied. Don&apos;t share its link.
      </p>
    </div>
  );
}
