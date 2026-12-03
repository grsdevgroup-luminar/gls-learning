"use client";

import { useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import type { MonthlyEarningsDto } from "@grslearning/shared";
import { StatStrip, Stat } from "@/components/shared/stat-strip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { formatAud } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  BarChart3, CalendarDays, Minus, Sigma, Table2, TrendingDown, TrendingUp, Trophy, Wallet,
} from "lucide-react";

/** Sentinel for "no month filter" — shared with the sales history filter. */
export const ALL_MONTHS = "all";

const NET_COLOR = "var(--chart-1)";

/** Cents → "A$12.50" (drops ".00"). */
const aud = (cents: number) => formatAud(cents / 100).replace(".00", "");

/** "2026-11" → "November 2026". Months are UTC on the server. */
export const monthLabel = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, {
    month: "long", year: "numeric", timeZone: "UTC",
  });

/** "2026-11" → "Nov '26" for the axis. */
const shortMonth = (month: string) => {
  const d = new Date(`${month}-01T00:00:00Z`);
  return `${d.toLocaleDateString(undefined, { month: "short", timeZone: "UTC" })} '${month.slice(2, 4)}`;
};

/** Axis ticks: A$0, A$250, A$1.2k. */
const axisAud = (dollars: number) =>
  dollars >= 1000 ? `A$${+(dollars / 1000).toFixed(1)}k` : `A$${dollars}`;

/** Month-over-month change chip; icon + text so it never relies on colour alone. */
function Delta({ current, previous }: { current: number; previous: number }) {
  if (previous <= 0) return null;
  const pct = Math.round(((current - previous) / previous) * 100);
  const Icon = pct > 0 ? TrendingUp : pct < 0 ? TrendingDown : Minus;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums",
        pct > 0 && "bg-success/10 text-success",
        pct < 0 && "bg-destructive/10 text-destructive",
        pct === 0 && "bg-muted text-muted-foreground",
      )}
      title="Compared with the whole of last month"
    >
      <Icon className="size-3" />
      {pct > 0 ? "+" : ""}{pct}%
    </span>
  );
}

interface ChartRow extends MonthlyEarningsDto {
  label: string;
  /** Dollars, for the chart scale. */
  net: number;
  refunded: number;
}

function ChartTooltip({ active, payload, labels }: { active?: boolean; payload?: { payload: ChartRow }[]; labels: MonthlyEarningsLabels }) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="min-w-44 rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      <div className="mb-1.5 font-medium">{monthLabel(row.month)}</div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 tabular-nums">
        <dt className="text-muted-foreground">{labels.countTitle}</dt><dd className="text-right">{row.salesCount}</dd>
        <dt className="text-muted-foreground">Earned</dt><dd className="text-right">{aud(row.earnedCents)}</dd>
        <dt className="text-muted-foreground">Refunded</dt>
        <dd className="text-right">{row.refundedCents ? `−${aud(row.refundedCents)}` : "—"}</dd>
        <dt className="font-medium">Net</dt><dd className="text-right font-semibold">{aud(row.netCents)}</dd>
      </dl>
      {row.salesCount > 0 && <div className="mt-1.5 text-muted-foreground">Click to see the {labels.countPlural} below</div>}
    </div>
  );
}

function LegendSwatch({ faded, label }: { faded?: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="size-2.5 rounded-sm" style={{ background: NET_COLOR, opacity: faded ? 0.3 : 1 }} />
      {label}
    </span>
  );
}

/** Wording that differs between instructor sales and partner commissions. */
export interface MonthlyEarningsLabels {
  /** Column/tooltip title for the count, e.g. "Sales". */
  countTitle: string;
  /** e.g. "sale" / "sales". */
  countSingular: string;
  countPlural: string;
  /** Legend for the solid bar, e.g. "Net earnings". */
  net: string;
  /** What clicking filters, e.g. "the sales history". */
  filterTarget: string;
}

export const INSTRUCTOR_EARNINGS_LABELS: MonthlyEarningsLabels = {
  countTitle: "Sales",
  countSingular: "sale",
  countPlural: "sales",
  net: "Net earnings",
  filterTarget: "the sales history",
};

/** Last 12 months of earnings as KPIs + a clickable bar chart (or table). */
export function MonthlyEarnings({
  monthly,
  selected,
  onSelect,
  labels = INSTRUCTOR_EARNINGS_LABELS,
  title = "Monthly earnings",
}: {
  monthly: MonthlyEarningsDto[] | undefined;
  selected: string;
  onSelect: (month: string) => void;
  labels?: MonthlyEarningsLabels;
  title?: string;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");

  // API returns newest first; charts read left → right in time.
  const rows: ChartRow[] = (monthly ?? []).slice().reverse().map((m) => ({
    ...m,
    label: shortMonth(m.month),
    net: Math.max(0, m.netCents) / 100,
    refunded: m.refundedCents / 100,
  }));
  const current = monthly?.[0];
  const previous = monthly?.[1];
  const total = rows.reduce((s, r) => s + r.netCents, 0);
  const sales = rows.reduce((s, r) => s + r.salesCount, 0);
  const best = rows.reduce<ChartRow | undefined>(
    (b, r) => (r.netCents > 0 && (!b || r.netCents > b.netCents) ? r : b),
    undefined,
  );
  const hasSelection = selected !== ALL_MONTHS;
  const toggle = (month: string) => onSelect(selected === month ? ALL_MONTHS : month);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="text-base">{title}</CardTitle>
          <p className="text-sm text-muted-foreground">
            Last 12 months. {view === "chart" ? "Click a bar" : "Click a row"} to filter {labels.filterTarget}.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="View">
          {([["chart", BarChart3, "Chart"], ["table", Table2, "Table"]] as const).map(([v, Icon, label]) => (
            <Button
              key={v}
              size="sm"
              variant={view === v ? "secondary" : "ghost"}
              className="h-7 gap-1.5 px-2.5"
              aria-pressed={view === v}
              onClick={() => setView(v)}
            >
              <Icon className="size-3.5" /> {label}
            </Button>
          ))}
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {!monthly ? (
          <>
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-64 w-full rounded-xl" />
          </>
        ) : (
          <>
            <StatStrip className="grid-cols-2 lg:grid-cols-4 shadow-none">
              <Stat
                icon={CalendarDays}
                label="This month so far"
                value={aud(current?.netCents ?? 0)}
                delta={current && previous ? <Delta current={current.netCents} previous={previous.netCents} /> : null}
                tint="var(--tint-indigo)"
              />
              <Stat icon={Wallet} label={`Last 12 months · ${sales} ${sales === 1 ? labels.countSingular : labels.countPlural}`} value={aud(total)} tint="var(--tint-emerald)" />
              <Stat icon={Sigma} label="Monthly average" value={aud(Math.round(total / Math.max(1, rows.length)))} tint="var(--tint-sky)" />
              <Stat
                icon={Trophy}
                label={best ? `Best month · ${monthLabel(best.month)}` : "Best month"}
                value={best ? aud(best.netCents) : "—"}
                tint="var(--tint-amber)"
              />
            </StatStrip>

            {view === "chart" ? (
              <div className="space-y-3">
                <div className="flex items-center justify-end gap-4 text-xs text-muted-foreground">
                  <LegendSwatch label={labels.net} />
                  <LegendSwatch faded label="Refunded" />
                </div>
                <div className="h-64 select-none" role="img" aria-label={`Monthly ${labels.net.toLowerCase()} and refunds, last 12 months`}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={rows}
                      margin={{ left: 0, right: 4, top: 4, bottom: 0 }}
                      barCategoryGap="28%"
                      onClick={(state) => {
                        const i = Number(state?.activeTooltipIndex);
                        const row = Number.isInteger(i) ? rows[i] : undefined;
                        if (row && row.salesCount > 0) toggle(row.month);
                      }}
                      className="cursor-pointer"
                    >
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tickLine={false}
                        axisLine={false}
                        fontSize={12}
                        interval="preserveStartEnd"
                        minTickGap={8}
                        stroke="var(--muted-foreground)"
                      />
                      <YAxis
                        tickLine={false}
                        axisLine={false}
                        fontSize={12}
                        width={56}
                        allowDecimals={false}
                        stroke="var(--muted-foreground)"
                        tickFormatter={axisAud}
                      />
                      <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.6 }} content={<ChartTooltip labels={labels} />} />
                      <Bar dataKey="net" stackId="m" fill={NET_COLOR} maxBarSize={40} isAnimationActive={false}>
                        {rows.map((r) => (
                          <Cell
                            key={r.month}
                            fillOpacity={hasSelection && selected !== r.month ? 0.35 : 1}
                            // Round the top only when no refund segment sits above it.
                            {...({ radius: r.refunded > 0 ? 0 : [4, 4, 0, 0] } as object)}
                          />
                        ))}
                      </Bar>
                      <Bar
                        dataKey="refunded"
                        stackId="m"
                        fill={NET_COLOR}
                        stroke="var(--card)"
                        strokeWidth={2}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={40}
                        isAnimationActive={false}
                      >
                        {rows.map((r) => (
                          <Cell key={r.month} fillOpacity={hasSelection && selected !== r.month ? 0.12 : 0.3} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {sales === 0 && (
                  <p className="text-center text-sm text-muted-foreground">No sales in the last 12 months yet.</p>
                )}
              </div>
            ) : (
              <MonthlyTable rows={rows} selected={selected} onToggle={toggle} labels={labels} />
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function MonthlyTable({
  rows,
  selected,
  onToggle,
  labels,
}: {
  labels: MonthlyEarningsLabels;
  rows: ChartRow[];
  selected: string;
  onToggle: (month: string) => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Month</TableHead>
            <TableHead className="text-right">{labels.countTitle}</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Earned</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Refunded</TableHead>
            <TableHead className="text-right">Net</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice().reverse().map((m) => {
            const active = selected === m.month;
            const empty = m.salesCount === 0;
            return (
              <TableRow
                key={m.month}
                onClick={() => !empty && onToggle(m.month)}
                className={cn(!empty && "cursor-pointer", active && "bg-muted", empty && "text-muted-foreground")}
                aria-selected={active}
              >
                <TableCell className="font-medium">{monthLabel(m.month)}</TableCell>
                <TableCell className="text-right tabular-nums">{m.salesCount}</TableCell>
                <TableCell className="hidden text-right font-mono sm:table-cell">{aud(m.earnedCents)}</TableCell>
                <TableCell className="hidden text-right font-mono sm:table-cell">
                  {m.refundedCents > 0 ? `−${aud(m.refundedCents)}` : "—"}
                </TableCell>
                <TableCell className="text-right font-mono font-medium">{aud(m.netCents)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
