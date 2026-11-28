"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useStore } from "@/lib/context/store";
import { useCatalog, useFeaturedCoupon } from "@/lib/api/hooks";
import { api } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { formatLocal } from "@/lib/pricing";
import { formatUsd } from "@/lib/format";
import { CourseArt } from "@/components/shared/course-art";
import { Stars } from "@/components/shared/stars";
import { BestsellerBadge } from "@/components/shared/bestseller-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Trash2, Tag, ShoppingCart, ArrowRight, Check, Wallet, Loader2 } from "lucide-react";
import { toast } from "sonner";

export default function CartPage() {
  const { cart, removeFromCart, region, regionCode, code, setCode, mounted } =
    useStore();
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const [codeInput, setCodeInput] = useState("");
  const [applying, setApplying] = useState(false);
  const applyingRef = useRef(false);
  const [applyCredit, setApplyCredit] = useState(false);
  const [openingCheckout, startCheckoutTransition] = useTransition();

  // Show the "Payment canceled" toast at most once per page load, and strip
  // `?canceled=` from the URL synchronously so a browser refresh doesn't
  // re-trigger the toast. `router.replace` alone is async — a refresh (or
  // Strict Mode's double-invoke in dev) can fire the toast a second time
  // before the URL update commits, which the user observes as the toast
  // re-appearing on every refresh.
  const canceledToastFiredRef = useRef(false);
  useEffect(() => {
    if (canceledToastFiredRef.current) return;
    const canceledOrder = searchParams.get("canceled");
    if (!canceledOrder) return;
    canceledToastFiredRef.current = true;

    // The provider has already created a server-side order by this point.
    // Reconcile its status before the student can return to Billing so an
    // abandoned checkout is never left showing as an active Pending purchase.
    void api.cancelOrder(canceledOrder).catch(() => undefined).finally(() => {
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    });

    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("canceled");
      window.history.replaceState(null, "", url.pathname + (url.search ? url.search : ""));
    }

    toast.error("Payment canceled", {
      description: "Your order was not completed. You can try again anytime.",
    });
  }, [queryClient, searchParams]);

  const { data: catalog } = useCatalog();
  const items = useMemo(
    () =>
      cart
        ?.map((id) => catalog?.items?.find((c) => c.id === id))
        .filter(Boolean) as NonNullable<typeof catalog>["items"],
    [cart, catalog],
  );

  const { data: featured } = useFeaturedCoupon();

  // Server-authoritative pricing: regional adjustment + code (coupon or
  // campaign, the server tells them apart) + credit.
  const { data: quote } = useQuery({
    queryKey: ["quote", cart.join(","), code ?? "", regionCode, applyCredit],
    queryFn: () =>
      api.quote({
        courseIds: cart,
        code: code ?? undefined,
        regionCode,
        applyCredit,
      }),
    enabled: mounted && cart.length > 0,
  });

  const lineUsd = (courseId: string) => {
    const line = quote?.lines.find((l) => l.courseId === courseId);
    if (line) return line.priceCents / 100;
    const c = items?.find((i) => i.id === courseId);
    return c ? c.basePriceCents / 100 : 0;
  };
  const fallbackSubtotalCents = items?.reduce((sum, c) => sum + c.basePriceCents, 0) ?? 0;
  const subtotalCents = quote?.subtotalCents ?? fallbackSubtotalCents;
  const discountCents = quote?.discountCents ?? 0;
  const creditAppliedCents = quote?.creditAppliedCents ?? 0;
  const availableCreditCents = quote?.availableCreditCents ?? 0;
  const totalCents = quote?.totalCents ?? Math.max(0, subtotalCents - discountCents - creditAppliedCents);
  const subtotal = subtotalCents / 100;
  const discount = discountCents / 100;
  const creditApplied = creditAppliedCents / 100;
  const total = totalCents / 100;
  const originalTotal = items?.reduce(
    (sum, c) => sum + (c.originalPriceCents ?? c.basePriceCents) / 100,
    0,
  ) ?? 0;

  async function apply() {
    if (applyingRef.current || !codeInput.trim() || cart.length === 0) return;
    const candidate = codeInput.trim().toUpperCase();
    if (candidate.length > 40) {
      toast.error("Codes can contain at most 40 characters.");
      return;
    }
    applyingRef.current = true;
    setApplying(true);
    const feedbackId = toast.loading("Checking code…");
    try {
      const { exists } = await api.checkCode(candidate);
      if (!exists) {
        toast.error("Code not found. Check the spelling and try again.", { id: feedbackId });
        return;
      }
      const res = await api.quote({
        courseIds: cart,
        code: candidate,
        regionCode,
        applyCredit,
      });
      if (res.appliedCode?.valid) {
        setCode(res.appliedCode.code);
        setCodeInput("");
        const label = res.appliedCode.type === "CAMPAIGN" ? "Referral code" : "Coupon";
        toast.success(`${label} applied: ${res.appliedCode.code}`, {
          id: feedbackId,
          description: res.appliedCode.message,
        });
      } else {
        toast.error(res.appliedCode?.message ?? "This code can't be applied", { id: feedbackId });
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err), { id: feedbackId });
    } finally {
      applyingRef.current = false;
      setApplying(false);
    }
  }

  if (!mounted) return <div className="mx-auto max-w-7xl px-4 py-16" />;

  if (cart.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-24 text-center">
        <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-muted">
          <ShoppingCart className="h-8 w-8 text-muted-foreground" />
        </div>
        <h1 className="text-2xl font-bold">Your cart is empty</h1>
        <p className="mt-2 text-muted-foreground">Browse our catalog and find your next skill.</p>
        <Button className="mt-6" render={<Link href="/courses" />}>
          Explore courses <ArrowRight />
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl px-3 py-8 sm:px-4 sm:py-10">
      <h1 className="mb-1 text-3xl font-bold tracking-tight">Shopping cart</h1>
      <p className="mb-8 text-muted-foreground">{items.length} course{items.length !== 1 && "s"} in your cart</p>

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8">
        <div className="min-w-0 space-y-4">
          {items?.map((c) => {
            const price = lineUsd(c.id);
            const original = c.originalPriceCents ? c.originalPriceCents / 100 : undefined;
            const ineligible =
              quote?.appliedCode?.valid &&
              quote.appliedCode.type === "CAMPAIGN" &&
              quote.appliedCode.scope === "SPECIFIC" &&
              !quote.appliedCode.eligibleCourseIds.includes(c.id);
            return (
              <Card key={c.id} className="min-w-0 p-0">
                <CardContent className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] gap-3 p-3 sm:grid-cols-[8rem_minmax(0,1fr)_auto] sm:gap-4 sm:p-4">
                  <CourseArt seed={c.thumbnail} title={c.title} className="h-18 w-18 rounded-lg sm:h-20 sm:w-32" iconSize={28} />
                  <div className="flex min-w-0 flex-col">
                    <Link href={`/courses/${c.slug}`} className="break-words font-semibold leading-snug hover:text-primary">
                      {c.title}
                    </Link>
                    <p className="break-words text-xs text-muted-foreground">{c.instructor.name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                      <Stars rating={c.ratingAvg} size={12} showValue />
                      {c.bestseller && <BestsellerBadge />}
                    </div>
                    {ineligible && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Not eligible for this code
                      </p>
                    )}
                    <button
                      onClick={() => { removeFromCart(c.id); toast("Removed from cart"); }}
                      className="mt-2 inline-flex w-fit items-center gap-1 text-xs text-destructive hover:underline"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </button>
                  </div>
                  <div className="col-span-2 flex min-w-0 flex-wrap items-baseline justify-end gap-x-2 border-t border-border pt-2 text-right sm:col-auto sm:block sm:border-0 sm:pt-0">
                    <div className="font-bold">
                      {mounted && region.code !== "US" ? formatLocal(price, region) : formatUsd(price)}
                    </div>
                    {original && original > price && (
                      <div className="text-xs text-muted-foreground line-through">
                        {mounted && region.code !== "US" ? formatLocal(original, region) : formatUsd(original)}
                      </div>
                    )}
                    {mounted && region.code !== "US" && (
                      <div className="text-[11px] text-muted-foreground">Charged {formatUsd(price)}</div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>

        {/* Summary */}
        <div className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:self-start">
          <Card className="min-w-0">
            <CardContent className="min-w-0 space-y-4 pt-6">
              <p className="rounded-md bg-muted/60 p-2 text-xs text-muted-foreground">
                {region.multiplier < 1
                  ? `Regional pricing applied — ${Math.round((1 - region.multiplier) * 100)}% off for ${region.country}.`
                  : `Standard global pricing applied for ${region.country}.`}
              </p>

              <Separator />

              <div id="coupon" className="scroll-mt-24 space-y-2">
              {code ? (
                <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-success/30 bg-success/10 p-2.5 text-sm">
                  <span className="flex min-w-0 items-center gap-1.5 font-medium text-success">
                    <Check className="h-4 w-4 shrink-0" /> <span className="truncate">{code}</span>
                  </span>
                  <button onClick={() => setCode(null)} className="shrink-0 text-xs text-muted-foreground hover:text-foreground">
                    Remove
                  </button>
                </div>
              ) : (
                <div className="flex min-w-0 gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Tag className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={codeInput}
                      onChange={(e) => setCodeInput(e.target.value)}
                      placeholder="Discount or referral code"
                      className="w-full min-w-0 pl-8 uppercase"
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void apply(); } }}
                    />
                  </div>
                  <Button variant="outline" className="shrink-0" onClick={apply} disabled={applying}>
                    {applying ? <><Loader2 className="animate-spin" /> Checking…</> : "Apply"}
                  </Button>
                </div>
              )}
              {/* The suggestion is whatever the admin has featured right now —
                  it used to be two hardcoded codes that may not exist. */}
              {featured && !code && (
                <p className="break-all text-xs text-muted-foreground">
                  Try{" "}
                  <button
                    onClick={() => setCodeInput(featured.code)}
                    className="font-mono font-medium text-primary"
                  >
                    {featured.code}
                  </button>
                </p>
              )}

              </div>

              <Separator />

              {availableCreditCents > 0 && (
                <label className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-2.5 text-sm hover:bg-muted/40">
                  <input
                    type="checkbox"
                    checked={applyCredit}
                    onChange={(e) => setApplyCredit(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-primary"
                  />
                  <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Wallet className="h-4 w-4 shrink-0 text-primary" />
                      Use store credit
                    </span>
                    <span className="font-medium">
                      {formatUsd(availableCreditCents / 100)} available
                    </span>
                  </span>
                </label>
              )}

              <div className="space-y-1.5 text-sm">
                <Row
                  label="Original price"
                  value={mounted && region.code !== "US" ? formatLocal(originalTotal, region) : formatUsd(originalTotal)}
                  muted
                  strike
                />
                <Row
                  label="Subtotal"
                  value={mounted && region.code !== "US" ? formatLocal(subtotal, region) : formatUsd(subtotal)}
                />
                {discount > 0 && (
                  <Row
                    label="Discount"
                    value={`-${mounted && region.code !== "US" ? formatLocal(discount, region) : formatUsd(discount)}`}
                    success
                  />
                )}
                {creditApplied > 0 && (
                  <Row
                    label="Store credit"
                    value={`-${mounted && region.code !== "US" ? formatLocal(creditApplied, region) : formatUsd(creditApplied)}`}
                    success
                  />
                )}
                <Separator className="my-2" />
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-lg font-bold">
                  <span>Total</span>
                  <span>{mounted && region.code !== "US" ? formatLocal(total, region) : formatUsd(total)}</span>
                </div>
                {mounted && region.code !== "US" && (
                  <div className="text-right text-xs text-muted-foreground">Charged {formatUsd(total)}</div>
                )}
              </div>

              <Button className="w-full" size="lg" disabled={openingCheckout} aria-busy={openingCheckout} onClick={() => startCheckoutTransition(() => router.push("/checkout"))}>
                {openingCheckout ? <><Loader2 className="animate-spin" /> Opening checkout…</> : <>Checkout <ArrowRight /></>}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, muted, strike, success }: { label: string; value: string; muted?: boolean; strike?: boolean; success?: boolean }) {
  return (
    <div className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2 ${muted ? "text-muted-foreground" : ""} ${success ? "text-success" : ""}`}>
      <span className="min-w-0 break-words">{label}</span>
      <span className={`text-right ${strike ? "line-through" : ""}`}>{value}</span>
    </div>
  );
}
