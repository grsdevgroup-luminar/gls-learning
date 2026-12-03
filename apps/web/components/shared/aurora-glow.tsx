import { cn } from "@/lib/utils";

/**
 * The site's signature hero background: a soft, blurred glow in the three
 * aurora brand colours (cyan, indigo, magenta) over the normal page
 * background. Same for every page so headers read as one theme. Place inside
 * a `relative overflow-hidden` section; `className` moves the glow.
 */
export function AuroraGlow({ className }: { className?: string }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
      <div
        className={cn(
          "absolute left-1/2 top-[-12rem] h-[34rem] w-[52rem] -translate-x-1/2 rounded-full bg-[conic-gradient(from_180deg_at_50%_50%,color-mix(in_oklch,var(--aurora-1)_30%,transparent),color-mix(in_oklch,var(--aurora-2)_30%,transparent),color-mix(in_oklch,var(--aurora-3)_30%,transparent),color-mix(in_oklch,var(--aurora-1)_30%,transparent))] opacity-[0.16] blur-[100px] dark:opacity-30",
          className,
        )}
      />
    </div>
  );
}
