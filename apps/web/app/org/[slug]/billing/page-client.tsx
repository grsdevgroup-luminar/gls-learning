"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ORG_PLAN_RENEW_WINDOW_DAYS,
  addInterval,
  renewOpensAt,
  formatPlanDate,
  type BillingInterval,
  type OrgBillingCheckoutInput,
  type OrgPlanDto,
  type OrgPlanLimitsDto,
} from "@grslearning/shared";
import { api, orgApi } from "@/lib/api/endpoints";
import { ApiError, getApiErrorMessage } from "@/lib/api/errors";
import { useSession } from "@/lib/api/session";
import { formatAud, formatMoney, formatNumber } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Meter } from "@/components/shared/meter";
import { CustomPlanRequestCard } from "../_components/custom-plan-request-card";
import { StripeIcon, PaypalIcon } from "@/components/shared/payment-icons";
import { AlertTriangle, Check, CreditCard, Loader2, Lock, Receipt } from "lucide-react";
import { toast } from "sonner";

type Gateway = OrgBillingCheckoutInput["gateway"];

const methods: { id: Gateway; name: string; label: string; sub: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "STRIPE", name: "Stripe", label: "Credit / debit card", sub: "Visa, Mastercard, Amex", icon: StripeIcon },
  { id: "PAYPAL", name: "PayPal", label: "PayPal", sub: "Pay with your PayPal balance", icon: PaypalIcon },
  { id: "SSLCOMMERZ", name: "SSLCommerz", label: "SSLCommerz", sub: "bKash, Nagad, cards, mobile banking", icon: CreditCard },
];

// Same budget as course checkout: the API may reconcile earlier pending
// orders before opening the provider session.
const CHECKOUT_TIMEOUT_MS = 60_000;
const POLL_MS = 2_000;
const MAX_POLLS = 30;

const orderStatusColors: Record<string, string> = {
  PAID: "text-success",
  PENDING: "text-warning",
  FAILED: "text-destructive",
  REFUNDED: "text-muted-foreground",
};

// Plan dates are read in the plan time zone everywhere (admin, emails, here),
// so every screen shows the same day whatever the viewer's local time.
const longDate = (iso: string) =>
  formatPlanDate(iso, "en-US", { month: "long", day: "numeric", year: "numeric" });
const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });
const gb = (bytes: number) => bytes / 1024 ** 3;
const capitalize = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

/** A plan without a yearly price is always bought monthly (and vice versa). */
const intervalFor = (p: OrgPlanDto, wanted: BillingInterval): BillingInterval =>
  (wanted === "YEARLY" && p.yearlyPriceCents != null) || !p.monthlyPriceCents ? "YEARLY" : "MONTHLY";
const priceFor = (p: OrgPlanDto, iv: BillingInterval) =>
  iv === "YEARLY" ? (p.yearlyPriceCents ?? 0) : p.monthlyPriceCents;

function features(p: OrgPlanLimitsDto): string[] {
  const capped = (n: number | null, unit: string, none: string) =>
    n == null ? none : `${formatNumber(n)} ${unit}`;
  return [
    `${formatNumber(p.seatLimit)} learner seats`,
    p.courseLimit > 0 ? `${formatNumber(p.courseLimit)} courses` : "No course authoring",
    `${formatNumber(p.courseMinutesLimit)} min of course video`,
    `${p.staffLimit} team users`,
    capped(p.storageGbLimit, "GB video storage", "Unlimited video storage"),
    capped(p.streamingGbMonthly, "GB video streaming / month", "Unlimited video streaming"),
    capped(p.uploadMinutesMonthly, "min of video uploads / month", "Unlimited video uploads"),
    "Custom certificates", // included in every plan
  ];
}

export default function OrgBilling() {
  const { slug } = useParams<{ slug: string }>();
  const base = `/org/${slug}/billing`;
  const router = useRouter();
  const searchParams = useSearchParams();
  const orderParam = searchParams.get("order");
  const canceledParam = searchParams.get("canceled");
  const qc = useQueryClient();
  const { user } = useSession();

  const [shownInterval, setShownInterval] = useState<BillingInterval>("MONTHLY");
  const [selected, setSelected] = useState<{ planId: string; interval: BillingInterval } | null>(null);
  // The owner accepts that buying ends their no-expiry plan.
  const [endsDeal, setEndsDeal] = useState(false);
  // Ticked by the buyer every time; never on by default.
  const [autoRenew, setAutoRenew] = useState(false);
  const [turningOff, setTurningOff] = useState(false);
  const [method, setMethod] = useState<Gateway>("STRIPE");
  const [processing, setProcessing] = useState(false);
  // Bumped on 409 so the next attempt gets a fresh Idempotency-Key.
  const [attempt, setAttempt] = useState(0);
  const inFlightRef = useRef<string | null>(null);
  // Order we're waiting to see PAID after returning from the gateway.
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const pollsRef = useRef(0);
  const handledParamRef = useRef<string | null>(null);

  // Back from the gateway restores this page from the bfcache with the lock
  // still held — release it so the owner can pay again.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      inFlightRef.current = null;
      setProcessing(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const { data: org } = useQuery({
    queryKey: ["org", slug],
    queryFn: () => orgApi.bySlug(slug),
    enabled: !!slug,
  });

  const { data: billing, error, dataUpdatedAt, refetch } = useQuery({
    queryKey: ["org", org?.id, "billing"],
    queryFn: () => orgApi.billing(org!.id),
    enabled: !!org?.id && !!user,
    refetchInterval: waitingFor ? POLL_MS : false,
  });

  const { data: gatewayAvailability, isLoading: gatewaysLoading, isError: gatewaysError } = useQuery({
    queryKey: ["checkout", "payment-gateways"],
    queryFn: () => api.paymentGatewayAvailability(),
    enabled: !!selected,
    staleTime: 0,
  });
  const enabledMethods = gatewayAvailability
    ? methods.filter((m) =>
        m.id === "STRIPE" ? gatewayAvailability.stripeEnabled
          : m.id === "PAYPAL" ? gatewayAvailability.paypalEnabled
            : gatewayAvailability.sslcommerzEnabled,
      )
    : [];
  const gateway = enabledMethods.some((m) => m.id === method) ? method : enabledMethods[0]?.id;

  // Prices always come from the server's latest plan list.
  const selectedPlan = selected ? billing?.plans.find((p) => p.id === selected.planId) : undefined;
  const selectedPrice = selectedPlan ? priceFor(selectedPlan, selected!.interval) : 0;

  // Renewing the same plan by hand leaves an active automatic renewal as it is.
  const keepsAutoRenew =
    !!billing?.autoRenew && selected?.planId === billing.plan.id && selected.interval === billing.autoRenew.interval;
  const canAutoRenew = gateway === "STRIPE" && !!billing?.autoRenewAvailable && !keepsAutoRenew;
  const wantsAutoRenew = canAutoRenew && autoRenew;

  const idempotencyKey = useMemo(
    () => `orgsub_${crypto.randomUUID()}`,
    // Deps are the rotation triggers: a new key per distinct checkout intent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected?.planId, selected?.interval, gateway, selectedPrice, wantsAutoRenew, attempt],
  );

  // Gateway return: settle (or cancel) exactly once, then poll for PAID.
  useEffect(() => {
    const id = orderParam ?? canceledParam;
    if (!id || handledParamRef.current === id) return;
    handledParamRef.current = id;
    if (canceledParam) {
      void api.cancelOrder(id).catch(() => undefined).finally(() => {
        toast("Payment canceled");
        router.replace(base, { scroll: false });
        void refetch();
      });
      return;
    }
    // Settle is best-effort: card payments are confirmed by the webhook anyway.
    void api.settleOrder(id).catch(() => undefined).finally(() => {
      pollsRef.current = 0;
      setWaitingFor(id);
    });
  }, [orderParam, canceledParam, base, router, refetch]);

  useEffect(() => {
    if (!waitingFor || !billing) return;
    const finish = () => {
      setWaitingFor(null);
      router.replace(base, { scroll: false });
    };
    const order = billing.orders.find((o) => o.id === waitingFor);
    if (order?.status === "PAID") {
      toast.success(`Payment received — you're on the ${order.planName} plan`);
      void qc.invalidateQueries({ queryKey: ["org"] });
      router.refresh(); // nav items depend on the plan's features
      finish();
    } else if (order && order.status !== "PENDING") {
      toast.error("The payment was not completed.");
      finish();
    } else if (++pollsRef.current > MAX_POLLS) {
      toast("Your payment is still being confirmed. Your plan will update once it clears.");
      finish();
    }
    // dataUpdatedAt ticks on every poll even when the data is unchanged.
  }, [waitingFor, billing, dataUpdatedAt, base, router, qc]);

  async function pay() {
    if (!org || !selected || !selectedPlan || !gateway) return;
    if (inFlightRef.current === idempotencyKey) return;
    inFlightRef.current = idempotencyKey;
    setProcessing(true);
    try {
      const session = await orgApi.billingCheckout(
        org.id,
        {
          planId: selectedPlan.id,
          interval: selected.interval,
          gateway,
          // The server refuses (409) if this no longer matches its price.
          expectedTotalCents: selectedPrice,
          ...(endsDeal ? { endNoExpiryPlan: true } : {}),
          ...(wantsAutoRenew ? { autoRenew: true } : {}),
        },
        idempotencyKey,
        AbortSignal.timeout(CHECKOUT_TIMEOUT_MS),
      );
      if (session.redirectUrl && !session.devSimulateToken) {
        window.location.assign(session.redirectUrl);
        return;
      }
      if (!session.devSimulateToken) {
        throw new Error("Payment could not be started. Please try again.");
      }
      await api.devSimulatePayment(session.orderId);
      setSelected(null);
      pollsRef.current = 0;
      setWaitingFor(session.orderId);
      inFlightRef.current = null;
      setProcessing(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // 409 covers a changed price AND "a previous payment just completed" —
        // show the server's reason and close the dialog so nobody pays twice
        // by reflex; the refreshed page shows the real state.
        toast.error(getApiErrorMessage(err));
        setSelected(null);
        setAttempt((n) => n + 1);
        void refetch();
      } else {
        toast.error(
          err instanceof DOMException && err.name === "TimeoutError"
            ? "The payment provider is taking too long to respond. Please try again."
            : getApiErrorMessage(err),
        );
      }
      inFlightRef.current = null;
      setProcessing(false);
    }
  }

  async function turnOffAutoRenew() {
    if (!org || turningOff) return;
    setTurningOff(true);
    try {
      await orgApi.turnOffAutoRenew(org.id);
      toast.success("Automatic renewal is off");
      await refetch();
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setTurningOff(false);
    }
  }

  if (!org) return null;

  if (error) {
    return <div className="p-6 text-sm text-destructive md:p-8">{getApiErrorMessage(error)}</div>;
  }
  if (!billing) {
    return <div className="m-6 h-40 animate-pulse rounded-xl bg-muted md:m-8" />;
  }

  const { plan, limits, usage } = billing;
  const usageRows = [
    { label: "Learner seats", used: usage.seats, limit: limits.seatLimit, unit: "" },
    { label: "Courses", used: usage.courses, limit: limits.courseLimit, unit: "" },
    { label: "Course video", used: usage.courseMinutes, limit: limits.courseMinutesLimit, unit: "min" },
    { label: "Team users", used: usage.staff, limit: limits.staffLimit, unit: "" },
    { label: "Video storage", used: gb(usage.storageBytes), limit: limits.storageGbLimit, unit: "GB" },
    { label: "Video streaming this month", used: gb(usage.streamingBytes), limit: limits.streamingGbMonthly, unit: "GB" },
    { label: "Video uploads this month", used: usage.uploadMinutesThisMonth, limit: limits.uploadMinutesMonthly, unit: "min" },
  ];
  const hasYearly = billing.plans.some((p) => p.yearlyPriceCents != null);
  // While the plan has fewer seats than the org asked for, point at the
  // smallest plan that covers the request.
  const wantedSeats = billing.requestedSeats;
  const suggestedPlanId =
    wantedSeats != null && wantedSeats > limits.seatLimit
      ? [...billing.plans]
          .filter((p) => p.seatLimit >= wantedSeats && p.id !== plan.id)
          .sort((a, b) => a.seatLimit - b.seatLimit || a.monthlyPriceCents - b.monthlyPriceCents)[0]?.id
      : undefined;
  // A paid plan without an end date: a deal set up by GRS Learning.
  const noExpiry = !plan.isFree && !billing.periodEnd;
  const periodFuture = !!billing.periodEnd && new Date(billing.periodEnd) > new Date();
  // Renewing opens in the last 30 days of a paid period (the server enforces it).
  const renewFrom = billing.periodEnd && periodFuture ? renewOpensAt(billing.periodEnd) : null;
  const renewOpen = !renewFrom || renewFrom <= new Date();

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Billing</h1>
        <p className="text-muted-foreground">Your plan, usage and payments.</p>
      </div>

      {waitingFor && (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
          <Loader2 className="size-4 animate-spin" /> Confirming your payment…
        </div>
      )}

      {billing.inGrace && billing.periodEnd && billing.graceEndsAt && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          <span>
            {billing.autoRenew && !billing.autoRenew.paused ? (
              <>
                Your plan ended on {longDate(billing.periodEnd)} and its automatic renewal hasn&apos;t gone through yet.
                We&apos;ll keep trying the saved card, or you can renew now. Your limits stay until{" "}
                {longDate(billing.graceEndsAt)}.
              </>
            ) : (
              <>
                Your plan ended on {longDate(billing.periodEnd)}. Renew by {longDate(billing.graceEndsAt)} to keep
                your limits. Everything keeps working until then; after that you move to the Free plan.
              </>
            )}
          </span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-base">
              <span>Current plan</span>
              {billing.interval && <Badge variant="outline">{capitalize(billing.interval)}</Badge>}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="font-heading text-2xl font-bold">{plan.name}</p>
            {plan.description && <p className="text-sm text-muted-foreground">{plan.description}</p>}
            <p className="text-sm text-muted-foreground">
              {billing.periodEnd
                ? `${periodFuture ? "Current period ends on" : "Ended on"} ${longDate(billing.periodEnd)}`
                : "No expiry"}
              {renewFrom && !renewOpen &&
                !billing.autoRenew &&
                `. You can renew from ${longDate(renewFrom.toISOString())}, ${ORG_PLAN_RENEW_WINDOW_DAYS} days before it ends.`}
            </p>
            {billing.autoRenew && (
              <div className="space-y-2 rounded-lg bg-muted p-3 text-sm">
                <p className="font-medium">
                  {billing.autoRenew.paused ? "Automatic renewal is paused" : "Renews automatically"}
                </p>
                <p className="text-muted-foreground">
                  {billing.autoRenew.paused
                    ? "GRS Learning has paused automatic payments, so please renew by hand for now."
                    : `${formatAud(billing.autoRenew.amountCents / 100)} every ${billing.autoRenew.interval === "YEARLY" ? "year" : "month"}, ${
                        periodFuture ? `next on ${longDate(billing.autoRenew.nextChargeAt)}` : "due now"
                      }, charged to ${billing.autoRenew.cardholderName}'s card (${billing.autoRenew.cardLabel}).`}
                </p>
                <Button size="sm" variant="outline" onClick={turnOffAutoRenew} disabled={turningOff}>
                  {turningOff && <Loader2 className="animate-spin" />} Turn off automatic renewal
                </Button>
                <p className="text-xs text-muted-foreground">
                  This removes the saved card. To turn it on again, tick the box the next time you pay by card.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Usage</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {usageRows.map((r) => {
              const pct = r.limit == null ? 0 : r.limit > 0 ? (r.used / r.limit) * 100 : r.used > 0 ? 100 : 0;
              const unit = r.unit ? ` ${r.unit}` : "";
              return (
                <div key={r.label} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">{r.label}</span>
                    <span className="font-medium">
                      {num(r.used)}{unit} of {r.limit == null ? "Unlimited" : `${num(r.limit)}${unit}`}
                    </span>
                  </div>
                  <Meter value={pct} barClassName={pct >= 100 ? "bg-destructive" : undefined} />
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      <section id="plans" className="scroll-mt-20 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Plans</h2>
            {wantedSeats != null && wantedSeats > limits.seatLimit && (
              <p className="text-sm text-muted-foreground">
                Your organization requested {wantedSeats.toLocaleString("en-US")} seats.
                {suggestedPlanId ? " The recommended plan covers them." : " No standard plan covers that — request a custom plan below."}
              </p>
            )}
          </div>
          {hasYearly && (
            <div className="flex gap-2">
              <Button size="sm" variant={shownInterval === "MONTHLY" ? "default" : "outline"} onClick={() => setShownInterval("MONTHLY")}>
                Monthly
              </Button>
              <Button size="sm" variant={shownInterval === "YEARLY" ? "default" : "outline"} onClick={() => setShownInterval("YEARLY")}>
                Yearly
              </Button>
            </div>
          )}
        </div>
        {billing.plans.length === 0 ? (
          <p className="text-sm text-muted-foreground">No plans are available right now.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {billing.plans.map((p) => {
              const iv = intervalFor(p, shownInterval);
              const current = p.id === plan.id;
              const suggested = p.id === suggestedPlanId;
              const savePct =
                iv === "YEARLY" && p.monthlyPriceCents > 0
                  ? Math.round((1 - priceFor(p, iv) / (12 * p.monthlyPriceCents)) * 100)
                  : 0;
              return (
                <Card key={p.id} variant="elevated" className={current || suggested ? "ring-2 ring-primary" : undefined}>
                  <CardContent className="flex h-full flex-col gap-4 pt-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-heading text-lg font-semibold">{p.name}</span>
                      {current && <Badge>Current plan</Badge>}
                      {suggested && <Badge>Recommended</Badge>}
                    </div>
                    <div>
                      <span className="text-2xl font-bold">{formatAud(priceFor(p, iv) / 100)}</span>
                      <span className="text-sm text-muted-foreground"> / {iv === "YEARLY" ? "year" : "month"}</span>
                      {savePct > 0 && <Badge variant="secondary" className="ml-2 text-success">Save {savePct}%</Badge>}
                    </div>
                    {p.description && <p className="text-sm text-muted-foreground">{p.description}</p>}
                    <ul className="flex-1 space-y-1.5 text-sm">
                      {features(p).map((f) => (
                        <li key={f} className="flex items-start gap-2">
                          <Check className="mt-0.5 size-4 shrink-0 text-primary" /> {f}
                        </li>
                      ))}
                    </ul>
                    <Button
                      variant={current || (suggestedPlanId && !suggested) ? "outline" : "default"}
                      disabled={processing || !!waitingFor || (current && (noExpiry || !renewOpen))}
                      onClick={() => {
                        setEndsDeal(false);
                        setAutoRenew(false);
                        setSelected({ planId: p.id, interval: iv });
                      }}
                    >
                      {current
                        ? noExpiry
                          ? "No renewal needed"
                          : renewOpen
                            ? "Renew"
                            : `Renew from ${longDate(renewFrom!.toISOString())}`
                        : "Choose"}
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <CustomPlanRequestCard
        orgId={org.id}
        builder={billing.builder}
        limits={limits}
        requestedSeats={billing.requestedSeats}
        request={billing.customPlanRequest}
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Receipt className="h-4 w-4" /> Payment history
          </CardTitle>
        </CardHeader>
        <CardContent>
          {billing.orders.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payments yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead>Billing</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {billing.orders.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell>{new Date(o.paidAt ?? o.createdAt).toLocaleDateString()}</TableCell>
                    <TableCell>{o.planName}</TableCell>
                    <TableCell>{o.interval ? capitalize(o.interval) : "—"}</TableCell>
                    <TableCell>{formatMoney(o.totalCents / 100, o.currency)}</TableCell>
                    <TableCell>{methods.find((m) => m.id === o.gateway)?.name ?? o.gateway}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={orderStatusColors[o.status]}>
                        {capitalize(o.status)}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!selected} onOpenChange={(open) => !open && !processing && setSelected(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {selectedPlan?.id === plan.id ? "Renew" : "Switch to"} {selectedPlan?.name ?? "plan"}
            </DialogTitle>
            {selectedPlan && (
              <DialogDescription>
                {formatAud(selectedPrice / 100)} for one {selected!.interval === "YEARLY" ? "year" : "month"}, charged in
                Australian dollars.{" "}
                {keepsAutoRenew
                  ? "Your automatic renewal stays on."
                  : wantsAutoRenew
                    ? "Renews automatically until you turn it off."
                    : "Nothing renews automatically."}
              </DialogDescription>
            )}
          </DialogHeader>
          {selectedPlan ? (
            <div className="space-y-4">
              {selectedPlan.id !== plan.id && !plan.isFree && periodFuture && (
                <p className="rounded-lg bg-muted p-3 text-sm">
                  Your new plan starts now; unused time on your current plan is credited as extra time.
                </p>
              )}
              {selectedPlan.id === plan.id && periodFuture && billing.periodEnd && (
                <p className="rounded-lg bg-muted p-3 text-sm">
                  You&apos;re paid until {longDate(billing.periodEnd)}. Renewing now adds one{" "}
                  {selected!.interval === "YEARLY" ? "year" : "month"}, so your plan runs until{" "}
                  <span className="font-medium">
                    {longDate(addInterval(new Date(billing.periodEnd), selected!.interval).toISOString())}
                  </span>
                  .
                </p>
              )}
              {noExpiry && (
                <div role="alert" className="space-y-3 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
                  <p>
                    Your {plan.name} plan has no end date. Buying {selectedPlan.name} ends it now, and you&apos;ll need to
                    renew every {selected!.interval === "YEARLY" ? "year" : "month"}. You can&apos;t switch back yourself.
                  </p>
                  <label className="flex items-start gap-2 font-medium">
                    <Checkbox className="mt-0.5" checked={endsDeal} onCheckedChange={(v) => setEndsDeal(v === true)} />
                    I understand my {plan.name} plan will end
                  </label>
                </div>
              )}
              {gatewaysLoading ? (
                <div className="h-16 animate-pulse rounded-xl bg-muted" />
              ) : enabledMethods.length > 0 ? (
                <div className="grid gap-2">
                  {enabledMethods.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMethod(m.id)}
                      className={`relative flex items-center gap-3 rounded-xl border p-3 pr-9 text-left transition-colors ${
                        gateway === m.id
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "border-border hover:border-primary/30 hover:bg-muted/50"
                      }`}
                    >
                      <m.icon className="size-4 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-sm font-medium">{m.label}</div>
                        <div className="text-xs text-muted-foreground">{m.sub}</div>
                      </div>
                      {gateway === m.id && (
                        <span className="absolute right-3 top-3 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground">
                          <Check className="size-3" />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <div role="status" className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
                  {gatewaysError
                    ? "Payment methods could not be loaded. Refresh the page and try again."
                    : "No payment methods are currently available. Please try again later."}
                </div>
              )}
              {canAutoRenew && (
                <label className="flex items-start gap-2 rounded-lg border p-3 text-sm">
                  <Checkbox className="mt-0.5" checked={autoRenew} onCheckedChange={(v) => setAutoRenew(v === true)} />
                  <span>
                    <span className="font-medium">Renew automatically</span>
                    <span className="block text-muted-foreground">
                      Save this card and charge {formatAud(selectedPrice / 100)} every{" "}
                      {selected!.interval === "YEARLY" ? "year" : "month"}, never more. We email you about 7 days before
                      each payment, and you can turn it off any time.
                    </span>
                  </span>
                </label>
              )}
              <Button className="w-full" size="lg" onClick={pay} disabled={processing || !gateway || (noExpiry && !endsDeal)}>
                {processing ? <><Loader2 className="animate-spin" /> Processing…</> : <><Lock /> Pay {formatAud(selectedPrice / 100)}</>}
              </Button>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Lock className="h-3.5 w-3.5 shrink-0" /> Card details are entered on the provider&apos;s secure page — never on GRS Learning.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">This plan is no longer available.</p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
