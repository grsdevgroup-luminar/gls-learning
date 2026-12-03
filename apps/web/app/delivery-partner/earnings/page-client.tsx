"use client";

import { useState } from "react";
import type {
  PartnerCampaignPerformanceDto,
  PartnerCommissionDto,
  PartnerCommissionStatus,
} from "@grslearning/shared";
import {
  useMyDeliveryPartner,
  useMyPartnerCampaignPerformance,
  useMyPartnerCommissions,
  useMyPartnerMonthlyCommissions,
} from "@/lib/api/delivery-partner-hooks";
import { PartnerMissingState, PartnerPageLoading, PartnerStatusState } from "../_components/partner-page-state";
import { StripePayoutPanel } from "@/components/shared/stripe-payout-panel";
import { CourseTitleList } from "@/components/shared/course-title-list";
import {
  ALL_MONTHS as ALL,
  MonthlyEarnings,
  monthLabel,
  type MonthlyEarningsLabels,
} from "@/components/shared/monthly-earnings";
import { formatAud } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Wallet, Clock, CheckCircle2, DollarSign, X } from "lucide-react";
import {
  AdminPagination,
  AdminRowsPerPage,
  ADMIN_PAGE_SIZE_OPTIONS,
} from "@/app/admin/_components/admin-pagination";
import {
  stickyHeaderCellClass,
  stickyHeaderRowClass,
} from "@/app/admin/_components/admin-table";

const PARTNER_LABELS: MonthlyEarningsLabels = {
  countTitle: "Orders",
  countSingular: "order",
  countPlural: "orders",
  net: "Net commission",
  filterTarget: "the commission history",
};

/** Cents → "A$12.50". */
const aud = (cents: number) => formatAud(cents / 100);

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

const STATUS: Record<PartnerCommissionStatus, { label: string; hint: string; className: string }> = {
  PENDING: {
    label: "Pending",
    hint: "The order isn't paid yet, or payment is still being confirmed.",
    className: "border-warning/30 bg-warning/10 text-warning",
  },
  EARNED: {
    label: "Earned",
    hint: "Confirmed and in your balance, waiting to be paid out.",
    className: "border-primary/30 bg-primary/10 text-primary",
  },
  PAID_OUT: {
    label: "Paid out",
    hint: "Included in a completed payout.",
    className: "border-success/30 bg-success/10 text-success",
  },
  REVERSED: {
    label: "Refunded",
    hint: "The order was refunded, so the commission was taken back.",
    className: "border-destructive/30 bg-destructive/10 text-destructive",
  },
  NOT_EARNED: {
    label: "Not earned",
    hint: "The checkout was abandoned, the payment was a duplicate, or the order was refunded before payment.",
    className: "border-border bg-muted text-muted-foreground",
  },
};

const STATUS_ORDER: PartnerCommissionStatus[] = ["PENDING", "EARNED", "PAID_OUT", "REVERSED", "NOT_EARNED"];

function StatusBadge({ status }: { status: PartnerCommissionStatus }) {
  const s = STATUS[status];
  return (
    <Badge variant="outline" className={s.className} title={s.hint}>
      {s.label}
    </Badge>
  );
}

function Rate({ c }: { c: PartnerCommissionDto }) {
  if (c.ratePercent === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span title={c.rateIsDerived ? "Worked out from the amounts; this older order didn't record its rate." : undefined}>
      {c.rateIsDerived && "≈"}
      {+c.ratePercent.toFixed(1)}%
    </span>
  );
}

function Refunded({ c }: { c: PartnerCommissionDto }) {
  if (c.reversedCents <= 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="text-destructive" title={c.reversedAt ? `Refunded ${shortDate(c.reversedAt)}` : undefined}>
      −{aud(c.reversedCents)}
    </span>
  );
}

export default function PartnerEarnings() {
  const { data: partner, isLoading } = useMyDeliveryPartner();
  const [status, setStatus] = useState<string>(ALL);
  const [campaign, setCampaign] = useState<string>(ALL);
  const [month, setMonth] = useState<string>(ALL);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(ADMIN_PAGE_SIZE_OPTIONS[0]);

  const { data: monthly } = useMyPartnerMonthlyCommissions();
  const { data: campaigns } = useMyPartnerCampaignPerformance();
  // Unfiltered totals for the summary cards (one row is enough).
  const { data: overall } = useMyPartnerCommissions({ page: 1, pageSize: 1 });
  const { data: history, isLoading: historyLoading, isFetching } = useMyPartnerCommissions({
    page,
    pageSize,
    status: status === ALL ? undefined : status,
    campaignCode: campaign === ALL ? undefined : campaign,
    month: month === ALL ? undefined : month,
  });

  if (isLoading) return <PartnerPageLoading />;
  if (!partner) return <PartnerMissingState />;
  if (partner.status !== "APPROVED") return <PartnerStatusState status={partner.status} />;

  const filtered = status !== ALL || campaign !== ALL || month !== ALL;
  const rows = history?.items ?? [];
  const resetPage = () => setPage(1);
  const clearFilters = () => {
    setStatus(ALL);
    setCampaign(ALL);
    setMonth(ALL);
    resetPage();
  };
  const filterCampaign = (code: string) => {
    setCampaign(campaign === code ? ALL : code);
    resetPage();
  };

  const summary = [
    {
      icon: DollarSign,
      label: "Lifetime earned",
      value: aud(partner.totalEarningsCents),
      sub: "Confirmed commission, less refunds",
      cls: "text-success",
    },
    {
      icon: Clock,
      label: "Pending",
      value: aud(overall?.totals.pendingCents ?? 0),
      sub: "Orders not paid or confirmed yet",
      cls: "text-warning",
    },
    {
      icon: CheckCircle2,
      label: "Earned, not paid out",
      value: aud(partner.pendingEarningsCents),
      sub: "In your balance, awaiting payout",
      cls: "text-primary",
    },
    {
      icon: Wallet,
      label: "Paid out",
      value: aud(partner.paidEarningsCents),
      sub: "Already transferred to you",
      cls: "text-muted-foreground",
    },
  ];

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Earnings</h1>
        <p className="text-muted-foreground">
          Your current commission rate is {partner.commissionPercent}%. Each order below shows the rate applied when it was placed.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {summary.map((s) => (
          <Card key={s.label}>
            <CardContent className="pt-6">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <s.icon className={`h-4 w-4 ${s.cls}`} /> {s.label}
              </div>
              <div className={`mt-1 text-2xl font-bold ${s.cls}`}>{s.value}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">{s.sub}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <StripePayoutPanel />

      <MonthlyEarnings
        title="Monthly commission"
        labels={PARTNER_LABELS}
        monthly={monthly}
        selected={month}
        onSelect={(m) => {
          setMonth(m);
          resetPage();
        }}
      />

      <CampaignPerformance campaigns={campaigns} selected={campaign} onSelect={filterCampaign} />

      <Card>
        <CardHeader className="gap-1">
          <CardTitle className="text-base">Commission history</CardTitle>
          <p className="text-sm text-muted-foreground">
            Every order placed with one of your campaign codes, newest first.
          </p>
        </CardHeader>
        <CardContent className="space-y-4 p-0">
          <div className="flex flex-wrap items-center gap-3 px-6">
            <Select value={status} onValueChange={(v) => { if (v) { setStatus(v); resetPage(); } }}>
              <SelectTrigger className="w-44">
                <SelectValue>{status === ALL ? "All statuses" : STATUS[status as PartnerCommissionStatus].label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All statuses</SelectItem>
                {STATUS_ORDER.map((s) => (
                  <SelectItem key={s} value={s}>{STATUS[s].label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={campaign} onValueChange={(v) => { if (v) { setCampaign(v); resetPage(); } }}>
              <SelectTrigger className="w-48">
                <SelectValue>{campaign === ALL ? "All campaigns" : campaign}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All campaigns</SelectItem>
                {(campaigns ?? []).map((c) => (
                  <SelectItem key={c.campaignId} value={c.code}>{c.code}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={month} onValueChange={(v) => { if (v) { setMonth(v); resetPage(); } }}>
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
              <AdminRowsPerPage value={pageSize} onChange={(v) => { setPageSize(v); resetPage(); }} />
            </div>
          </div>

          {history && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 px-6 text-sm">
              <span><span className="text-muted-foreground">Orders:</span> <span className="font-medium tabular-nums">{history.totals.count}</span></span>
              <span><span className="text-muted-foreground">Earned:</span> <span className="font-medium tabular-nums">{aud(history.totals.earnedCents)}</span></span>
              <span><span className="text-muted-foreground">Refunded:</span> <span className="font-medium tabular-nums text-destructive">{history.totals.reversedCents ? `−${aud(history.totals.reversedCents)}` : aud(0)}</span></span>
              <span><span className="text-muted-foreground">Net:</span> <span className="font-semibold tabular-nums text-success">{aud(history.totals.netCents)}</span></span>
              {history.totals.pendingCents > 0 && (
                <span><span className="text-muted-foreground">Pending:</span> <span className="font-medium tabular-nums text-warning">{aud(history.totals.pendingCents)}</span></span>
              )}
            </div>
          )}

          {historyLoading ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">Loading commissions…</p>
          ) : rows.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              {filtered ? "No orders match these filters." : "No referred orders yet. Orders placed with your campaign codes will appear here."}
            </p>
          ) : (
            <div className={cn("transition-opacity", isFetching && "opacity-60")}>
              {/* Mobile card list */}
              <div className="space-y-3 px-4 sm:hidden">
                {rows.map((c) => (
                  <div key={c.id} className="rounded-lg border border-border p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{c.studentName}</div>
                        <CourseTitleList titles={c.courseTitles} className="text-xs text-muted-foreground" />
                      </div>
                      <StatusBadge status={c.status} />
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                      <span className="text-muted-foreground">Order {aud(c.orderTotalCents)} · <Rate c={c} /></span>
                      <span className="text-right font-mono">{aud(c.commissionCents)}</span>
                      <span className="text-muted-foreground">{c.campaignCode ?? "—"} · {shortDate(c.date)}</span>
                      <span className="text-right font-mono"><Refunded c={c} /></span>
                    </div>
                    <div className="mt-2 flex justify-between border-t border-border pt-2 text-sm">
                      <span className="text-muted-foreground">Net</span>
                      <span className={cn("font-mono font-medium", c.netCents > 0 ? "text-success" : "text-muted-foreground")}>{aud(c.netCents)}</span>
                    </div>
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
                      <TableHead className={stickyHeaderCellClass}>Campaign</TableHead>
                      <TableHead className={cn(stickyHeaderCellClass, "text-right")}>Order total</TableHead>
                      <TableHead className={cn(stickyHeaderCellClass, "text-right")}>Rate</TableHead>
                      <TableHead className={cn(stickyHeaderCellClass, "text-right")}>Commission</TableHead>
                      <TableHead className={cn(stickyHeaderCellClass, "text-right")}>Refunded</TableHead>
                      <TableHead className={cn(stickyHeaderCellClass, "text-right")}>Net</TableHead>
                      <TableHead className={stickyHeaderCellClass}>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="whitespace-nowrap text-muted-foreground">{shortDate(c.date)}</TableCell>
                        <TableCell className="font-medium">{c.studentName}</TableCell>
                        <TableCell className="max-w-64">
                          <CourseTitleList titles={c.courseTitles} />
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">{c.campaignCode ?? "—"}</TableCell>
                        <TableCell className="text-right font-mono text-muted-foreground">{aud(c.orderTotalCents)}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground"><Rate c={c} /></TableCell>
                        <TableCell className="text-right font-mono">{aud(c.commissionCents)}</TableCell>
                        <TableCell className="text-right font-mono"><Refunded c={c} /></TableCell>
                        <TableCell className={cn("text-right font-mono font-medium", c.netCents > 0 ? "text-success" : "text-muted-foreground")}>
                          {aud(c.netCents)}
                        </TableCell>
                        <TableCell><StatusBadge status={c.status} /></TableCell>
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
              totalPages={history?.totalPages ?? 1}
              onPageChange={setPage}
              total={history?.total}
              itemLabel="orders"
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** Lifetime results per campaign code; clicking one filters the history. */
function CampaignPerformance({
  campaigns,
  selected,
  onSelect,
}: {
  campaigns: PartnerCampaignPerformanceDto[] | undefined;
  selected: string;
  onSelect: (code: string) => void;
}) {
  // Read the clock once per mount (render must stay pure).
  const [now] = useState(() => Date.now());
  if (!campaigns || campaigns.length === 0) return null;
  return (
    <Card>
      <CardHeader className="gap-1">
        <CardTitle className="text-base">Campaign performance</CardTitle>
        <p className="text-sm text-muted-foreground">Lifetime results for each code. Click a campaign to see its orders.</p>
      </CardHeader>
      <CardContent className="p-0">
        <div className="max-h-[420px] overflow-auto">
          <Table>
            <TableHeader>
              <TableRow className={stickyHeaderRowClass}>
                <TableHead className={stickyHeaderCellClass}>Code</TableHead>
                <TableHead className={cn(stickyHeaderCellClass, "hidden md:table-cell")}>Runs</TableHead>
                <TableHead className={cn(stickyHeaderCellClass, "text-right")}>Orders</TableHead>
                <TableHead className={cn(stickyHeaderCellClass, "hidden text-right sm:table-cell")}>Revenue</TableHead>
                <TableHead className={cn(stickyHeaderCellClass, "hidden text-right sm:table-cell")}>Refunded</TableHead>
                <TableHead className={cn(stickyHeaderCellClass, "text-right")}>Commission</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {campaigns.map((c) => {
                const live = c.active && new Date(c.startDate).getTime() <= now && new Date(c.endDate).getTime() >= now;
                return (
                  <TableRow
                    key={c.campaignId}
                    onClick={() => onSelect(c.code)}
                    className={cn("cursor-pointer", selected === c.code && "bg-muted")}
                    aria-selected={selected === c.code}
                  >
                    <TableCell>
                      <div className="font-mono text-sm font-medium">{c.code}</div>
                      <div className="text-xs text-muted-foreground">
                        {+c.discountPercent.toFixed(1)}% off · {live ? "Live" : "Not running"}
                        {c.pendingCount > 0 && ` · ${c.pendingCount} pending`}
                      </div>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-sm text-muted-foreground md:table-cell">
                      {shortDate(c.startDate)} – {shortDate(c.endDate)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{c.sales}</TableCell>
                    <TableCell className="hidden text-right font-mono sm:table-cell">{aud(c.revenueCents)}</TableCell>
                    <TableCell className="hidden text-right font-mono sm:table-cell">
                      {c.reversedCents > 0 ? <span className="text-destructive">−{aud(c.reversedCents)}</span> : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className={cn("text-right font-mono font-medium", c.commissionCents > 0 && "text-success")}>
                      {aud(c.commissionCents)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
