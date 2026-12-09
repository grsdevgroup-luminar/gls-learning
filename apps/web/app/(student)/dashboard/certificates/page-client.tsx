'use client';

import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CertificateIssuerDto } from '@grslearning/shared';
import { toast } from 'sonner';
import { apiFetch, downloadFile } from '@/lib/api/client';
import { getApiErrorMessage } from '@/lib/api/errors';
import { certificateVerificationUrl } from '@/lib/certificate-config';
import { CertificateTemplate } from '@/components/shared/certificate-template';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AtSign,
  Award,
  Briefcase,
  Download,
  GraduationCap,
  Link2,
  Mail,
  MessageCircle,
  Share2,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';

interface CertificateDto {
  serial: string;
  uniqueId: string;
  learnerName: string;
  courseNumber: string;
  isoStandard: string;
  certifiedBy?: string;
  certifiedFor?: string;
  issuer?: CertificateIssuerDto | null;
  pdfUrl: string | null;
  issuedAt: string;
  courseId: string;
  courseTitle: string;
  courseSlug: string;
  courseStartDate: string;
  courseEndDate: string;
}

export default function CertificatesPage() {
  const [active, setActive] = useState<CertificateDto | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  const { data: certs, isLoading, isError } = useQuery({
    queryKey: ['me', 'certificates'],
    queryFn: () => apiFetch<CertificateDto[]>('/me/certificates'),
  });

  if (isLoading) {
    return (
      <div className="min-w-0 space-y-8 p-6 md:p-8">
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-4 w-56" />
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <Skeleton key={n} className="h-52 rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="min-w-0 space-y-8 p-6 md:p-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Certificates</h1>
        </div>
        <Card>
          <CardContent className="py-16 text-center text-muted-foreground">
            Could not load certificates. Please try again later.
          </CardContent>
        </Card>
      </div>
    );
  }

  const earned = certs ?? [];

  const verificationUrl = (cert: CertificateDto) =>
    certificateVerificationUrl(cert.serial);

  const copyVerificationLink = async (cert: CertificateDto) => {
    const url = verificationUrl(cert);
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(url);
        toast.success('Verification link copied', {
          description: 'Send this link to an employer or anyone who needs to verify your certificate.',
        });
        return;
      } catch {
        toast.error('Could not copy verification link');
        return;
      }
    }
    toast.error('Copying is not available in this browser');
  };


  const downloadCertificate = async (cert: CertificateDto) => {
    setDownloading(cert.serial);
    try {
      await downloadFile(
        `/certificates/me/${encodeURIComponent(cert.serial)}/pdf`,
        `grslearning-certificate-${cert.serial}.pdf`,
      );

    } catch (error) {
      console.error('Certificate download failed', error);
      toast.error('Could not download certificate PDF', {
        description: getApiErrorMessage(error),
      });
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="min-w-0 space-y-8 p-6 md:p-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Certificates</h1>
        <p className="text-muted-foreground">
          You&apos;ve earned {earned.length} certificate{earned.length !== 1 && 's'}.
          Finish a course to unlock more.
        </p>
      </div>

      {earned.length > 0 && (
        <div className="min-w-0 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {earned.map((cert) => (
            <Card
              key={cert.serial}
              className="min-w-0 overflow-hidden p-0 transition-all hover:-translate-y-1 hover:shadow-lg"
            >
              <CardContent className="min-w-0 p-0">
                <button
                  type="button"
                  onClick={() => setActive(cert)}
                  className="block w-full cursor-pointer text-left"
                  aria-label={`View certificate for ${cert.courseTitle}`}
                >
                  <CertificateCardPreview cert={cert} />
                </button>
                <div className="flex min-w-0 items-center justify-between gap-2 p-3">
                  <span className="min-w-0 truncate text-sm font-medium">{cert.courseTitle}</span>
                  <Badge variant="secondary" className="shrink-0 text-success">
                    <Award className="mr-1 h-3 w-3" />
                  </Badge>
                </div>
                <div className="flex min-w-0 flex-wrap gap-2 border-t border-border px-3 py-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    onClick={() => copyVerificationLink(cert)}
                    aria-label="Copy verification link"
                    title="Copy the public link used to verify this certificate"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span className="sr-only sm:not-sr-only sm:ml-1">Copy link</span>
                  </Button>
                  <Button
                    size="sm"
                    className="min-w-0 flex-1 overflow-hidden whitespace-nowrap"
                    onClick={() => downloadCertificate(cert)}
                    disabled={downloading === cert.serial}
                  >
                    <Download className="mr-1 h-3.5 w-3.5" />
                    <span className="truncate">{downloading === cert.serial ? 'Downloading...' : 'Download PDF'}</span>
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {earned.length === 0 && (
        <Card>
          <CardContent className="py-16 text-center text-muted-foreground">
            <GraduationCap className="mx-auto mb-3 h-10 w-10 opacity-40" />
            <p className="font-medium">No certificates yet</p>
            <p className="mt-1 text-sm">Complete a course to earn your first certificate.</p>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!active} onOpenChange={(open) => !open && setActive(null)}>
        <DialogContent className="w-[calc(100vw-1rem)] max-h-[calc(100vh-2rem)] max-w-[calc(100vw-1rem)] overflow-hidden sm:w-fit sm:max-w-[calc(100vw-2rem)]">
          <DialogTitle className="sr-only">
            {active ? `Certificate — ${active.courseTitle}` : 'Certificate'}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Certificate of completion, shareable and downloadable.
          </DialogDescription>
          {active && (
            <div className="certificate-dialog-scroll w-full">
              <div className="certificate-dialog-preview w-full sm:w-[210mm]">
                <CertificateDialogPreview cert={active} />
                <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
                  <p className="font-semibold">Share this certificate for verification</p>
                  <p className="mt-1 text-muted-foreground">
                    Anyone with this link can verify that this certificate was issued by GRS Learning.
                  </p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <a
                      href={verificationUrl(active)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 flex-1 break-all rounded-md border border-border bg-background px-3 py-2 font-mono text-xs text-primary underline-offset-2 hover:underline"
                    >
                      {verificationUrl(active)}
                    </a>
                    <Button variant="outline" onClick={() => copyVerificationLink(active)}>
                      Copy verification link
                    </Button>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Send this link to an employer, client, or anyone who needs to verify your certificate.
                  </p>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    variant="outline"
                    render={<a href={`/verify/${active.serial}`} />}
                  >
                    <ShieldCheck className="mr-1.5 h-4 w-4" /> Verify
                  </Button>
                  <CertificateShareMenu
                    cert={active}
                    url={verificationUrl(active)}
                    onCopy={() => copyVerificationLink(active)}
                  />
                  <Button
                    onClick={() => downloadCertificate(active)}
                    disabled={downloading === active.serial}
                  >
                    <Download className="mr-1.5 h-4 w-4" />
                    {downloading === active.serial ? 'Downloading...' : 'Download PDF'}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Share the public verification page. Desktop browsers' native share (the
 * Windows share panel in Chrome/Edge, nothing at all in Firefox) is unreliable,
 * so this is a menu of direct share links. The device's own share sheet is
 * offered only on touch devices, where it works well.
 */
function CertificateShareMenu({
  cert,
  url,
  onCopy,
}: {
  cert: CertificateDto;
  url: string;
  onCopy: () => void;
}) {
  const text = `I completed "${cert.courseTitle}" with GRS Learning. Verify my certificate:`;
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(text);
  const targets = [
    { label: 'LinkedIn', icon: Briefcase, href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
    { label: 'Facebook', icon: Users, href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
    { label: 'X (Twitter)', icon: AtSign, href: `https://twitter.com/intent/tweet?text=${t}&url=${u}` },
    { label: 'WhatsApp', icon: MessageCircle, href: `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}` },
    {
      label: 'Email',
      icon: Mail,
      href: `mailto:?subject=${encodeURIComponent(`My certificate: ${cert.courseTitle}`)}&body=${encodeURIComponent(`${text}\n${url}`)}`,
    },
  ];
  // Rendered only inside the opened dialog (never on the server), so reading
  // the browser here can't cause a hydration mismatch.
  const nativeShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  const shareNative = async () => {
    try {
      await navigator.share({ title: `${cert.courseTitle} — Certificate`, text, url });
    } catch (error) {
      // Closing the share sheet is not an error.
      if ((error as DOMException)?.name !== 'AbortError') onCopy();
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" />}>
        <Share2 className="mr-1.5 h-4 w-4" /> Share
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {nativeShare && (
          <>
            <DropdownMenuItem onClick={shareNative}>
              <Smartphone /> Share via…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {targets.map(({ label, icon: Icon, href }) => (
          <DropdownMenuItem
            key={label}
            render={<a href={href} target="_blank" rel="noopener noreferrer" />}
          >
            <Icon /> {label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onCopy}>
          <Link2 /> Copy link
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CertificateCardPreview({ cert }: { cert: CertificateDto }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    const resize = () => {
      setScale(frame.clientWidth / 793.7);
    };

    resize();

    const observer = new ResizeObserver(resize);
    observer.observe(frame);

    return () => observer.disconnect();
  }, []);

  const style = {
    '--certificate-card-scale': scale,
    height: `${1122.5 * scale}px`,
  } as CSSProperties;

  return (
    <div ref={frameRef} className="certificate-card-preview" style={style}>
      <CertificateTemplate variant="small" data={templateData(cert)} />
    </div>
  );
}

function CertificateDialogPreview({ cert }: { cert: CertificateDto }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    const resize = () => {
      setScale(Math.min(1, frame.clientWidth / 793.7));
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(frame);

    return () => observer.disconnect();
  }, []);

  const style = {
    '--certificate-card-scale': scale,
    height: `${1122.5 * scale}px`,
  } as CSSProperties;

  return (
    <div ref={frameRef} className="certificate-dialog-frame" style={style}>
      <CertificateTemplate variant="small" data={templateData(cert)} />
    </div>
  );
}

function templateData(cert: CertificateDto) {
  return {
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
    issuer: cert.issuer ?? null,
  };
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString('en-US', {
    month: '2-digit', day: '2-digit', year: 'numeric', timeZone: 'UTC',
  });
}


