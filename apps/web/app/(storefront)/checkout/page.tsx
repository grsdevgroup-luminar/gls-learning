"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { BASE_CURRENCY, MAX_PAGE_SIZE } from "@grslearning/shared";
import { useStore } from "@/lib/context/store";
import { api } from "@/lib/api/endpoints";
import { ApiError, getApiErrorMessage } from "@/lib/api/errors";
import { useSession } from "@/lib/api/session";
import { qk } from "@/lib/api/query-keys";
import { formatLocal, formatRateDate, regionalAud } from "@/lib/pricing";
import { formatMoney } from "@/lib/format";
import { toast } from "sonner";
import { CourseArt } from "@/components/shared/course-art";
import { Reveal, Stagger, StaggerItem, Magnetic } from "@/components/shared/motion";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import {
  Lock, CreditCard, ShieldCheck, Check, Loader2, Globe2, ShoppingCart,
  ChevronRight, BadgeCheck, Infinity as InfinityIcon, Award, ArrowLeft,
  Wallet,
} from "lucide-react";
import { StripeIcon, PaypalIcon } from "@/components/shared/payment-icons";
import { CheckoutSkeleton } from "@/components/shared/loading-skeletons";

const methods = [
  { id: "stripe", label: "Credit / debit card", sub: "Visa, Mastercard, Amex", icon: StripeIcon },
  { id: "paypal", label: "PayPal", sub: "Pay with your PayPal balance", icon: PaypalIcon },
  { id: "sslcommerz", label: "SSLCommerz", sub: "bKash, Nagad, cards, mobile banking", icon: CreditCard },
];

// The API bounds each provider call at 15s, and a session request can make a
// few of them (reconcile pending orders, then open the new session). Past this
// the request is treated as lost so the Pay button never spins indefinitely.
const CHECKOUT_TIMEOUT_MS = 60_000;

const perks = [
  { icon: InfinityIcon, label: "Lifetime access on any device" },
  { icon: Award, label: "Certificate of completion" },
  { icon: ShieldCheck, label: "30-day money-back guarantee" },
];

function gatewayToMethod(gateway: string): string {
  if (gateway === "PAYPAL") return "paypal";
  if (gateway === "SSLCOMMERZ") return "sslcommerz";
  return "stripe";
}

export default function CheckoutPage() {
  const { cart, cartLoading, region, display, code, clearCart, mounted } = useStore();
  const { user, isLoading: sessionLoading } = useSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const resumeOrderId = searchParams.get("order");
  const [method, setMethod] = useState("stripe");
  const [processing, setProcessing] = useState(false);
  const [applyCredit, setApplyCredit] = useState(false);
  // Bumped when the server rejects a stale total (409) so the retry gets a
  // fresh Idempotency-Key instead of replaying the rejected attempt.
  const [attempt, setAttempt] = useState(0);
  // Guards against duplicate submissions from StrictMode double-invoke, rapid
  // clicks that outrun `processing` state flips, and unmount/remount races.
  const inFlightRef = useRef<string | null>(null);

  // Hitting Back from the gateway restores this page from the bfcache with
  // `processing` still true and the in-flight lock held, leaving a dead
  // "Processing…" button. Reset both so the buyer can pay again.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      inFlightRef.current = null;
      setProcessing(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const { data: resumeOrder, isLoading: resumeOrderLoading } = useQuery({
    queryKey: qk.myOrder(resumeOrderId ?? ""),
    queryFn: () => api.myOrder(resumeOrderId as string),
    enabled: mounted && !!user && !!resumeOrderId,
  });
  const isResumeCheckout = !!resumeOrderId && resumeOrder?.status === "PENDING";

  useEffect(() => {
    if (!resumeOrder || resumeOrder.status !== "PENDING") return;
    setMethod(gatewayToMethod(resumeOrder.gateway));
  }, [resumeOrder]);

  useEffect(() => {
    if (!resumeOrderId || !mounted || sessionLoading || user) return;
    router.replace(`/login?next=${encodeURIComponent(`/checkout?order=${resumeOrderId}`)}`);
  }, [resumeOrderId, mounted, sessionLoading, user, router]);

  const { data: catalog } = useQuery({
    queryKey: ["store", "courses"],
    queryFn: () => api.courses({ pageSize: MAX_PAGE_SIZE }),
    staleTime: 60_000,
  });
  const { data: gatewayAvailability, isLoading: gatewaysLoading, isError: gatewaysError } = useQuery({
    queryKey: ["checkout", "payment-gateways"],
    queryFn: () => api.paymentGatewayAvailability(),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 15000,
  });
  const enabledMethods = gatewayAvailability
    ? methods.filter((m) =>
        m.id === "stripe" ? gatewayAvailability.stripeEnabled
          : m.id === "paypal" ? gatewayAvailability.paypalEnabled
            : gatewayAvailability.sslcommerzEnabled,
      )
    : [];
  const selectedMethod = enabledMethods.some((m) => m.id === method)
    ? method
    : (enabledMethods[0]?.id ?? "");
  const items = useMemo(
    () =>
      cart
        ?.map((id) => catalog?.items?.find((c) => c.id === id))
        .filter(Boolean) as NonNullable<typeof catalog>["items"],
    [cart, catalog],
  );

  // Authoritative totals come from the server quote (PPP + code + credit
  // recomputed there — availableCreditCents is also returned so we can
  // render the toggle).
  // The region is resolved server-side; region.code is only in the key so the
  // quote refetches when the pricing context changes (e.g. after login).
  const {
    data: quote,
    isFetching: quoteFetching,
    isError: quoteError,
    refetch: refetchQuote,
  } = useQuery({
    queryKey: ["quote", cart.join(","), code ?? "", region.code, applyCredit],
    queryFn: () =>
      api.quote({
        courseIds: cart,
        code: code ?? undefined,
        applyCredit,
      }),
    enabled: mounted && cart.length > 0 && !isResumeCheckout,
  });
  // Pay only against a quote loaded for exactly the current inputs.
  const quoteReady = isResumeCheckout || (!!quote && !quoteFetching);
  const lineAud = (courseId: string) => {
    const line = quote?.lines.find((l) => l.courseId === courseId);
    if (line) return line.priceCents / 100;
    const c = items?.find((i) => i.id === courseId);
    return c ? regionalAud(c.basePriceCents / 100, region) : 0;
  };
  const fallbackSubtotalCents = Math.round((items?.reduce((sum, c) => sum + lineAud(c.id), 0) ?? 0) * 100);
  const subtotalCents = isResumeCheckout
    ? resumeOrder!.subtotalCents
    : (quote?.subtotalCents ?? fallbackSubtotalCents);
  const discountCents = isResumeCheckout ? resumeOrder!.discountCents : (quote?.discountCents ?? 0);
  const creditAppliedCents = isResumeCheckout
    ? resumeOrder!.creditAppliedCents
    : (quote?.creditAppliedCents ?? 0);
  const availableCreditCents = quote?.availableCreditCents ?? 0;
  const totalCents = isResumeCheckout
    ? resumeOrder!.totalCents
    : (quote?.totalCents ?? Math.max(0, subtotalCents - discountCents - creditAppliedCents));
  const subtotal = subtotalCents / 100;
  const discount = discountCents / 100;
  // Legacy pending orders may be USD; everything new is AUD.
  const currency = isResumeCheckout ? resumeOrder!.currency : (quote?.currency ?? BASE_CURRENCY);
  const money = (amount: number) => formatMoney(amount, currency);
  const creditApplied = creditAppliedCents / 100;
  const total = totalCents / 100;

  // Stable per-attempt key: rotates whenever the cart shape or payment choice
  // changes, so a genuinely-different checkout is a new order, but a retry of
  // the same intent collapses onto the same server-side Order via the
  // Idempotency-Key header.
  const idempotencyKey = useMemo(
    () =>
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? `co_${crypto.randomUUID()}`
        : `co_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    [cart.join(","), code, selectedMethod, region.code, applyCredit, attempt],
  );

  async function pay() {
    if (!isResumeCheckout && (!selectedMethod || !quote || !quoteReady)) return;
    const checkoutPath = resumeOrderId ? `/checkout?order=${resumeOrderId}` : "/checkout";
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(checkoutPath)}`);
      return;
    }
    // Belt-and-suspenders on top of `disabled={processing}`: a rage-click
    // that fires two synchronous handlers before React commits state will be
    // deduped here before hitting the network.
    const lockKey = isResumeCheckout ? `resume_${resumeOrderId}` : idempotencyKey;
    if (inFlightRef.current === lockKey) return;
    inFlightRef.current = lockKey;
    setProcessing(true);
    try {
      const session = isResumeCheckout
        ? await api.resumeCheckout(resumeOrderId!, AbortSignal.timeout(CHECKOUT_TIMEOUT_MS))
        : await api.checkoutSession(
        {
          courseIds: cart,
          code: code ?? undefined,
          applyCredit,
          // The server rejects with 409 if this no longer matches its price.
          expectedTotalCents: quote!.totalCents,
          expectedCurrency: quote!.currency,
          gateway:
            selectedMethod === "paypal"
              ? "PAYPAL"
              : selectedMethod === "sslcommerz"
                ? "SSLCOMMERZ"
                : "STRIPE",
        },
          idempotencyKey,
          AbortSignal.timeout(CHECKOUT_TIMEOUT_MS),
        );
      // Real gateway configured → hand off to Stripe/PayPal hosted checkout.
      // Do NOT clear the cart here — payment isn't confirmed yet. If the user
      // hits Back from the gateway (or cancels), the checkout page must still
      // have the items. The server-side payment-succeeded webhook is
      // responsible for wiping the cart; the success page picks that up via
      // a cart refetch.
      if (session.redirectUrl && !session.devSimulateToken) {
        window.location.assign(session.redirectUrl);
        return;
      }
      // Dev environment without gateway credentials → simulate the payment.
      // Payment is confirmed synchronously here, so clearing the cart before
      // routing to the success page is safe.
      if (!session.devSimulateToken) {
        // No redirect URL and no dev token means the gateway session never
        // opened. Routing to the success page here would show a confirmation
        // for an order nobody paid for.
        throw new Error("Payment could not be started. Please try again.");
      }
      await api.devSimulatePayment(session.orderId);
      clearCart();
      router.push(`/checkout/success?order=${session.orderId}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast.error("Prices updated — please review", {
          description: "Your total changed since this page loaded. Check it, then pay again.",
        });
        setAttempt((n) => n + 1);
        void refetchQuote();
        inFlightRef.current = null;
        setProcessing(false);
        return;
      }
      toast.error(
        err instanceof DOMException && err.name === "TimeoutError"
          ? "The payment provider is taking too long to respond. Please try again."
          : getApiErrorMessage(err),
      );
      // Release the in-flight lock only on failure; on success we're about to
      // navigate away and re-locking would let StrictMode fire a duplicate
      // request in that tiny window.
      inFlightRef.current = null;
      setProcessing(false);
    }
  }

  // Blank shell while:
  //  1. the client hasn't hydrated yet (`!mounted`), or
  //  2. the authoritative server cart for an authenticated user is still in
  //     flight — otherwise a full page reload triggered by returning from a
  //     cancelled gateway payment would render the empty-cart state for a
  //     frame before the server cart resolves.
  //
  // Also treat the catalog fetch as loading: `items` is derived from
  // (cart ∩ catalog), so an in-flight catalog with a populated cart would
  // also render as empty.
  if (
    !mounted
    || cartLoading
    || gatewaysLoading
    || (resumeOrderId && sessionLoading)
    || (resumeOrderId && user && resumeOrderLoading)
    || (cart.length > 0 && !catalog && !isResumeCheckout)
  ) {
    return <CheckoutSkeleton />;
  }

  if (resumeOrderId && !sessionLoading && !user) {
    return <CheckoutSkeleton />;
  }

  if (resumeOrderId && user && !resumeOrderLoading && !resumeOrder) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-24 text-center">
        <h1 className="text-2xl font-bold">Order not found</h1>
        <p className="mt-2 text-muted-foreground">This payment link is invalid or no longer available.</p>
        <Button className="mt-6" render={<Link href="/courses" />}>Browse courses</Button>
      </div>
    );
  }

  if (resumeOrderId && resumeOrder && resumeOrder.status === "PAID") {
    router.replace(`/checkout/success?order=${resumeOrderId}`);
    return <CheckoutSkeleton />;
  }

  if (resumeOrderId && resumeOrder && resumeOrder.status !== "PENDING") {
    return (
      <div className="mx-auto max-w-2xl px-4 py-24 text-center">
        <h1 className="text-2xl font-bold">This order can&apos;t be resumed</h1>
        <p className="mt-2 text-muted-foreground">
          The payment link has expired or the order was already completed.
        </p>
        <Button className="mt-6" render={<Link href="/courses" />}>Browse courses</Button>
      </div>
    );
  }

  if (!isResumeCheckout && items.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-24 text-center">
        <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-muted">
          <ShoppingCart className="h-8 w-8 text-muted-foreground" />
        </div>
        <h1 className="text-2xl font-bold">Nothing to check out</h1>
        <p className="mt-2 text-muted-foreground">Your cart is empty.</p>
        <Button className="mt-6" render={<Link href="/courses" />}>Browse courses</Button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl px-3 py-8 sm:px-4 sm:py-10">
      {/* Header: back link + step indicator */}
      <div className="mb-8 flex min-w-0 flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Link
            href={isResumeCheckout ? "/courses" : "/cart"}
            className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {isResumeCheckout ? "Back to courses" : "Back to cart"}
          </Link>
          <h1 className="text-3xl font-bold tracking-tight">
            {isResumeCheckout ? "Complete your order" : "Checkout"}
          </h1>
        </div>
        <Steps />
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-8">
        {/* Left: billing + payment */}
        <div className="min-w-0 space-y-6">
          <Reveal y={20}>
            <Card variant="elevated" className="min-w-0">
              <CardContent className="min-w-0 space-y-4 pt-6">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-3">
                    <span className="icon-tile grid size-9 place-items-center" style={{ ["--tile" as string]: "var(--tint-sky)" }}>
                      <Globe2 className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="font-semibold leading-tight">Billing currency</h2>
                      <p className="break-words text-xs text-muted-foreground">
                        Charged in Australian dollars (A$){display && ` · estimates in ${display.currency}`}
                      </p>
                    </div>
                  </div>
                </div>
                <Separator />
                <p className="text-sm text-muted-foreground">
                  {region.multiplier < 1
                    ? `Regional pricing for ${region.country} is applied. `
                    : ""}
                  Your name, email and billing
                  address are collected securely by the payment provider on the next
                  step — we never see or store them.
                </p>
              </CardContent>
            </Card>
          </Reveal>

          <Reveal y={20} delay={0.06}>
            <Card variant="elevated" className="min-w-0">
              <CardContent className="min-w-0 space-y-4 pt-6">
                <div className="flex items-center gap-3">
                  <span className="icon-tile grid size-9 place-items-center" style={{ ["--tile" as string]: "var(--tint-violet)" }}>
                    <CreditCard className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="font-semibold leading-tight">Payment method</h2>
                    <p className="text-xs text-muted-foreground">
                      {isResumeCheckout
                        ? "Continue with the payment method you started"
                        : "Choose how you'd like to pay"}
                    </p>
                  </div>
                </div>

                {enabledMethods.length > 0 ? (
                  <div className={`grid min-w-0 gap-3 ${enabledMethods.length > 1 ? "sm:grid-cols-2" : ""}`}>
                  {enabledMethods.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => !isResumeCheckout && setMethod(m.id)}
                      disabled={isResumeCheckout && method !== m.id}
                      className={`relative flex min-w-0 items-center gap-3 rounded-xl border p-3.5 pr-9 text-left transition-all duration-200 ${
                        selectedMethod === m.id
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "border-border hover:-translate-y-0.5 hover:border-primary/30 hover:bg-muted/50"
                      }`}
                    >
                      <span
                        className="icon-tile grid size-9 shrink-0 place-items-center"
                        style={{ ["--tile" as string]: selectedMethod === m.id ? "var(--primary)" : "var(--muted-foreground)" }}
                      >
                        <m.icon className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="break-words text-sm font-medium">{m.label}</div>
                        <div className="break-words text-xs text-muted-foreground">{m.sub}</div>
                      </div>
                      {selectedMethod === m.id && (
                        <span className="absolute right-3 top-3 grid size-5 animate-in place-items-center rounded-full bg-primary text-primary-foreground zoom-in-50 duration-200">
                          <Check className="size-3" />
                        </span>
                      )}
                    </button>
                  ))}
                  </div>
                ) : (
                  <div role="status" className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
                    {gatewaysError
                      ? "Payment methods could not be loaded. Refresh the page and try again."
                      : "No payment methods are currently available. Please try again later."}
                  </div>
                )}

                <div className="animate-in rounded-xl border border-primary/20 bg-primary/5 p-6 text-center text-sm font-medium text-foreground fade-in zoom-in-95 duration-200">
                  {!selectedMethod
                    ? "Payment is temporarily unavailable. Please try again later."
                    : selectedMethod === "stripe"
                      ? "You'll be redirected to Stripe's secure checkout to enter your card."
                    : selectedMethod === "sslcommerz"
                      ? "You'll be redirected to SSLCommerz to complete your purchase."
                      : "You'll be redirected to PayPal to complete your purchase."}
                </div>

                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Lock className="h-3.5 w-3.5 shrink-0" /> Card details are entered on the provider&apos;s PCI-compliant page — never on GRS Learning.
                </p>
              </CardContent>
            </Card>
          </Reveal>

          {/* Trust strip */}
          <Stagger className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-border bg-muted/30 px-5 py-4" gap={0.06}>
            {perks.map((p) => (
              <StaggerItem key={p.label} y={8} className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <p.icon className="h-4 w-4 text-primary" /> {p.label}
              </StaggerItem>
            ))}
          </Stagger>
        </div>

        {/* Right: order summary */}
        <div className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
          <Reveal y={20} delay={0.1}>
            <Card variant="elevated" className="min-w-0 overflow-visible">
              <CardContent className="min-w-0 space-y-4 pt-6">
                <div className="flex items-center justify-between">
                  <h2 className="font-semibold">Order summary</h2>
                  <Badge variant="secondary">
                    {(isResumeCheckout ? resumeOrder!.items.length : items.length)} course
                    {(isResumeCheckout ? resumeOrder!.items.length : items.length) !== 1 && "s"}
                  </Badge>
                </div>
                <div className="space-y-3">
                  {isResumeCheckout
                    ? resumeOrder!.items.map((line) => (
                        <div key={line.id} className="grid min-w-0 grid-cols-[3rem_minmax(0,1fr)] gap-2 sm:grid-cols-[4rem_minmax(0,1fr)_auto] sm:gap-3">
                          <CourseArt seed={line.courseId} title={line.title} className="h-12 w-12 rounded-md sm:w-16" iconSize={18} />
                          <div className="min-w-0 flex-1">
                            <div className="line-clamp-2 break-words text-sm font-medium">{line.title}</div>
                          </div>
                          <div className="col-span-2 justify-self-end text-sm font-semibold sm:col-auto">{money(line.priceCents / 100)}</div>
                        </div>
                      ))
                    : items?.map((c) => {
                    const ineligible =
                      quote?.appliedCode?.valid &&
                      quote.appliedCode.type === "CAMPAIGN" &&
                      quote.appliedCode.scope === "SPECIFIC" &&
                      !quote.appliedCode.eligibleCourseIds.includes(c.id);
                    return (
                      <div key={c.id} className="grid min-w-0 grid-cols-[3rem_minmax(0,1fr)] gap-2 sm:grid-cols-[4rem_minmax(0,1fr)_auto] sm:gap-3">
                        <CourseArt seed={c.thumbnail} title={c.title} className="h-12 w-12 rounded-md sm:w-16" iconSize={18} />
                        <div className="min-w-0 flex-1">
                          <div className="line-clamp-2 break-words text-sm font-medium">{c.title}</div>
                          {ineligible && (
                            <div className="text-xs text-muted-foreground">Not eligible for this code</div>
                          )}
                        </div>
                        <div className="col-span-2 justify-self-end text-right text-sm font-semibold sm:col-auto">
                          <div>{money(lineAud(c.id))}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <Separator />
                {!isResumeCheckout && availableCreditCents > 0 && (
                  <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm hover:bg-muted/40">
                    <input
                      type="checkbox"
                      checked={applyCredit}
                      onChange={(e) => setApplyCredit(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-primary"
                    />
                    <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Wallet className="h-4 w-4 shrink-0 text-primary" />
                        Apply my store credit
                      </span>
                      <span className="font-medium">
                        {money(availableCreditCents / 100)} available
                      </span>
                    </span>
                  </label>
                )}
                <div className="space-y-1.5 text-sm">
                  <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2"><span className="text-muted-foreground">Subtotal</span><span className="text-right">{money(subtotal)}</span></div>
                  {discount > 0 && (
                    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2 text-success">
                      <span className="flex min-w-0 items-center gap-1">
                        <Badge variant="secondary" className="max-w-full min-w-0 text-success"><span className="truncate">{code}</span></Badge>
                      </span>
                      <span className="text-right">-{money(discount)}</span>
                    </div>
                  )}
                  {creditApplied > 0 && (
                    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2 text-success">
                      <span className="flex min-w-0 items-center gap-1"><Wallet className="h-3.5 w-3.5 shrink-0" /> Store credit</span>
                      <span className="text-right">-{money(creditApplied)}</span>
                    </div>
                  )}
                  <Separator className="my-2" />
                  <div className="flex min-w-0 flex-wrap justify-between gap-2 text-lg font-bold"><span>Total</span><span>{money(total)} {currency}</span></div>
                  {display && quoteReady && currency === BASE_CURRENCY && (
                    <div className="space-y-0.5 text-right text-xs text-muted-foreground">
                      <div className="font-medium text-foreground/80">
                        ≈ {formatLocal(total, display, { precise: true })}
                      </div>
                      <div>
                        1 AUD = {display.fxRate.toFixed(4)} {display.currency} · rate of {formatRateDate(display.asOf)}
                      </div>
                    </div>
                  )}
                  <p className="pt-1 text-xs text-muted-foreground">
                    You&apos;ll be charged in {currency === BASE_CURRENCY ? "Australian dollars" : currency}. Your bank sets the final conversion rate and may add fees.
                  </p>
                </div>

                <Magnetic strength={0.12} className="flex w-full">
                  <Button
                    className="sheen w-full"
                    size="lg"
                    onClick={quoteError && !quoteFetching ? () => void refetchQuote() : pay}
                    disabled={processing || !selectedMethod || gatewaysLoading || gatewaysError || (!quoteReady && !(quoteError && !quoteFetching))}
                  >
                    {processing ? <><Loader2 className="animate-spin" /> Processing…</>
                      : quoteError && !quoteFetching ? <>Couldn&apos;t load price — retry</>
                      : !quoteReady ? <><Loader2 className="animate-spin" /> Updating price…</>
                      : <><Lock /> Pay {money(total)} {currency}</>}
                  </Button>
                </Magnetic>
                <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                  <BadgeCheck className="h-3.5 w-3.5 text-success" /> 30-day money-back guarantee
                </p>
              </CardContent>
            </Card>
          </Reveal>
        </div>
      </div>
    </div>
  );
}

function Steps() {
  const steps = [
    { label: "Cart", done: true },
    { label: "Checkout", done: false, active: true },
    { label: "Confirmation", done: false },
  ];
  return (
    <div className="flex max-w-full min-w-0 items-center gap-0.5 overflow-x-auto text-[11px] font-medium sm:gap-1.5 sm:text-xs">
      {steps.map((s, i) => (
        <span key={s.label} className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
          <span
            className={`flex items-center gap-1 rounded-full px-1.5 py-1 sm:gap-1.5 sm:px-2.5 ${
              s.active
                ? "bg-primary text-primary-foreground"
                : s.done
                  ? "text-success"
                  : "text-muted-foreground"
            }`}
          >
            {s.done && <Check className="size-3" />}
            {s.label}
          </span>
          {i < steps.length - 1 && <ChevronRight className="size-3.5 text-muted-foreground" />}
        </span>
      ))}
    </div>
  );
}

