'use client';

import Link from 'next/link';
import { Logo } from '@/components/shared/logo';
import { useSession } from '@/lib/api/session';

const cols = [
  {
    title: 'Platform',
    links: [
      ['Browse courses', '/courses'],
      ['Teach on GRS Learning', '/teach'],
      ['Become a delivery partner', '/partner'],
      ['Student dashboard', '/dashboard']
    ],
  },
  {
    title: 'Company',
    links: [
      ['About', '#'],
      ['Careers', '#'],
      ['Blog', '#'],
    ],
  },
  {
    title: 'Support',
    links: [
      ['Verify a certificate', '/verify'],
      ['Help center', '#'],
      ['Contact', '#'],
      ['Terms & privacy', '#'],
    ],
  },
];

export function SiteFooter() {
  const { user, role, isLoading } = useSession();
  const showTeachLink = !isLoading && (!user || role === 'INSTRUCTOR');

  return (
    <footer className="mt-auto border-t bg-muted/30">
      <div className="mx-auto grid max-w-7xl grid-cols-2 gap-8 px-4 py-12 md:grid-cols-5">
        <div className="col-span-2">
          <Logo />
          <p className="mt-3 max-w-xs text-sm text-muted-foreground">
            Learn in-demand skills from world-class instructors. Region-fair
            pricing, protected content, and progress that keeps you going.
          </p>
        </div>
        {cols.map((c) => (
          <div key={c.title}>
            <h4 className="mb-3 text-sm font-semibold">{c.title}</h4>
            <ul className="space-y-2 text-sm text-muted-foreground">
              {c.links
                .filter(([label]) => label !== 'Teach on GRS Learning' || showTeachLink)
                .map(([label, href]) => (
                <li key={label}>
                  <Link href={href} className="hover:text-foreground">
                    {label}
                  </Link>
                </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t py-4 text-center text-xs text-muted-foreground">
        © 2026 GRS Learning — prototype for client review. Not a live store.
      </div>
    </footer>
  );
}

