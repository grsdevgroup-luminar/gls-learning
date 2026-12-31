"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { UpsertOrgPlanSchema, describeCustomPlanRequest, type OrgPlanDto, type OrganizationDto } from "@grslearning/shared";
import { orgPlansAdminApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { formatAud } from "@/lib/format";
import { UnlimitedNumberInput } from "@/components/shared/unlimited-number-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Info, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { OverLimitWarning, overLimitMessage } from "./over-limit-warning";

const PUBLIC = "__public";
/** UnlimitedNumberInput sentinel for "unlimited" → null on the wire. */
const UNLIMITED = "unlimited";

export type PlanForm = Record<
  | "code" | "name" | "description" | "orgId" | "sortOrder" | "monthly" | "yearly"
  | "seatLimit" | "courseLimit" | "courseMinutesLimit" | "staffLimit"
  | "storageGbLimit" | "streamingGbMonthly" | "uploadMinutesMonthly",
  string
> & { active: boolean };

const str = (n: number | null | undefined) => (n == null ? UNLIMITED : String(n));
const dollars = (cents: number | null | undefined) => (cents == null ? "" : (cents / 100).toFixed(2));

function formFrom(p?: OrgPlanDto): PlanForm {
  return {
    code: p?.code ?? "",
    name: p?.name ?? "",
    description: p?.description ?? "",
    orgId: p?.orgId ?? PUBLIC,
    active: p?.active ?? true,
    sortOrder: String(p?.sortOrder ?? 0),
    monthly: dollars(p?.monthlyPriceCents ?? 0),
    yearly: dollars(p?.yearlyPriceCents),
    seatLimit: String(p?.seatLimit ?? 15),
    courseLimit: String(p?.courseLimit ?? 3),
    courseMinutesLimit: String(p?.courseMinutesLimit ?? 120),
    staffLimit: String(p?.staffLimit ?? 5),
    storageGbLimit: str(p ? p.storageGbLimit : 5),
    streamingGbMonthly: str(p ? p.streamingGbMonthly : 25),
    uploadMinutesMonthly: str(p ? p.uploadMinutesMonthly : 120),
  };
}

/** "" → NaN so the schema reports it instead of silently sending 0. */
const int = (v: string) => (v.trim() === "" ? NaN : Number(v));
const nullableInt = (v: string) => (v === UNLIMITED ? null : int(v));
const cents = (v: string) => (v.trim() === "" ? NaN : Math.round(Number(v) * 100));

/** Starting values for an organization's own plan: exactly what the owner
 *  picked if they built the request from options (limits and estimated price),
 *  otherwise what it has now with the seats it asked for. */
function customPlanForm(org: OrganizationDto, current?: OrgPlanDto): PlanForm {
  const base = formFrom(current);
  const picked = org.customPlanRequestDetails;
  if (picked) {
    return {
      ...base,
      code: `${org.slug.slice(0, 50)}-custom-${Date.now().toString(36)}`,
      name: `${org.name.slice(0, 45).trim()} Custom Plan`,
      description: "",
      orgId: org.id,
      active: true,
      sortOrder: "0",
      monthly: dollars(picked.monthlyPriceCents),
      yearly: dollars(picked.yearlyPriceCents),
      seatLimit: String(picked.seatLimit),
      courseLimit: String(picked.courseLimit),
      courseMinutesLimit: String(picked.courseMinutesLimit),
      staffLimit: String(picked.staffLimit),
      storageGbLimit: str(picked.storageGbLimit),
      streamingGbMonthly: str(picked.streamingGbMonthly),
      uploadMinutesMonthly: str(picked.uploadMinutesMonthly),
    };
  }
  return {
    ...base,
    code: `${org.slug.slice(0, 50)}-custom-${Date.now().toString(36)}`,
    name: `${org.name.slice(0, 45).trim()} Custom Plan`,
    description: "",
    orgId: org.id,
    active: true,
    sortOrder: "0",
    monthly: current?.monthlyPriceCents ? base.monthly : "",
    seatLimit: String(Math.max(org.requestedSeats ?? 0, org.seatCount)),
  };
}

/** Create/edit a plan. Used by Admin → Plans, and from an organization's plan
 *  dialog with `forOrg` to build that organization's custom plan in place. */
export function PlanFormDialog({
  plan, orgs = [], forOrg, trigger,
}: {
  plan?: OrgPlanDto;
  orgs?: OrganizationDto[];
  /** New custom plan for this organization, starting from its current plan. */
  forOrg?: { org: OrganizationDto; current?: OrgPlanDto };
  trigger: React.ReactNode;
}) {
  const qc = useQueryClient();
  const initial = () => (forOrg && !plan ? customPlanForm(forOrg.org, forOrg.current) : formFrom(plan));
  // Lowering limits below what organizations on the plan use asks first.
  const [overLimit, setOverLimit] = useState<{ message: string; body: Parameters<typeof orgPlansAdminApi.create>[0] } | null>(null);
  const mutation = useMutation({
    mutationFn: (body: Parameters<typeof orgPlansAdminApi.create>[0]) =>
      plan ? orgPlansAdminApi.update(plan.id, body) : orgPlansAdminApi.create(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "org-plans"] });
      // Saving a plan re-applies its limits to every org on it, and answers an
      // open custom plan request.
      qc.invalidateQueries({ queryKey: ["admin-organizations"] });
      toast.success(forOrg && !plan ? "Custom plan created — the owner has been told" : "Plan saved");
      setOverLimit(null);
      setOpen(false);
    },
    onError: (err, body) => {
      const message = overLimitMessage(err);
      if (message) setOverLimit({ message, body });
      else toast.error(getApiErrorMessage(err));
    },
  });
  const saving = mutation.isPending;
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<PlanForm>(initial);
  // An edit after the warning makes its saved values stale: ask again on Save.
  const set = <K extends keyof PlanForm>(k: K, v: PlanForm[K]) => {
    setOverLimit(null);
    setF((p) => ({ ...p, [k]: v }));
  };
  const isFree = plan?.isFree ?? false;
  const orgItems = [
    { value: PUBLIC, label: "Public — every organization" },
    ...orgs.map((o) => ({ value: o.id, label: o.name })),
  ];

  function save() {
    // The owner is told to subscribe, and a plan without a price can't be bought.
    if (forOrg && !plan && !(Number(f.monthly) > 0 || Number(f.yearly) > 0)) {
      toast.error("Set a price so the owner can buy this plan");
      return;
    }
    const parsed = UpsertOrgPlanSchema.safeParse({
      code: f.code,
      name: f.name,
      description: f.description.trim() || null,
      orgId: f.orgId === PUBLIC ? null : f.orgId,
      active: f.active,
      sortOrder: int(f.sortOrder),
      monthlyPriceCents: forOrg && !f.monthly.trim() ? 0 : cents(f.monthly),
      yearlyPriceCents: f.yearly.trim() ? cents(f.yearly) : null,
      seatLimit: int(f.seatLimit),
      courseLimit: int(f.courseLimit),
      courseMinutesLimit: int(f.courseMinutesLimit),
      staffLimit: int(f.staffLimit),
      storageGbLimit: nullableInt(f.storageGbLimit),
      streamingGbMonthly: nullableInt(f.streamingGbMonthly),
      uploadMinutesMonthly: nullableInt(f.uploadMinutesMonthly),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      toast.error(`${issue.path.join(".") || "Plan"}: ${issue.message}`);
      return;
    }
    mutation.mutate(parsed.data);
  }

  const numberField = (k: keyof PlanForm, label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`plan-${k}`}>{label}</Label>
      <Input id={`plan-${k}`} type="number" min={0} value={f[k] as string} onChange={(e) => set(k, e.target.value)} />
    </div>
  );
  const unlimitedField = (k: "storageGbLimit" | "streamingGbMonthly" | "uploadMinutesMonthly", label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`plan-${k}`}>{label}</Label>
      <UnlimitedNumberInput
        id={`plan-${k}`}
        value={f[k]}
        onChange={(v) => set(k, v)}
        unlimitedValue={UNLIMITED}
        min={0}
        max={10_000_000}
        aria-label={label}
      />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) { setF(initial()); setOverLimit(null); } setOpen(next); }}>
      <DialogTrigger render={trigger as React.ReactElement} />
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>{plan ? `Edit ${plan.name}` : forOrg ? `Custom plan for ${forOrg.org.name}` : "New plan"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          {forOrg?.org.customPlanRequestedAt && (
            <div className="space-y-1 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
              <p>
                <span className="font-medium">Requested:</span>{" "}
                {forOrg.org.customPlanRequestDetails
                  ? `${describeCustomPlanRequest(forOrg.org.customPlanRequestDetails)}, estimated ${formatAud(forOrg.org.customPlanRequestDetails.monthlyPriceCents / 100)} / month. The form below is filled in from it.`
                  : forOrg.org.requestedSeats ? `${forOrg.org.requestedSeats} seats` : "no seat number given"}
              </p>
              {forOrg.org.customPlanRequestNote && (
                <p className="whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">&ldquo;{forOrg.org.customPlanRequestNote}&rdquo;</p>
              )}
              <p className="text-xs text-muted-foreground">Saving closes the request and tells the owner.</p>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="plan-name">Name</Label>
              <Input id="plan-name" value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Standard" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="plan-code">Code</Label>
              <Input id="plan-code" value={f.code} onChange={(e) => set("code", e.target.value)} placeholder="standard" />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="plan-description">Description (optional)</Label>
            <Textarea id="plan-description" rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} />
          </div>
          {!plan && !forOrg && (
            <div className="space-y-1">
              <Label>Available to</Label>
              <Select items={orgItems} value={f.orgId} onValueChange={(v) => { if (v) set("orgId", v); }}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {orgItems.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Pick an organization to make a custom plan only it can see and buy. Can&apos;t be changed later.</p>
            </div>
          )}
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label htmlFor="plan-monthly">Monthly (A$)</Label>
              <Input id="plan-monthly" inputMode="decimal" value={f.monthly} disabled={isFree} onChange={(e) => set("monthly", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="plan-yearly">Yearly (A$)</Label>
              <Input id="plan-yearly" inputMode="decimal" value={f.yearly} disabled={isFree} placeholder="None" onChange={(e) => set("yearly", e.target.value)} />
            </div>
            {numberField("sortOrder", "Sort order")}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {numberField("seatLimit", "Seats")}
            {numberField("courseLimit", "Courses")}
            {numberField("courseMinutesLimit", "Video minutes")}
            {numberField("staffLimit", "Team users")}
            {unlimitedField("storageGbLimit", "Storage (GB)")}
            {unlimitedField("streamingGbMonthly", "Streaming (GB / month)")}
            {unlimitedField("uploadMinutesMonthly", "Upload minutes / month")}
          </div>
          <div className="space-y-3 rounded-lg border p-3">
            <label className="flex items-center justify-between gap-4 text-sm">
              Active (can be bought and assigned)
              <Switch checked={f.active} disabled={isFree} onCheckedChange={(v) => set("active", v)} />
            </label>
          </div>
          <p className="flex gap-1.5 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Limits are copied to every organization on this plan when you save. Lowering a limit never deletes anything — it only blocks new additions.
          </p>
        </div>
        {overLimit ? (
          <OverLimitWarning
            message={overLimit.message}
            saving={saving}
            onConfirm={() => mutation.mutate({ ...overLimit.body, allowOverLimit: true })}
            onCancel={() => setOverLimit(null)}
          />
        ) : (
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving && <Loader2 className="animate-spin" />}{saving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
