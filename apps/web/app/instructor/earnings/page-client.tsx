"use client";

import { useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { instructorApi, type InstructorSaleDto } from "@/lib/api/endpoints";
import { ApprovalGate } from "../_components/approval-gate";
import { ALL_MONTHS as ALL, MonthlyEarnings, monthLabel } from "@/components/shared/monthly-earnings";
import { StripePayoutPanel } from "@/components/shared/stripe-payout-panel";
import { StatStrip, Stat } from "@/components/shared/stat-strip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Meter } from "@/components/shared/meter";
import { formatAud, compactNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DollarSign, BookOpen, Users, Star, X } from "lucide-react";
import {
  AdminPagination,
  AdminRowsPerPage,
  ADMIN_PAGE_SIZE_OPTIONS,
} from "@/app/admin/_components/admin-pagination";
import {
  stickyHeaderCellClass,
  stickyHeaderRowClass,
} from "@/app/admin/_components/admin-table";

/** Cents → "A$12.50" (drops ".00"). */
const aud = (cents: number) => formatAud(cents / 100).replace(".00", "");

const saleDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

const CHANNEL_LABEL: Record<InstructorSaleDto["channel"], string> = {
  DIRECT: "Direct",
  COUPON: "Coupon",
  PARTNER: "Partner",
};

function StatusBadge({ status }: { status: InstructorSaleDto["status"] }) {
  if (status === "PAID") return null;
  return (
    <Badge
      variant="outline"
      className={status === "REFUNDED"
        ? "border-destructive/30 bg-destructive/10 text-destructive"
        : "border-warning/30 bg-warning/10 text-warning"}
    >
      {status === "REFUNDED" ? "Refunded" : "Partly refunded"}
    </Badge>
  );
}

function Channel({ sale }: { sale: InstructorSaleDto }) {
  return (
    <span className="text-muted-foreground">
      {CHANNEL_LABEL[sale.channel]}
      {sale.code && <span className="ml-1 font-mono text-xs">{sale.code}</span>}
    </span>
  );
}

export default function InstructorEarnings({ initialCourseId }: { initialCourseId?: string }) {
  const [courseId, setCourseId] = useState<string>(initialCourseId ?? ALL);
  // Arriving from a notification: bring the filtered sales history into view
  // once it renders (the approval gate can delay it past first paint).
  const scrolledToSales = useRef(false);
  const salesRef = (el: HTMLDivElement | null) => {
    if (!el || !initialCourseId || scrolledToSales.current) return;
    scrolledToSales.current = true;
    el.scrollIntoView({ block: "start" });
  };
  const [month, setMonth] = useState<string>(ALL);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(ADMIN_PAGE_SIZE_OPTIONS[0]);

  const { data: profile } = useQuery({
    queryKey: ["instructor", "profile"],
    queryFn: instructorApi.profile,
  });
  const { data: courses } = useQuery({
    queryKey: ["instructor", "courses"],
    queryFn: instructorApi.courses,
  });
  const { data: monthly } = useQuery({
    queryKey: ["instructor", "sales", "monthly"],
    queryFn: instructorApi.monthlyEarnings,
  });
  const salesParams = {
    page,
    pageSize,
    courseId: courseId === ALL ? undefined : courseId,
    month: month === ALL ? undefined : month,
  };
  const { data: sales, isLoading: salesLoading, isFetching: salesFetching } = useQuery({
    queryKey: ["instructor", "sales", salesParams],
    queryFn: () => instructorApi.sales(salesParams),
    placeholderData: keepPreviousData,
  });

  const published = (courses ?? []).filter((c) => c.status === "PUBLISHED");
  const totalAud = (profile?.earningsCents ?? 0) / 100;
  const filtered = courseId !== ALL || month !== ALL;
  const rows = sales?.items ?? [];

  const selectMonth = (m: string) => {
    setMonth(m);
    setPage(1);
  };
  const clearFilters = () => {
    setCourseId(ALL);
    setMonth(ALL);
    setPage(1);
  };

  return (
    <ApprovalGate>
      <div className="space-y-6 p-6 md:p-8">
        <header>
          <h1 className="font-heading text-2xl font-bold tracking-tight">Earnings</h1>
          <p className="text-sm text-muted-foreground">Request a payout of your available balance any time.</p>
        </header>

        <StatStrip className="grid-cols-2 lg:grid-cols-4">
          <Stat icon={DollarSign} label="Lifetime earnings" value={formatAud(totalAud).replace(".00", "")} tint="var(--tint-emerald)" />
          <Stat icon={BookOpen} label="Published courses" value={published.length} tint="var(--tint-indigo)" />
          <Stat icon={Users} label="Total students" value={compactNumber(profile?.studentCount ?? 0)} tint="var(--tint-sky)" />
          <Stat icon={Star} label="Avg. rating" value={profile?.ratingAvg ? profile.ratingAvg.toFixed(2) : "—"} tint="var(--tint-amber)" />
        </StatStrip>

        <StripePayoutPanel />

        <MonthlyEarnings monthly={monthly} selected={month} onSelect={selectMonth} />

        <CourseEarnings
          month={month}
          selected={courseId}
          onSelect={(id) => {
            setCourseId(courseId === id ? ALL : id);
            setPage(1);
          }}
        />

        <Card id="sales-history" ref={salesRef} className="scroll-mt-20">
          <CardHeader className="gap-1">
            <CardTitle className="text-base">Sales history</CardTitle>
            <p className="text-sm text-muted-foreground">
              Every course purchase and what it earned you, newest first. Refunds reduce the sale they belong to.
            </p>
          </CardHeader>
          <CardContent className="space-y-4 p-0">
            <div className="flex flex-wrap items-center gap-3 px-6">
              <Select
                value={courseId}
                onValueChange={(v) => {
                  if (!v) return;
                  setCourseId(v);
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-60">
                  <SelectValue>
                    {courseId === ALL ? "All courses" : courses?.find((c) => c.id === courseId)?.title ?? "Course"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All courses</SelectItem>
                  {(courses ?? []).map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={month} onValueChange={(v) => v && selectMonth(v)}>
                <SelectTrigger className="w-48">
                  <SelectValue>{month === ALL ? "All time" : monthLabel(month)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All time</SelectItem>
                  {(monthly ?? []).map((m) => (
                    <SelectItem key={m.month} value={m.month}>{monthLabel(m.month)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {filtered && (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  <X className="size-4" /> Clear
                </Button>
              )}
              <div className="ml-auto">
                <AdminRowsPerPage
                  value={pageSize}
                  onChange={(v) => {
                    setPageSize(v);
                    setPage(1);
                  }}
                />
              </div>
            </div>

            {sales && (
              <div className="flex flex-wrap gap-x-6 gap-y-1 px-6 text-sm">
                <span><span className="text-muted-foreground">Sales:</span> <span className="font-medium tabular-nums">{sales.totals.salesCount}</span></span>
                <span><span className="text-muted-foreground">Earned:</span> <span className="font-medium tabular-nums">{aud(sales.totals.earnedCents)}</span></span>
                <span><span className="text-muted-foreground">Refunded:</span> <span className="font-medium tabular-nums text-destructive">{sales.totals.refundedCents ? `−${aud(sales.totals.refundedCents)}` : aud(0)}</span></span>
                <span><span className="text-muted-foreground">Net:</span> <span className="font-semibold tabular-nums text-success">{aud(sales.totals.netCents)}</span></span>
              </div>
            )}

            {salesLoading ? (
              <p className="px-6 py-10 text-center text-sm text-muted-foreground">Loading sales…</p>
            ) : rows.length === 0 ? (
              <p className="px-6 py-10 text-center text-sm text-muted-foreground">
                {filtered ? "No sales match these filters." : "No sales yet. Purchases of your courses will appear here."}
              </p>
            ) : (
              <div className={cn("transition-opacity", salesFetching && "opacity-60")}>
                {/* Mobile card list */}
                <div className="space-y-3 px-4 sm:hidden">
                  {rows.map((s) => (
                    <div key={s.id} className="rounded-lg border border-border p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">{s.courseTitle}</div>
                          <div className="truncate text-xs text-muted-foreground">{s.studentName}</div>
                        </div>
                        <span className={cn("shrink-0 font-mono font-medium", s.netCents > 0 ? "text-success" : "text-muted-foreground")}>
                          {aud(s.netCents)}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <Channel sale={s} />
                        <span className="text-muted-foreground">{saleDate(s.date)}</span>
                      </div>
                      {s.refundedCents > 0 && (
                        <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                          <StatusBadge status={s.status} />
                          <span className="font-mono text-destructive">−{aud(s.refundedCents)} of {aud(s.earnedCents)}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop table */}
                <div className="hidden max-h-[600px] overflow-auto sm:block">
                  <Table>
                    <TableHeader>
                      <TableRow className={stickyHeaderRowClass}>
                        <TableHead className={stickyHeaderCellClass}>Date</TableHead>
                        <TableHead className={stickyHeaderCellClass}>Student</TableHead>
                        <TableHead className={stickyHeaderCellClass}>Course</TableHead>
                        <TableHead className={stickyHeaderCellClass}>Channel</TableHead>
                        <TableHead className={cn(stickyHeaderCellClass, "text-right")}>List price</TableHead>
                        <TableHead className={cn(stickyHeaderCellClass, "text-right")}>Your earnings</TableHead>
                        <TableHead className={cn(stickyHeaderCellClass, "text-right")}>Refunded</TableHead>
                        <TableHead className={cn(stickyHeaderCellClass, "text-right")}>Net</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell className="whitespace-nowrap text-muted-foreground">{saleDate(s.date)}</TableCell>
                          <TableCell className="font-medium">{s.studentName}</TableCell>
                          <TableCell className="max-w-64">
                            <div className="truncate">{s.courseTitle}</div>
                            <StatusBadge status={s.status} />
                          </TableCell>
                          <TableCell className="whitespace-nowrap"><Channel sale={s} /></TableCell>
                          <TableCell className="text-right font-mono text-muted-foreground">{aud(s.listPriceCents)}</TableCell>
                          <TableCell className="text-right font-mono">{aud(s.earnedCents)}</TableCell>
                          <TableCell className="text-right font-mono text-destructive">
                            {s.refundedCents > 0 ? `−${aud(s.refundedCents)}` : <span className="text-muted-foreground">—</span>}
                          </TableCell>
                          <TableCell className={cn("text-right font-mono font-medium", s.netCents > 0 ? "text-success" : "text-muted-foreground")}>
                            {aud(s.netCents)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}

            <div className="px-6 pb-4">
              <AdminPagination
                page={page}
                totalPages={sales?.totalPages ?? 1}
                onPageChange={setPage}
                total={sales?.total}
                itemLabel="sales"
              />
            </div>
          </CardContent>
        </Card>
      </div>
    </ApprovalGate>
  );
}

/** Earnings per course for the selected month (or all time), built from the
 *  same sales as the history below, so it moves with every sale and refund.
 *  Clicking a course filters the sales history. */
function CourseEarnings({
  month,
  selected,
  onSelect,
}: {
  month: string;
  selected: string;
  onSelect: (courseId: string) => void;
}) {
  const params = month === ALL ? {} : { month };
  const { data, isLoading } = useQuery({
    queryKey: ["instructor", "sales", "by-course", params],
    queryFn: () => instructorApi.courseEarnings(params),
    placeholderData: keepPreviousData,
  });
  const rows = data ?? [];
  const top = Math.max(1, ...rows.map((c) => c.netCents));
  const sold = rows.some((c) => c.salesCount > 0);

  return (
    <Card>
      <CardHeader className="gap-1">
        <CardTitle className="text-base">Earnings by course</CardTitle>
        <p className="text-sm text-muted-foreground">
          {month === ALL ? "All time" : monthLabel(month)}, after refunds. Click a course to see its sales.
        </p>
      </CardHeader>
      <CardContent className="space-y-1 px-3">
        {isLoading ? (
          <p className="px-3 py-4 text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="px-3 py-4 text-sm text-muted-foreground">No published courses yet.</p>
        ) : (
          <>
            {!sold && (
              <p className="px-3 pb-2 text-sm text-muted-foreground">
                No sales {month === ALL ? "yet" : "in this month"}.
              </p>
            )}
            {rows.map((c) => {
              const active = selected === c.courseId;
              const tag = c.archived ? "Archived" : c.status !== "PUBLISHED" ? "Not published" : null;
              return (
                <button
                  key={c.courseId}
                  type="button"
                  onClick={() => onSelect(c.courseId)}
                  aria-pressed={active}
                  className={cn(
                    "block w-full rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                    active && "bg-muted",
                  )}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm font-medium">{c.title}</span>
                      {tag && <Badge variant="outline" className="shrink-0 text-[10px] text-muted-foreground">{tag}</Badge>}
                    </span>
                    <span className={cn("shrink-0 text-sm font-semibold tabular-nums", c.netCents <= 0 && "text-muted-foreground")}>
                      {aud(c.netCents)}
                    </span>
                  </div>
                  <Meter value={Math.round((Math.max(0, c.netCents) / top) * 100)} className="mt-1.5" />
                  <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
                    <span>{c.salesCount} {c.salesCount === 1 ? "sale" : "sales"}</span>
                    {c.salesCount > 0 && <span>Earned {aud(c.earnedCents)}</span>}
                    {c.refundedCents > 0 && <span className="text-destructive">Refunded −{aud(c.refundedCents)}</span>}
                  </div>
                </button>
              );
            })}
          </>
        )}
      </CardContent>
    </Card>
  );
}
