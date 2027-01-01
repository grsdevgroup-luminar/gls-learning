"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { orgApi, orgPlansAdminApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { formatAud, formatMoney } from "@/lib/format";
import { describeCustomPlanRequest, planDay, planDayEnd, type OrganizationDto } from "@grslearning/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { ReasonConfirmDialog } from "@/components/shared/reason-confirm-dialog";
import { Check, Loader2, Plus, Settings2, X } from "lucide-react";
import { toast } from "sonner";
import { PlanFormDialog } from "../plans/plan-form-dialog";
import { OverLimitWarning, overLimitMessage } from "../plans/over-limit-warning";

type SuspensionMode = NonNullable<OrganizationDto["suspensionMode"]>;

/** Platform-admin only: the org's plan (limits come from it — see Admin → Plans),
 *  an optional paid-until date for offline/custom deals, and the requested
 *  seats behind the upgrade prompt. Trial/Active follows the plan on the
 *  server; suspending and reactivating are separate actions (AccessSection).
 *  Also lists the org's plan payments with a gateway refund.
 *  With `onLinkedClose` it was opened by a link: it starts open, has no button
 *  of its own, and reports when it closes. */
export function PlanDialog({ org, onLinkedClose }: { org: OrganizationDto; onLinkedClose?: () => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(!!onLinkedClose);
  const [planId, setPlanId] = useState(org.planId);
  // The date input works in calendar days of the plan time zone.
  const savedDay = org.planPeriodEnd ? planDay(org.planPeriodEnd) : "";
  const [periodEnd, setPeriodEnd] = useState(savedDay);
  const [requestedSeats, setRequestedSeats] = useState(org.requestedSeats?.toString() ?? "");
  // Set when the chosen plan is smaller than what the org already uses.
  const [overLimit, setOverLimit] = useState<string | null>(null);

  const plansQuery = useQuery({
    queryKey: ["admin", "org-plans"],
    queryFn: orgPlansAdminApi.list,
    enabled: open,
  });
  const billingKey = ["admin", "org-billing", org.id];
  const billingQuery = useQuery({
    queryKey: billingKey,
    queryFn: () => orgPlansAdminApi.billing(org.id),
    enabled: open,
  });
  // Active public plans + this org's custom ones (+ the current plan, even if since deactivated).
  const plans = (plansQuery.data ?? []).filter(
    (p) => p.id === org.planId || (p.active && (!p.orgId || p.orgId === org.id)),
  );
  const isFree = plans.find((p) => p.id === planId)?.isFree ?? false;
  const customPlans = (plansQuery.data ?? []).filter((p) => p.orgId === org.id);
  const createCustom = (variant: "default" | "outline", label?: string) => (
    <PlanFormDialog
      forOrg={{ org, current: plansQuery.data?.find((p) => p.id === org.planId) }}
      trigger={
        <Button variant={variant} size="sm" disabled={!plansQuery.data}>
          {label ? <Check /> : <Plus />} {label ?? "Create custom plan"}
        </Button>
      }
    />
  );
  const planItems = plans.map((p) => ({ value: p.id, label: p.name }));

  const save = useMutation({
    mutationFn: async (allowOverLimit: boolean) => {
      const end = isFree || !periodEnd ? null : planDayEnd(periodEnd).toISOString();
      if (planId !== org.planId || (isFree ? "" : periodEnd) !== savedDay) {
        await orgPlansAdminApi.assign(org.id, { planId, periodEnd: end, ...(allowOverLimit ? { allowOverLimit } : {}) });
      }
      const wanted = requestedSeats.trim() ? Math.max(1, Math.floor(Number(requestedSeats))) : null;
      if (wanted !== org.requestedSeats && (wanted === null || Number.isFinite(wanted)))
        await orgApi.update(org.id, { requestedSeats: wanted });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-organizations"] });
      qc.invalidateQueries({ queryKey: ["admin", "org-plans"] });
      qc.invalidateQueries({ queryKey: billingKey });
      toast.success(`${org.name} updated`);
      setOverLimit(null);
      setOpen(false);
      onLinkedClose?.();
    },
    onError: (err) => {
      const over = overLimitMessage(err);
      if (over) setOverLimit(over);
      else toast.error(getApiErrorMessage(err));
    },
  });

  const refund = useMutation({
    mutationFn: ({ orderId, reason }: { orderId: string; reason: string }) =>
      orgPlansAdminApi.refundOrder(orderId, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-organizations"] });
      qc.invalidateQueries({ queryKey: billingKey });
      toast.success("Payment refunded");
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const orders = billingQuery.data?.orders ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setPlanId(org.planId);
          setPeriodEnd(savedDay);
          setRequestedSeats(org.requestedSeats?.toString() ?? "");
          setOverLimit(null);
        }
        setOpen(next);
        if (!next) onLinkedClose?.();
      }}
    >
      {!onLinkedClose && (
        <DialogTrigger render={<Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" />}>
          <Settings2 className="h-3 w-3" /> Plan
        </DialogTrigger>
      )}
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{org.name} — plan &amp; status</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Plan</Label>
              <Select
                items={planItems}
                value={planId}
                onValueChange={(v) => {
                  if (!v) return;
                  setPlanId(v);
                  setOverLimit(null);
                }}
              >
                <SelectTrigger className="w-full"><SelectValue placeholder={org.planName} /></SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  {plans.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}{p.orgId ? " (custom)" : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!isFree && (
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor={`paid-until-${org.id}`}>Paid until</Label>
                <Input
                  id={`paid-until-${org.id}`}
                  type="date"
                  value={periodEnd}
                  onChange={(e) => setPeriodEnd(e.target.value)}
                />
              </div>
            )}
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">
            {isFree
              ? "Free never expires."
              : "Ends at the end of this day, Sydney time. Leave the date empty for no expiry (e.g. an invoiced deal). After it passes the org keeps the plan for a short grace period, then moves to Free. Unused paid value is kept when you change the plan or date, but not with Free or no expiry."}
          </p>
          <p className="text-sm">
            <span className="font-medium">{org.usedSeats}</span> of {org.seatCount} seats in use
          </p>
          {org.customPlanRequestedAt && (
            <div className="space-y-1 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
              <p className="font-medium">
                Custom plan requested on {new Date(org.customPlanRequestedAt).toLocaleDateString()}
              </p>
              {org.customPlanRequestDetails && (
                <p className="[overflow-wrap:anywhere]">
                  {describeCustomPlanRequest(org.customPlanRequestDetails)}
                  <span className="text-muted-foreground">
                    {" "}· estimated {formatAud(org.customPlanRequestDetails.monthlyPriceCents / 100)} / month
                    {org.customPlanRequestDetails.yearlyPriceCents != null &&
                      ` or ${formatAud(org.customPlanRequestDetails.yearlyPriceCents / 100)} / year`}
                  </span>
                </p>
              )}
              {org.customPlanRequestNote && (
                <p className="whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">&ldquo;{org.customPlanRequestNote}&rdquo;</p>
              )}
              {!org.customPlanRequestDetails && !org.customPlanRequestNote && (
                <p className="text-muted-foreground">
                  {org.requestedSeats ? `Requested seats: ${org.requestedSeats.toLocaleString()}. No other details given.` : "No details given."}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {org.customPlanRequestDetails
                  ? "Approve opens the plan form filled in with these picks; adjust anything, then save. The owner is emailed and subscribes in Billing."
                  : "Set the seats, courses, storage and price. Saving closes the request and tells the owner to subscribe in Billing."}
              </p>
              <div className="flex flex-wrap gap-2 pt-2">
                {createCustom("default", org.customPlanRequestDetails ? "Approve" : undefined)}
                <DeclineRequestButton orgId={org.id} orgName={org.name} />
              </div>
            </div>
          )}
          {(customPlans.length > 0 || !org.customPlanRequestedAt) && (
            <div className="space-y-2">
              <Label className="text-xs">Custom plans</Label>
              {customPlans.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{p.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {formatAud(p.monthlyPriceCents / 100)} / month ·{" "}
                      {p.id === org.planId ? "current plan" : p.active ? "not subscribed" : "inactive"}
                    </div>
                  </div>
                  <PlanFormDialog plan={p} trigger={<Button variant="outline" size="sm" className="h-7 text-xs">Edit</Button>} />
                </div>
              ))}
              {!org.customPlanRequestedAt && createCustom("outline")}
            </div>
          )}
          <div className="space-y-1.5 border-t pt-4">
            <Label className="text-xs" htmlFor={`requested-seats-${org.id}`}>Upgrade prompt · requested seats</Label>
            <Input
              id={`requested-seats-${org.id}`}
              type="number"
              min={1}
              max={100000}
              inputMode="numeric"
              placeholder="Not set"
              value={requestedSeats}
              onChange={(e) => setRequestedSeats(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              From the application. The owner sees an upgrade prompt while their plan has fewer seats. Leave empty to hide it.
            </p>
          </div>
          {overLimit ? (
            <OverLimitWarning
              message={overLimit}
              saving={save.isPending}
              onConfirm={() => save.mutate(true)}
              onCancel={() => setOverLimit(null)}
            />
          ) : (
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button onClick={() => save.mutate(false)} disabled={save.isPending || !plansQuery.data}>
                {save.isPending && <Loader2 className="animate-spin" />}
                {save.isPending ? "Saving…" : "Save"}
              </Button>
            </div>
          )}

          <AccessSection org={org} planIsFree={plans.find((p) => p.id === org.planId)?.isFree ?? false} />

          <div className="space-y-2 border-t pt-4">
            <Label className="text-xs">Plan payments</Label>
            {billingQuery.isLoading ? (
              <p className="text-xs text-muted-foreground">Loading…</p>
            ) : orders.length === 0 ? (
              <p className="text-xs text-muted-foreground">No plan payments yet.</p>
            ) : (
              <ul className="divide-y rounded-lg border text-sm">
                {orders.map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium">
                        {o.planName}{o.interval ? ` · ${o.interval === "YEARLY" ? "yearly" : "monthly"}` : ""}
                        {o.current && <Badge variant="secondary" className="ml-2 text-[10px]">Current</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {formatMoney(o.totalCents / 100, o.currency)} · {o.gateway} · {o.status.toLowerCase()} ·{" "}
                        {new Date(o.paidAt ?? o.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                    {o.status === "PAID" && (
                      <ReasonConfirmDialog
                        trigger={<Button variant="outline" size="sm" className="h-7 text-xs">Refund</Button>}
                        title={`Refund ${formatMoney(o.totalCents / 100, o.currency)}?`}
                        description={
                          o.current
                            ? "Refunds through the payment gateway and takes back the time this payment added. If no time is left, the organization moves to Free."
                            : "Refunds through the payment gateway. This payment's time is already used up, so the plan doesn't change."
                        }
                        reasonPlaceholder="Why is this payment being refunded?"
                        confirmLabel="Refund"
                        pending={refund.isPending}
                        onConfirm={async (reason) => {
                          await refund.mutateAsync({ orderId: o.id, reason }).catch(() => undefined);
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Turns down an open custom plan request; the owner is emailed the reason. */
const STATUS_LABEL: Record<OrganizationDto["status"], string> = { TRIAL: "Trial", ACTIVE: "Active", SUSPENDED: "Suspended" };

/** Suspend (now or after a grace period) or reactivate. Trial/Active itself
 *  follows the plan, so it's shown, not chosen. Acts straight away. */
function AccessSection({ org, planIsFree }: { org: OrganizationDto; planIsFree: boolean }) {
  const qc = useQueryClient();
  const [suspending, setSuspending] = useState(false);
  const [mode, setMode] = useState<SuspensionMode>("LOCK_NOW");
  const [graceDays, setGraceDays] = useState("14");
  const suspended = org.status === "SUSPENDED";
  const days = Math.min(90, Math.max(1, parseInt(graceDays) || 14));

  const change = useMutation({
    mutationFn: () =>
      suspended
        ? orgApi.update(org.id, { status: planIsFree ? "TRIAL" : "ACTIVE" })
        : orgApi.update(org.id, { status: "SUSPENDED", suspensionMode: mode, ...(mode === "GRACE_PERIOD" ? { graceDays: days } : {}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-organizations"] });
      toast.success(suspended ? `${org.name} reactivated` : `${org.name} suspended`);
      setSuspending(false);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <div className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Label className="text-xs">Access</Label>
          <Badge variant={suspended ? "destructive" : "secondary"}>{STATUS_LABEL[org.status]}</Badge>
        </div>
        {suspended ? (
          <Button size="sm" variant="outline" onClick={() => change.mutate()} disabled={change.isPending}>
            {change.isPending && <Loader2 className="animate-spin" />} Reactivate
          </Button>
        ) : (
          !suspending && (
            <Button size="sm" variant="outline" className="text-destructive" onClick={() => setSuspending(true)}>
              Suspend organization
            </Button>
          )
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {suspended
          ? org.accessLocksAt && new Date(org.accessLocksAt) > new Date()
            ? `Access locks on ${new Date(org.accessLocksAt).toLocaleDateString()}. Reactivating returns it to ${planIsFree ? "Trial" : "Active"}.`
            : `Access is locked. Reactivating returns it to ${planIsFree ? "Trial" : "Active"}.`
          : "Trial or Active is set automatically from the plan: Free is Trial, any paid plan is Active."}
      </p>
      {suspending && (
        <div className="space-y-2 rounded-lg border border-dashed p-3">
          <Label className="text-xs">When access locks</Label>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant={mode === "LOCK_NOW" ? "default" : "outline"} className="flex-1" onClick={() => setMode("LOCK_NOW")}>
              Lock immediately
            </Button>
            <Button type="button" size="sm" variant={mode === "GRACE_PERIOD" ? "default" : "outline"} className="flex-1" onClick={() => setMode("GRACE_PERIOD")}>
              Grace period
            </Button>
          </div>
          {mode === "LOCK_NOW" ? (
            <p className="text-xs text-muted-foreground">
              Members and the org admin lose access to courses and the portal right away. Certificates already earned stay valid.
            </p>
          ) : (
            <div className="space-y-1.5 pt-1">
              <Label className="text-xs" htmlFor={`grace-days-${org.id}`}>Days before access locks</Label>
              <Input id={`grace-days-${org.id}`} type="number" min={1} max={90} value={graceDays} onChange={(e) => setGraceDays(e.target.value)} />
              <p className="text-xs text-muted-foreground">
                Existing access continues until then; new enrollments are blocked right away. Certificates already earned stay valid.
              </p>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={() => setSuspending(false)} disabled={change.isPending}>Cancel</Button>
            <Button size="sm" variant="destructive" onClick={() => change.mutate()} disabled={change.isPending}>
              {change.isPending && <Loader2 className="animate-spin" />} Suspend
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function DeclineRequestButton({ orgId, orgName }: { orgId: string; orgName: string }) {
  const qc = useQueryClient();
  const decline = useMutation({
    mutationFn: (reason: string) => orgPlansAdminApi.declineCustomPlanRequest(orgId, reason),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin-organizations"] });
      toast.success("Request declined — the owner has been told");
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });
  return (
    <ReasonConfirmDialog
      trigger={<Button variant="outline" size="sm"><X /> Decline</Button>}
      title={`Decline ${orgName}'s custom plan request?`}
      description="The owner is emailed your reason and can choose a plan or send a new request."
      reasonLabel="Reason"
      reasonPlaceholder="e.g. For more than 500 seats, please book a call with our team."
      confirmLabel="Decline request"
      pending={decline.isPending}
      onConfirm={async (reason) => { await decline.mutateAsync(reason).catch(() => undefined); }}
    />
  );
}
