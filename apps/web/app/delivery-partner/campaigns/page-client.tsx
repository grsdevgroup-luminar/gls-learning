"use client";

import { useEffect, useState } from "react";
import type { DeliveryPartnerCampaignDto } from "@grslearning/shared";
import { useMyDeliveryPartner, useMyPartnerCampaigns } from "@/lib/api/delivery-partner-hooks";
import { PartnerMissingState, PartnerPageLoading, PartnerStatusState } from "../_components/partner-page-state";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Meter } from "@/components/shared/meter";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Search, Megaphone, Copy, CheckCircle2, Clock3, Ban } from "lucide-react";
import { useDebouncedSearch } from "@/lib/use-debounced-value";
import {
  AdminPagination, AdminRowsPerPage, ADMIN_PAGE_SIZE_OPTIONS,
} from "@/app/admin/_components/admin-pagination";
import {
  AdminTableCard, stickyHeaderCellClass, stickyHeaderRowClass,
} from "@/app/admin/_components/admin-table";
import { toast } from "sonner";

type CampaignStatus = DeliveryPartnerCampaignDto["status"];

/** Keep the row compact while making every title available on click or tap. */
function CampaignCoursesCell({ campaign: c }: { campaign: DeliveryPartnerCampaignDto }) {
  if (c.scope !== "SPECIFIC") {
    return <Badge variant="secondary" className="text-xs font-normal">All courses</Badge>;
  }
  if (c.courses.length === 0) {
    return <span className="text-xs text-muted-foreground">No courses selected</span>;
  }
  return (
    <div className="flex min-w-0 max-w-[280px] flex-col items-start gap-1">
      <span className="block max-w-full truncate text-xs" title={c.courses[0].title}>{c.courses[0].title}</span>
      <Dialog>
        <DialogTrigger render={<Button type="button" variant="link" size="sm" className="h-auto px-0 py-0 text-xs" />}>
          View {c.courses.length === 1 ? "course" : `all ${c.courses.length} courses`}
        </DialogTrigger>
        <DialogContent className="w-[calc(100%-2rem)] max-w-md">
          <DialogHeader>
            <DialogTitle className="pr-8">Courses for {c.code}</DialogTitle>
          </DialogHeader>
          <ul className="max-h-[min(60dvh,400px)] space-y-2 overflow-y-auto pr-2 text-sm">
            {c.courses.map((course) => (
              <li key={course.id} className="wrap-break-words rounded-md border border-border px-3 py-2">{course.title}</li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const statusStyle: Record<CampaignStatus, { label: string; className: string }> = {
  active: { label: "Active", className: "text-success" },
  scheduled: { label: "Scheduled", className: "text-primary" },
  disabled: { label: "Disabled", className: "text-muted-foreground" },
  expired: { label: "Expired", className: "text-muted-foreground" },
  "limit-reached": { label: "Limit reached", className: "text-warning" },
};

export default function PartnerCampaigns() {
  const { data: partner, isLoading } = useMyDeliveryPartner();
  const {
    data: campaigns,
    isLoading: isCampaignsLoading,
    isError: campaignsFailed,
    refetch: refetchCampaigns,
  } = useMyPartnerCampaigns();
  const [qInput, setQInput] = useState("");
  const q = useDebouncedSearch(qInput);
  const [statusFilter, setStatusFilter] = useState<CampaignStatus | "all">("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(ADMIN_PAGE_SIZE_OPTIONS[0]);

  const all = campaigns ?? [];
  const filtered = all
    .filter((c) => statusFilter === "all" || c.status === statusFilter)
    .filter((c) => {
      if (!q) return true;
      const keyword = q.toLowerCase();
      return (
        c.code.toLowerCase().includes(keyword) ||
        c.courses.some((course) => course.title.toLowerCase().includes(keyword))
      );
    });
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  useEffect(() => setPage(1), [q, statusFilter, pageSize]);
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  if (isLoading) return <PartnerPageLoading />;
  if (!partner) return <PartnerMissingState />;
  if (partner.status !== "APPROVED") return <PartnerStatusState status={partner.status} />;

  const active = all.filter((c) => c.status === "active").length;
  const scheduled = all.filter((c) => c.status === "scheduled").length;
  const inactive = all.filter((c) => c.status === "expired" || c.status === "disabled" || c.status === "limit-reached").length;

  const stats = [
    { icon: Megaphone, label: "Total campaigns", value: all.length },
    { icon: CheckCircle2, label: "Active", value: active },
    { icon: Clock3, label: "Scheduled", value: scheduled },
    { icon: Ban, label: "Inactive / past", value: inactive },
  ];

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Campaigns</h1>
        <p className="text-muted-foreground">Every discount code an admin has set up for you to share.</p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardContent className="flex items-center gap-3 pt-6">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
                <s.icon className="h-5 w-5" />
              </div>
              <div>
                <div className="text-2xl font-bold leading-none">{s.value}</div>
                <div className="text-xs text-muted-foreground">{s.label}</div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2 sm:flex-1 sm:flex-row">
          <div className="relative sm:max-w-xs sm:flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="Search by code or course…"
              className="search-input border-input bg-background pl-9 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 dark:bg-input/30"
            />
          </div>
          <Select value={statusFilter} onValueChange={(v) => v && setStatusFilter(v as CampaignStatus | "all")}>
            <SelectTrigger className="w-full sm:w-44">
              <SelectValue>
                {(value: CampaignStatus | "all") => (value === "all" ? "All statuses" : statusStyle[value].label)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectItem value="all">All statuses</SelectItem>
              {(["active", "scheduled", "limit-reached", "expired", "disabled"] as const).map((s) => (
                <SelectItem key={s} value={s}>{statusStyle[s].label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <AdminRowsPerPage value={pageSize} onChange={setPageSize} />
      </div>

      {campaignsFailed ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <p className="text-sm text-destructive">Unable to load campaigns.</p>
            <Button variant="outline" size="sm" onClick={() => void refetchCampaigns()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : isCampaignsLoading ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            Loading campaigns…
          </CardContent>
        </Card>
      ) : all.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            No campaigns yet — ask an admin to set one up for you.
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            No campaigns match this search/filter.
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile card list */}
          <div className="space-y-3 sm:hidden">
            {paged.map((c) => (
              <Card key={c.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-sm font-semibold">{c.code}</span>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Copy code"
                        onClick={() => { navigator.clipboard?.writeText(c.code); toast.success("Code copied"); }}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <Badge variant="outline" className={`shrink-0 ${statusStyle[c.status].className}`}>
                      {statusStyle[c.status].label}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Discount</span>
                    <span className="font-semibold">{c.discountPercent}%</span>
                  </div>
                  <div className="min-w-0 space-y-1.5 text-sm">
                    <span className="text-muted-foreground">Courses</span>
                    <CampaignCoursesCell campaign={c} />
                  </div>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="shrink-0 text-muted-foreground">Usage</span>
                    {c.usageLimit > 0 ? (
                      <div className="flex items-center gap-2">
                        <Meter value={(c.usageCount / c.usageLimit) * 100} height={6} className="w-16" />
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {c.usageCount.toLocaleString()}/{c.usageLimit.toLocaleString()}
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">{c.usageCount.toLocaleString()} · unlimited</span>
                    )}
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Dates</span>
                    <span className="text-xs text-muted-foreground">
                      {c.startDate.slice(0, 10)} → {c.endDate.slice(0, 10)}
                    </span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden sm:block">
            <AdminTableCard scrollClassName="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className={stickyHeaderRowClass}>
                    <TableHead className={stickyHeaderCellClass}>Code</TableHead>
                    <TableHead className={stickyHeaderCellClass}>Discount</TableHead>
                    <TableHead className={stickyHeaderCellClass}>Courses</TableHead>
                    <TableHead className={stickyHeaderCellClass}>Usage</TableHead>
                    <TableHead className={stickyHeaderCellClass}>Dates</TableHead>
                    <TableHead className={stickyHeaderCellClass}>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paged.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-sm font-semibold">{c.code}</span>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Copy code"
                            onClick={() => { navigator.clipboard?.writeText(c.code); toast.success("Code copied"); }}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1 text-sm font-semibold">
                          {c.discountPercent}%
                        </div>
                      </TableCell>
                      <TableCell>
                        <CampaignCoursesCell campaign={c} />
                      </TableCell>
                      <TableCell>
                        {c.usageLimit > 0 ? (
                          <div className="flex min-w-[140px] items-center gap-2">
                            <Meter value={(c.usageCount / c.usageLimit) * 100} height={6} className="w-20" />
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {c.usageCount.toLocaleString()}/{c.usageLimit.toLocaleString()}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">{c.usageCount.toLocaleString()} · unlimited</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {c.startDate.slice(0, 10)} → {c.endDate.slice(0, 10)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={statusStyle[c.status].className}>
                          {statusStyle[c.status].label}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </AdminTableCard>
          </div>
        </>
      )}

      <AdminPagination page={page} totalPages={totalPages} onPageChange={setPage} total={filtered.length} itemLabel="campaign" />
    </div>
  );
}
