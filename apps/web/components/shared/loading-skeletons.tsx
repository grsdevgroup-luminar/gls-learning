import { Skeleton } from "@/components/ui/skeleton";

export function PageHeaderSkeleton({ action = false }: { action?: boolean }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-2">
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      {action && <Skeleton className="h-9 w-28" />}
    </div>
  );
}

export function CourseGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="overflow-hidden rounded-xl border bg-card">
          <Skeleton className="aspect-[16/9] w-full rounded-none" />
          <div className="space-y-3 p-4">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-5 w-4/5" />
            <Skeleton className="h-4 w-full" />
            <div className="flex items-center justify-between pt-1">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-5 w-16" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ columns = 5, rows = 5 }: { columns?: number; rows?: number }) {
  return (
    <div className="overflow-hidden rounded-xl border">
      <div className="grid gap-4 border-b bg-muted/30 p-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {Array.from({ length: columns }).map((_, index) => <Skeleton key={index} className="h-3 w-3/4" />)}
      </div>
      {Array.from({ length: rows }).map((_, row) => (
        <div key={row} className="grid gap-4 border-b p-4 last:border-b-0" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {Array.from({ length: columns }).map((_, column) => <Skeleton key={column} className="h-5 w-full" />)}
        </div>
      ))}
    </div>
  );
}

export function FormSkeleton({ fields = 4 }: { fields?: number }) {
  return (
    <div className="space-y-5">
      {Array.from({ length: fields }).map((_, index) => (
        <div key={index} className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className={index === fields - 1 ? "h-24 w-full" : "h-10 w-full"} />
        </div>
      ))}
      <Skeleton className="h-10 w-32" />
    </div>
  );
}

export function AuthFormSkeleton() {
  return (
    <div className="mx-auto max-w-md space-y-6 px-4 py-16">
      <div className="space-y-2 text-center"><Skeleton className="mx-auto h-8 w-40" /><Skeleton className="mx-auto h-4 w-64" /></div>
      <div className="rounded-xl border p-6"><FormSkeleton fields={3} /></div>
    </div>
  );
}

export function CheckoutSkeleton() {
  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl px-3 py-8 sm:px-4 sm:py-10">
      <PageHeaderSkeleton />
      <div className="mt-8 grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-8">
        <div className="min-w-0 space-y-6"><Skeleton className="h-40 w-full rounded-xl" /><Skeleton className="h-80 w-full rounded-xl" /><Skeleton className="h-16 w-full rounded-xl" /></div>
        <Skeleton className="h-[28rem] w-full min-w-0 rounded-xl" />
      </div>
    </div>
  );
}

/** Learning page while the course loads: same frame as the real page (top
 *  bar, player, lesson details, curriculum), so content fills in where it
 *  will appear. Used both for the route and for the client data fetch. */
export function LearningSkeleton() {
  return (
    <div className="flex min-h-screen flex-col bg-background lg:h-screen lg:overflow-hidden" role="status" aria-label="Loading course">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b px-3 sm:px-4">
        <Skeleton className="size-8 rounded-lg" />
        <div className="mx-1 hidden h-6 w-px bg-border sm:block" />
        <Skeleton className="h-4 w-48 max-w-[40vw]" />
        <div className="ml-auto flex items-center gap-2">
          <Skeleton className="hidden h-2 w-32 rounded-full md:block" />
          <Skeleton className="size-8 rounded-full" />
        </div>
      </div>
      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5 p-1 lg:p-3">
          <Skeleton className="aspect-video w-full rounded-xl" />
          <div className="space-y-3 px-3 md:px-3">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-7 w-3/5" />
            <div className="flex gap-2 pt-2">
              <Skeleton className="h-9 w-24" />
              <Skeleton className="h-9 w-24" />
            </div>
            <Skeleton className="mt-4 h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        </div>
        <div className="hidden space-y-4 border-l p-4 lg:block">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-2 w-full rounded-full" />
          {[4, 3].map((rows, section) => (
            <div key={section} className="space-y-2 pt-2">
              <Skeleton className="h-4 w-1/2" />
              {Array.from({ length: rows }).map((_, index) => (
                <div key={index} className="flex items-center gap-3 rounded-lg p-2">
                  <Skeleton className="size-5 shrink-0 rounded-full" />
                  <Skeleton className="h-4 flex-1" />
                  <Skeleton className="h-3 w-8" />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      {/* Centred on the screen, not in the video box: the lesson sidebar
          pushes that box left of centre on desktop. */}
      <div className="pointer-events-none fixed inset-0 z-10 grid place-items-center">
        <div className="w-64 rounded-2xl border bg-background/85 px-6 py-5 text-center shadow-sm backdrop-blur-sm">
          <p className="text-sm font-semibold text-foreground">Preparing your course</p>
          <div className="course-loader-bar mt-3.5" aria-hidden="true" />
          {/* Status lines take turns (CSS only, so it also runs in loading.tsx). */}
          <div className="course-loader-steps mt-2.5 text-xs text-muted-foreground" aria-hidden="true">
            <span>Loading lessons…</span>
            <span>Setting up the player…</span>
            <span>Restoring your progress…</span>
          </div>
        </div>
      </div>
      <span className="sr-only">Loading course…</span>
    </div>
  );
}

export function DiscussionSkeleton() {
  return (
    <div className="space-y-5">
      {Array.from({ length: 3 }).map((_, index) => (
        <div key={index} className="flex gap-3"><Skeleton className="size-9 shrink-0 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-32" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-4/5" /></div></div>
      ))}
    </div>
  );
}
