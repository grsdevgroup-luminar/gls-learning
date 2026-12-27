"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Briefcase, MapPin, Plus } from "lucide-react";
import { Stagger, StaggerItem } from "@/components/shared/motion";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { OpenRole } from "./open-roles-data";

const applyHref = (title: string) => `/contact?topic=careers&role=${encodeURIComponent(title)}`;

/** Job openings as expandable rows. /careers#role-id opens that job. */
export function OpenRoles({ roles }: { roles: OpenRole[] }) {
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const openFromHash = () => {
      const id = window.location.hash.slice(1);
      if (roles.some((r) => r.id === id)) setOpen(id);
    };
    const frame = requestAnimationFrame(openFromHash);
    window.addEventListener("hashchange", openFromHash);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", openFromHash);
    };
  }, [roles]);

  function toggle(id: string) {
    const next = open === id ? null : id;
    setOpen(next);
    window.history.replaceState(null, "", next ? `#${next}` : window.location.pathname);
  }

  return (
    <Stagger className="mt-8 border-t border-border" amount={0.05}>
      {roles.map((role) => {
        const isOpen = open === role.id;
        return (
          <StaggerItem key={role.id} id={role.id} y={14} className="relative scroll-mt-24 border-b border-border">
            <span
              aria-hidden
              className={cn(
                "absolute inset-y-0 left-0 w-0.5 origin-top bg-linear-to-b from-[var(--aurora-1)] via-[var(--aurora-2)] to-[var(--aurora-3)] transition-transform duration-500 ease-out motion-reduce:transition-none",
                isOpen ? "scale-y-100" : "scale-y-0",
              )}
            />
            <h3 className="font-sans text-base tracking-normal">
              <button
                type="button"
                id={`${role.id}-title`}
                aria-expanded={isOpen}
                aria-controls={`${role.id}-details`}
                onClick={() => toggle(role.id)}
                className="group flex w-full cursor-pointer items-center gap-4 px-4 py-5 text-left transition-colors duration-300 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="flex-1">
                  <span className={cn("block text-lg font-semibold transition-colors group-hover:text-primary", isOpen && "text-primary")}>{role.title}</span>
                  <span className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm font-normal text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5"><MapPin aria-hidden className="size-4" />{role.location}</span>
                    <span className="inline-flex items-center gap-1.5"><Briefcase aria-hidden className="size-4" />{role.type}</span>
                  </span>
                </span>
                <Plus aria-hidden className={cn("size-5 shrink-0 transition-[rotate] duration-300 motion-reduce:transition-none", isOpen && "rotate-45 text-primary")} />
              </button>
            </h3>
            <div
              id={`${role.id}-details`}
              role="region"
              aria-labelledby={`${role.id}-title`}
              inert={!isOpen}
              className={cn(
                "grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none",
                isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
              )}
            >
              <div className="overflow-hidden">
                <div className="px-4 pb-6 leading-relaxed text-muted-foreground">
                  <p className="max-w-3xl">{role.summary}</p>
                  <div className="mt-5 grid gap-6 md:grid-cols-2">
                    <RoleList title="What you'll do" items={role.duties} />
                    <RoleList title="What you'll need" items={role.needs} />
                  </div>
                  <Button render={<Link href={applyHref(role.title)} />} className="mt-6">
                    Apply for this role <ArrowRight />
                  </Button>
                </div>
              </div>
            </div>
          </StaggerItem>
        );
      })}
    </Stagger>
  );
}

function RoleList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="text-sm font-semibold text-foreground">{title}</h4>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 marker:text-primary">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </div>
  );
}
