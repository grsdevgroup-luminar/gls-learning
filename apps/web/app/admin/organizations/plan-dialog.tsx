"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { orgApi, orgPlansAdminApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { formatAud, formatMoney } from "@/lib/format";
import type { OrganizationDto } from "@grslearning/shared";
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
import { Loader2, Plus, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { PlanFormDialog } from "../plans/plan-form-dialog";

type SuspensionMode = NonNullable<OrganizationDto["suspensionMode"]>;

/** Platform-admin only: the org's plan (limits come from it — see Admin → Plans),
 *  an optional paid-until date for offline/custom deals, and status. Choosing
 *  SUSPENDED also asks how access should lock — immediately, or after a grace
 *  period. Also lists the org's plan payments with a gateway refund. */
export function PlanDialog({ org }: { org: OrganizationDto }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [planId, setPlanId] = useState(org.planId);
  const [periodEnd, setPeriodEnd] = useState(org.planPeriodEnd?.slice(0, 10) ?? "");
  const [status, setStatus] = useState(org.status);
  const [suspensionMode, setSuspensionMode] = useState<SuspensionMode>(
    org.suspensionMode ?? "LOCK_NOW",
  );
  const [graceDays, setGraceDays] = useState("14");
  const [requestedSeats, setRequestedSeats] = useState(org.requestedSeats?.toString() ?? "");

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
  const createCustom = (variant: "default" | "outline") => (
    <PlanFormDialog
      forOrg={{ org, current: plansQuery.data?.find((p) => p.id === org.planId) }}
      trigger={<Button variant={variant} size="sm" disabled={!plansQuery.data}><Plus /> Create custom plan</Button>}
    />
  );
  const planItems = plans.map((p) => ({ value: p.id, label: p.name }));

  const save = useMutation({
    mutationFn: async () => {
      const end = isFree || !periodEnd ? null : new Date(`${periodEnd}T23:59:59.999Z`).toISOString();
      if (planId !== org.planId || end?.slice(0, 10) !== org.planPeriodEnd?.slice(0, 10)) {
        await orgPlansAdminApi.assign(org.id, { planId, periodEnd: end });
      }
      const wanted = requestedSeats.trim() ? Math.max(1, Math.floor(Number(requestedSeats))) : null;
      await orgApi.update(org.id, {
        status,
        ...(wanted !== org.requestedSeats && (wanted === null || Number.isFinite(wanted)) ? { requestedSeats: wanted } : {}),
        ...(status === "SUSPENDED"
          ? {
              suspensionMode,
              ...(suspensionMode === "GRACE_PERIOD"
                ? { graceDays: Math.max(1, parseInt(graceDays) || 14) }
                : {}),
            }
          : {}),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-organizations"] });
      qc.invalidateQueries({ queryKey: ["admin", "org-plans"] });
      qc.invalidateQueries({ queryKey: billingKey });
      toast.success(`${org.name} updated`);
      setOpen(false);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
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
          setPeriodEnd(org.planPeriodEnd?.slice(0, 10) ?? "");
          setStatus(org.status);
          setRequestedSeats(org.requestedSeats?.toString() ?? "");
        }
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" />}>
        <Settings2 className="h-3 w-3" /> Plan
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{org.name} — plan &amp; status</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Plan</Label>
              <Select items={planItems} value={planId} onValueChange={(v) => v && setPlanId(v)}>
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
              : "Leave the date empty for no expiry (e.g. an invoiced deal). After it passes the org keeps the plan for a short grace period, then moves to Free. Unused paid value is kept when you change the plan or date, but not with Free or no expiry."}{" "}
            {org.usedSeats} of {org.seatCount} seats in use.
          </p>
          {org.customPlanRequestedAt && (
            <div className="space-y-1 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
              <p className="font-medium">
                Custom plan requested on {new Date(org.customPlanRequestedAt).toLocaleDateString()}
              </p>
              {org.customPlanRequestNote && (
                <p className="whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">&ldquo;{org.customPlanRequestNote}&rdquo;</p>
              )}
              <p className="text-xs text-muted-foreground">
                Set the seats, courses, storage and price. Saving closes the request and tells the owner to subscribe in Billing.
              </p>
              <div className="pt-2">{createCustom("default")}</div>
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
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor={`requested-seats-${org.id}`}>Requested seats</Label>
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
          <div className="space-y-1.5">
            <Label className="text-xs">Status</Label>
            <Select value={status} onValueChange={(v) => v && setStatus(v as OrganizationDto["status"])}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {["TRIAL", "ACTIVE", "SUSPENDED"].map((s) => (
                  <SelectItem key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {status === "SUSPENDED" && (
            <div className="space-y-2 rounded-lg border border-dashed p-3">
              <Label className="text-xs">When access locks</Label>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={suspensionMode === "LOCK_NOW" ? "default" : "outline"}
                  className="flex-1"
                  onClick={() => setSuspensionMode("LOCK_NOW")}
                >
                  Lock immediately
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={suspensionMode === "GRACE_PERIOD" ? "default" : "outline"}
                  className="flex-1"
                  onClick={() => setSuspensionMode("GRACE_PERIOD")}
                >
                  Grace period
                </Button>
              </div>
              {suspensionMode === "LOCK_NOW" ? (
                <p className="text-xs text-muted-foreground">
                  Members and the org admin lose access to courses and the portal right away. Certificates already earned stay valid.
                </p>
              ) : (
                <div className="space-y-1.5 pt-1">
                  <Label className="text-xs">Days before access locks</Label>
                  <Input
                    type="number"
                    min={1}
                    max={90}
                    value={graceDays}
                    onChange={(e) => setGraceDays(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Existing access continues until then; new enrollments are blocked right away. Certificates already earned stay valid.
                  </p>
                </div>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending || !plansQuery.data}>
              {save.isPending && <Loader2 className="animate-spin" />}
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </div>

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
