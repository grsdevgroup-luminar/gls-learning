"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * Compact course cell for orders that can hold several courses: the first
 * title (truncated) plus a "+N more" button that lists every course.
 * Keeps table columns narrow however many courses an order has.
 */
export function CourseTitleList({
  titles,
  className,
}: {
  titles: string[];
  className?: string;
}) {
  if (titles.length === 0) return <span className="text-muted-foreground">—</span>;
  const [first, ...rest] = titles;
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <span className="min-w-0 truncate" title={first}>{first}</span>
      {rest.length > 0 && (
        <Popover>
          <PopoverTrigger
            className="shrink-0 rounded-full border border-border bg-muted px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            aria-label={`Show all ${titles.length} courses`}
          >
            +{rest.length} more
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 gap-1.5">
            <div className="text-xs font-medium text-muted-foreground">
              {titles.length} courses in this order
            </div>
            <ol className="max-h-60 list-decimal space-y-1 overflow-y-auto pl-5 text-sm">
              {titles.map((t, i) => (
                <li key={`${t}-${i}`} className="break-words">{t}</li>
              ))}
            </ol>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
