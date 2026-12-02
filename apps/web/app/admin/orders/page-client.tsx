"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { adminApi, type OrderDto } from "@/lib/api/endpoints";
import { formatAud, formatMoney } from "@/lib/format";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { CollapsibleStats } from "@/components/shared/collapsible-stats";
import { BASE_CURRENCY, OrderStatus, toBaseCents } from "@grslearning/shared";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Tooltip, TooltipContent, TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Check,
  Copy,
  CreditCard,
  DollarSign,
  Handshake,
  RotateCcw,
  Search,
  ShoppingBag,
} from "lucide-react";
import { toast } from "sonner";
import {
  AdminPagination,
  AdminRowsPerPage,
  ADMIN_PAGE_SIZE_OPTIONS,
} from "../_components/admin-pagination";
import {
  AdminTableCard,
  stickyHeaderCellClass,
  stickyHeaderRowClass,
} from "../_components/admin-table";

const statusCls: Record<string, string> = {
  PAID: "text-success",
  PARTIALLY_REFUNDED: "text-warning",
  REFUNDED: "text-destructive",
  FAILED: "text-muted-foreground",
  PENDING: "text-warning",
};

const STATUS_LABELS: Record<string, string> = {
  PAID: "Paid",
  PARTIALLY_REFUNDED: "Partially refunded",
  REFUNDED: "Refunded",
  FAILED: "Failed",
  PENDING: "Pending",
};

const STATUS_FILTERS = ["all", ...Object.values(OrderStatus)] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

const GATEWAY_FILTERS = [
  { value: "all", label: "All gateways" },
  { value: "STRIPE", label: "Stripe" },
  { value: "PAYPAL", label: "PayPal" },
  { value: "SSLCOMMERZ", label: "SSLCommerz" },
] as const;
type GatewayFilter = (typeof GATEWAY_FILTERS)[number]["value"];

/** Refundable pool = the money actually paid. totalCents is already net of
 *  coupon and store credit — matches AdminService's refundableTotal. */
function orderRefundablePool(order: OrderDto): number {
  return Math.max(0, order.totalCents);
}

/** Refund credit is always granted in AUD; legacy USD orders convert at the
 *  cutover rate (AdminService uses the same toBaseCents). */
function creditLabel(cents: number, currency: string): string {
  if (currency.toUpperCase() === BASE_CURRENCY) return formatMoney(cents / 100, currency);
  return `${formatAud(toBaseCents(cents, currency) / 100)} (refund of ${formatMoney(cents / 100, currency)})`;
}

function orderRemainingRefundable(order: OrderDto): number {
  return Math.max(0, orderRefundablePool(order) - order.refundedCents);
}

function refundBlockReason(order: OrderDto): string | null {
  if (order.items.length > 1 &&
      order.items.some((item) => item.netPriceCents === null) &&
      (order.discountCents > 0 || order.creditAppliedCents > 0))
    return "This older order has no per-course discount or credit split. Reconcile its amounts before refunding.";
  return null;
}

function itemRemainingRefundable(order: OrderDto, item: OrderDto["items"][number]): number {
  const netPrice = item.netPriceCents ??
    (order.items.length === 1 ? item.priceCents - order.discountCents : item.priceCents);
  const credit = item.creditPriceCents ?? (order.items.length === 1 ? order.creditAppliedCents : 0);
  return Math.max(0, netPrice - credit - item.refundedCents);
}

function itemCreditToRestore(order: OrderDto, item: OrderDto["items"][number]): number {
  const original = item.creditPriceCents ?? (order.items.length === 1 ? order.creditAppliedCents : 0);
  return Math.max(0, original - item.creditRestoredCents);
}

// Per-item row state in the refund dialog. `amountText` is the raw input string
// (kept so the field stays freely editable — no snap-back to "0.00" mid-type),
// `amountCents` is its parsed, clamped cents value used for totals and payload.
interface RefundRow {
  selected: boolean;
  amountText: string;
  amountCents: number;
}

export default function AdminOrders() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(ADMIN_PAGE_SIZE_OPTIONS[0]);
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [gateway, setGateway] = useState<GatewayFilter>("all");
  const [refundTarget, setRefundTarget] = useState<OrderDto | null>(null);

  // Debounce search box so every keystroke doesn't hit the API.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(qInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const { data: orderPage, isLoading, error } = useQuery({
    queryKey: ["admin", "orders", "list", { q, status, gateway, page, pageSize }],
    queryFn: () =>
      adminApi.orders({
        q: q || undefined,
        status: status === "all" ? undefined : status,
        gateway: gateway === "all" ? undefined : gateway,
        page,
        pageSize,
      }),
    placeholderData: (prev) => prev,
  });

  const { data: orderStats } = useQuery({
    queryKey: ["admin", "orders", "stats"],
    queryFn: adminApi.orderStats,
  });

  const pagedOrders = orderPage?.items ?? [];
  const totalPages = orderPage?.totalPages ?? 1;
  const matchingTotal = orderPage?.total ?? 0;

  useEffect(() => {
    if (orderPage && page > orderPage.totalPages) setPage(orderPage.totalPages);
  }, [orderPage, page]);

  const refundMutation = useMutation({
    mutationFn: (input: {
      id: string;
      comment: string;
      items: { orderItemId: string; amountCents: number }[];
    }) => adminApi.refundOrder(input.id, { comment: input.comment, items: input.items }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["admin", "orders"] });
      setRefundTarget(null);
      toast.success(
        vars.items.length === 1
          ? "Credit issued for 1 item"
          : `Credit issued for ${vars.items.length} items`,
      );
    },
    onError: (err: unknown) => {
      const message =
        err instanceof Error && err.message ? err.message : "Refund failed";
      toast.error(message);
    },
  });

  const stats = [
    {
      icon: DollarSign,
      label: "Gross revenue",
      value: orderStats
        ? formatAud(orderStats.grossPaidCents / 100).replace(".00", "")
        : "—",
    },
    {
      icon: ShoppingBag,
      label: "Orders",
      value: orderStats?.total ?? "—",
    },
    {
      icon: RotateCcw,
      label: "Refunds",
      value: orderStats?.refundCount ?? "—",
    },
  ];

  const statsLoading = !orderStats;

  return (
    <div className="flex flex-col space-y-6 p-6 md:h-dvh md:overflow-hidden md:p-8">
      <div className="shrink-0">
        <h1 className="text-2xl font-bold tracking-tight">Orders</h1>
        <p className="text-muted-foreground">Transactions across Stripe and PayPal.</p>
      </div>

      <CollapsibleStats
        summary={
          statsLoading
            ? "Loading stats…"
            : `${stats[0].value} gross · ${stats[1].value} orders · ${stats[2].value} refunds`
        }
      >
        <div className="grid grid-cols-1 gap-4 shrink-0 sm:grid-cols-3">
          {stats.map((s) => (
            <Card key={s.label}>
              <CardContent className="flex items-center gap-3 pt-6">
                {statsLoading ? (
                  <>
                    <div className="h-10 w-10 animate-pulse rounded-xl bg-muted" />
                    <div className="space-y-1.5">
                      <div className="h-7 w-16 animate-pulse rounded bg-muted" />
                      <div className="h-3 w-24 animate-pulse rounded bg-muted" />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
                      <s.icon className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-2xl font-bold leading-none">{s.value}</div>
                      <div className="text-xs text-muted-foreground">{s.label}</div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </CollapsibleStats>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center shrink-0">
        <div className="relative sm:max-w-xs sm:flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            placeholder="Search by order id, coupon, referral code, user, item…"
            className="search-input border-input bg-background pl-9 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 dark:bg-input/30"
          />
        </div>
        <div className="flex gap-2">
          <Select
            value={status}
            onValueChange={(value) => {
              if (!value) return;
              setStatus(value as StatusFilter);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-1/2 sm:w-[11.5rem]" aria-label="Filter by status">
              <SelectValue>
                {status === "all" ? "All statuses" : STATUS_LABELS[status]}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {STATUS_FILTERS.map((s) => (
                <SelectItem key={s} value={s}>
                  {s === "all" ? "All statuses" : STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={gateway}
            onValueChange={(value) => {
              if (!value) return;
              setGateway(value as GatewayFilter);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-1/2 sm:w-[12.5rem]" aria-label="Filter by gateway">
              <SelectValue>
                {GATEWAY_FILTERS.find((option) => option.value === gateway)?.label}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {GATEWAY_FILTERS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="sm:ml-auto">
          <AdminRowsPerPage
            value={pageSize}
            onChange={(value) => {
              setPageSize(value);
              setPage(1);
            }}
          />
        </div>
      </div>

      {error && (
        <p className="text-sm text-destructive shrink-0">Failed to load orders.</p>
      )}

      <AdminTableCard className="min-h-0 flex-1" scrollClassName="max-h-none">
          <Table>
            <TableHeader>
              <TableRow className={stickyHeaderRowClass}>
                <TableHead className={`pl-6 ${stickyHeaderCellClass}`}>Order</TableHead>
                <TableHead className={stickyHeaderCellClass}>Items</TableHead>
                <TableHead className={stickyHeaderCellClass}>Discount code</TableHead>
                <TableHead className={stickyHeaderCellClass}>Gateway</TableHead>
                <TableHead className={stickyHeaderCellClass}>Total</TableHead>
                <TableHead className={stickyHeaderCellClass}>Status</TableHead>
                <TableHead className={`pr-6 ${stickyHeaderCellClass}`}></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading
                ? [...Array(10)].map((_, i) => (
                    <TableRow key={i}>
                      {[...Array(7)].map((__, j) => (
                        <TableCell key={j} className={j === 0 ? "pl-6" : j === 6 ? "pr-6" : ""}>
                          <div className="h-4 w-full animate-pulse rounded bg-muted" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                : pagedOrders.map((o) => (
                    <OrderRow
                      key={o.id}
                      order={o}
                      onRefund={() => setRefundTarget(o)}
                      refunding={
                        refundMutation.isPending &&
                        refundMutation.variables?.id === o.id
                      }
                    />
                  ))}
            </TableBody>
          </Table>
      </AdminTableCard>

      {!isLoading && (
        <div className="shrink-0">
          <AdminPagination
            page={page}
            totalPages={totalPages}
            total={matchingTotal}
            itemLabel="order"
            onPageChange={setPage}
          />
        </div>
      )}

      <RefundDialog
        order={refundTarget}
        onClose={() => {
          if (!refundMutation.isPending) setRefundTarget(null);
        }}
        submitting={refundMutation.isPending}
        onSubmit={(items, comment) =>
          refundTarget &&
          refundMutation.mutate({ id: refundTarget.id, items, comment })
        }
      />
    </div>
  );
}

function OrderRow({
  order,
  onRefund,
  refunding,
}: {
  order: OrderDto;
  onRefund: () => void;
  refunding: boolean;
}) {
  const remaining = orderRemainingRefundable(order);
  const restorableCredit = order.items.some((item) =>
    itemRemainingRefundable(order, item) === 0 && itemCreditToRestore(order, item) > 0);
  const canRefund =
    (order.status === "PAID" || order.status === "PARTIALLY_REFUNDED") &&
    (remaining > 0 || restorableCredit) && !refundBlockReason(order);
  return (
    <TableRow>
      <TableCell className="pl-6">
        <div className="flex items-start gap-1.5">
          <span className="font-mono text-xs break-all">{order.id}</span>
          <CopyOrderId id={order.id} />
        </div>
        <div className="text-xs text-muted-foreground">
          {new Date(order.createdAt).toLocaleDateString()}
        </div>
      </TableCell>
      <TableCell className="max-w-48 truncate text-sm">
        {order.items.length} {order.items.length === 1 ? "item" : "items"}
      </TableCell>
      <TableCell>
        {order.couponCode ? (
          <Badge variant="secondary">{order.couponCode}</Badge>
        ) : order.partnerCampaignCode ? (
          <Badge variant="secondary" className="gap-1">
            <Handshake className="h-3 w-3" /> {order.partnerCampaignCode}
          </Badge>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell>
        <span className="inline-flex items-center gap-1 text-sm capitalize">
          <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
          {order.gateway.charAt(0) + order.gateway.slice(1).toLowerCase()}
        </span>
      </TableCell>
      <TableCell className="font-medium">
        {formatMoney(order.totalCents / 100, order.currency)}
        {order.refundedCents > 0 && (
          <div className="text-xs text-muted-foreground">
            Cash returned as credit: {formatMoney(order.refundedCents / 100, order.currency)}
          </div>
        )}
        {order.items.some((item) => item.creditRestoredCents > 0) && (
          <div className="text-xs text-muted-foreground">
            Original credit restored: {formatMoney(order.items.reduce((sum, item) =>
              sum + item.creditRestoredCents, 0) / 100, order.currency)}
          </div>
        )}
      </TableCell>
      <TableCell>
        <Badge
          variant="outline"
          className={statusCls[order.status] ?? ""}
        >
          {STATUS_LABELS[order.status] ?? order.status}
        </Badge>
      </TableCell>
      <TableCell className="pr-6 text-right">
        {canRefund && (
          <Button
            variant="outline"
            size="sm"
            onClick={onRefund}
            disabled={refunding}
          >
            <RotateCcw className="mr-1 h-3.5 w-3.5" />
            Refund
          </Button>
        )}
        {!canRefund && (remaining > 0 || restorableCredit) && refundBlockReason(order) && (
          <span className="text-xs text-muted-foreground" title={refundBlockReason(order) ?? undefined}>
            Needs reconciliation
          </span>
        )}
      </TableCell>
    </TableRow>
  );
}

function RefundDialog({
  order,
  onClose,
  onSubmit,
  submitting,
}: {
  order: OrderDto | null;
  onClose: () => void;
  onSubmit: (
    items: { orderItemId: string; amountCents: number }[],
    comment: string,
  ) => void;
  submitting: boolean;
}) {
  const [rows, setRows] = useState<Record<string, RefundRow>>({});
  const [comment, setComment] = useState("");

  // Seed / reset the dialog whenever a fresh order lands. Items with any
  // remaining refundable amount default to selected + prefilled with the max —
  // matching the "refund what's left" mental model most of the time.
  useEffect(() => {
    if (!order) return;
    const next: Record<string, RefundRow> = {};
    for (const item of order.items) {
      const remaining = itemRemainingRefundable(order, item);
      next[item.id] = {
        selected: remaining > 0 || itemCreditToRestore(order, item) > 0,
        amountText: (remaining / 100).toFixed(2),
        amountCents: remaining,
      };
    }
    setRows(next);
    setComment("");
  }, [order?.id]);

  const totalCents = useMemo(
    () =>
      order
        ? order.items.reduce(
            (sum, item) =>
              sum + (rows[item.id]?.selected ? rows[item.id].amountCents : 0),
            0,
          )
        : 0,
    [order, rows],
  );

  const orderPool = order ? orderRefundablePool(order) : 0;
  const orderRemaining = order ? orderRemainingRefundable(order) : 0;
  const creditRestoredCents = order ? order.items.reduce((sum, item) => {
    const row = rows[item.id];
    if (!row?.selected ||
        row.amountCents !== itemRemainingRefundable(order, item)) return sum;
    return sum + itemCreditToRestore(order, item);
  }, 0) : 0;
  const invalidAmount = order ? order.items.some((item) => {
    const row = rows[item.id];
    if (!row?.selected) return false;
    const text = row.amountText.trim();
    return !/^\d+(?:\.\d{1,2})?$/.test(text) ||
      Math.round(Number(text) * 100) !== row.amountCents ||
      row.amountCents > itemRemainingRefundable(order, item);
  }) : false;
  const canSubmit =
    !!order &&
    !submitting &&
    totalCents + creditRestoredCents > 0 &&
    totalCents <= orderRemaining &&
    !invalidAmount &&
    comment.trim().length >= 3;
  const isFullRemainder = !!order && totalCents === orderRemaining && totalCents + creditRestoredCents > 0;

  const setAmount = (itemId: string, dollars: string, maxCents: number) => {
    // Preserve the raw text so the field stays freely editable while typing.
    // Cents get parsed + clamped for totals/payload; empty or partial input
    // (e.g. "" or ".") coerces to 0 cents but keeps the visible text.
    const value = Number.parseFloat(dollars);
    const rawCents = Number.isFinite(value) ? Math.round(value * 100) : 0;
    const clamped = Math.max(0, Math.min(maxCents, rawCents));
    setRows((prev) => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        amountText: dollars,
        amountCents: clamped,
      },
    }));
  };

  const toggle = (itemId: string) =>
    setRows((prev) => ({
      ...prev,
      [itemId]: { ...prev[itemId], selected: !prev[itemId]?.selected },
    }));

  const fillMax = () => {
    if (!order) return;
    const next: Record<string, RefundRow> = {};
    for (const item of order.items) {
      const remaining = itemRemainingRefundable(order, item);
      next[item.id] = {
    selected: remaining > 0 || itemCreditToRestore(order, item) > 0,
        amountText: (remaining / 100).toFixed(2),
        amountCents: remaining,
      };
    }
    setRows(next);
  };

  return (
    <Dialog
      open={!!order}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Refund to store credit</DialogTitle>
          <DialogDescription>
            Pick the courses to refund and the credit amount for each. No money
            leaves the payment gateway — the student receives store credit only.
          </DialogDescription>
        </DialogHeader>

        {order && (
          <div className="space-y-4">
            {order.partnerCampaignCode && (
              <p className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
                This order used partner campaign code <span className="font-mono font-medium">{order.partnerCampaignCode}</span>
                {" "}— refunding it will proportionally reverse that partner&apos;s commission.
              </p>
            )}
            <div className="flex items-center justify-between text-sm">
              <div className="text-muted-foreground">
                Refundable: {formatMoney(orderRemaining / 100, order.currency)}{" "}
                <span className="text-xs">
                  (of {formatMoney(orderPool / 100, order.currency)})
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={fillMax}
                disabled={submitting || (orderRemaining === 0 && !order.items.some((item) => itemCreditToRestore(order, item) > 0))}
              >
                Refund all remaining
              </Button>
            </div>

            <div className="space-y-2 rounded-md border">
              {order.items.map((item) => {
                const row = rows[item.id];
                const remaining = itemRemainingRefundable(order, item);
                const alreadyRefunded = item.refundedCents;
                const disabled = remaining === 0 && itemCreditToRestore(order, item) === 0;
                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-2 border-b p-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-start gap-3">
                      <Checkbox
                        checked={!disabled && !!row?.selected}
                        onCheckedChange={() => toggle(item.id)}
                        disabled={disabled || submitting}
                        aria-label={`Include ${item.title}`}
                      />
                      <div>
                        <div className="text-sm font-medium">{item.title}</div>
                        <div className="text-xs text-muted-foreground">
                          Price {formatMoney(item.priceCents / 100, order.currency)}
                          {" · After discount "}{formatMoney((item.netPriceCents ??
                            (order.items.length === 1 ? item.priceCents - order.discountCents : item.priceCents)) / 100, order.currency)}
                          {(item.creditPriceCents ?? (order.items.length === 1 ? order.creditAppliedCents : 0)) > 0 &&
                            ` · Includes ${formatMoney((item.creditPriceCents ?? order.creditAppliedCents) / 100, order.currency)} original store credit`}
                          {alreadyRefunded > 0 &&
                            ` · Refunded ${formatMoney(alreadyRefunded / 100, order.currency)}`}
                          {disabled && " · fully refunded"}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 sm:justify-end">
                      <span className="text-xs text-muted-foreground">{order.currency}</span>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={remaining / 100}
                        step="0.01"
                        value={row ? row.amountText : (remaining / 100).toFixed(2)}
                        onChange={(e) =>
                          setAmount(item.id, e.target.value, remaining)
                        }
                        disabled={disabled || remaining === 0 || !row?.selected || submitting}
                        className="h-8 w-24 text-right"
                      />
                      <span className="text-xs text-muted-foreground">
                        / {formatMoney(remaining / 100, order.currency)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-md bg-muted/50 p-3">
              {invalidAmount && (
                <p className="mb-2 text-xs text-destructive">
                  Enter a valid amount within each course&apos;s remaining cash refund, using at most two decimal places.
                </p>
              )}
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium">Total store credit</span>
                <span className="text-lg font-bold">
                  {creditLabel(totalCents + creditRestoredCents, order.currency)}
                </span>
              </div>
              {isFullRemainder ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Fully-refunded courses will lose access.
                </p>
              ) : totalCents > 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Partial per-item refunds keep the student's course access.
                </p>
              ) : null}
              {creditRestoredCents > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Includes {creditLabel(creditRestoredCents, order.currency)} of original store credit restored when a course is fully refunded.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="refund-comment" className="mb-2 block text-sm font-medium">
                Reason (visible in credit history)
              </label>
              <Textarea
                id="refund-comment"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Why is credit being issued?"
                rows={3}
                maxLength={500}
                disabled={submitting}
              />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Minimum 3 characters.</span>
                <span>{comment.trim().length}/500</span>
              </div>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            disabled={!canSubmit}
            onClick={() => {
              if (!order) return;
              const items = order.items
                .map((item) => {
                  const row = rows[item.id];
                  if (!row?.selected || (row.amountCents <= 0 && itemCreditToRestore(order, item) <= 0)) return null;
                  return { orderItemId: item.id, amountCents: row.amountCents };
                })
                .filter((x): x is { orderItemId: string; amountCents: number } => x !== null);
              onSubmit(items, comment.trim());
            }}
          >
            {submitting
              ? "Issuing…"
              : `Grant ${creditLabel(totalCents + creditRestoredCents, order?.currency ?? BASE_CURRENCY)} credit`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CopyOrderId({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      toast.success("Order ID copied");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Failed to copy");
    }
  };

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={onCopy}
            aria-label="Copy order ID"
            className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          />
        }
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-success" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </TooltipTrigger>
      <TooltipContent>{copied ? "Copied" : "Copy ID"}</TooltipContent>
    </Tooltip>
  );
}
