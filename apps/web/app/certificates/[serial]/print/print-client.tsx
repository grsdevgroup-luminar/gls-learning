'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

export function CertificatePrintClient({ backHref }: { backHref: string }) {
  useEffect(() => {
    // Keep browser Back anchored to the student's Certificates section (or the
    // verify page when signed out), wherever this print view was reached from.
    const printUrl = window.location.href;
    window.history.replaceState(window.history.state, '', backHref);
    window.history.pushState(window.history.state, '', printUrl);

    let cancelled = false;
    const printWhenReady = async () => {
      await document.fonts.ready.catch(() => undefined);
      if (!cancelled) window.print();
    };
    const id = window.setTimeout(() => void printWhenReady(), 250);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [backHref]);

  return null;
}

export function CertificatePrintActions({ backHref }: { backHref: string }) {
  const router = useRouter();

  return (
    <div className="fixed right-4 top-4 z-10 flex items-center gap-2 print:hidden">
      <Button type="button" onClick={() => window.print()}>
        Print / Save PDF
      </Button>
      <Button variant="outline" onClick={() => router.push(backHref)}>
        Back
      </Button>
    </div>
  );
}
