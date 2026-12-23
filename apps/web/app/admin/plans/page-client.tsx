"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UpsertOrgPlanSchema, type OrgPlanDto, type OrganizationDto } from "@grslearning/shared";
import { orgApi, orgPlansAdminApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { formatAud } from "@/lib/format";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { UnlimitedNumberInput } from "@/components/shared/unlimited-number-input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Info, Loader2, Pencil, Plus, Receipt, Trash2 } from "lucide-react";
import { toast } from "sonner";

const KEY = ["admin", "org-plans"] as const;
const PUBLIC = "__public";
/** UnlimitedNumberInput sentinel for "unlimited" → null on the wire. */
const UNLIMITED = "unlimited";

const lim = (n: number | null, unit = "") => (n == null ? "Unlimited" : `${n.toLocaleString()}${unit}`);
const money = (cents: number) => formatAud(cents / 100);

export default function AdminPlans() {
  const qc = useQueryClient();
  const { data: plans, isLoading } = useQuery({ queryKey: KEY, queryFn: orgPlansAdminApi.list });
  const { data: orgs = [] } = useQuery<OrganizationDto[]>({ queryKey: ["admin-organizations"], queryFn: orgApi.list });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: KEY });
    // Saving a plan re-applies its limits to every org on it.
    qc.invalidateQueries({ queryKey: ["admin-organizations"] });
  };
  const save = useMutation({
    mutationFn: ({ id, body }: { id?: string; body: Parameters<typeof orgPlansAdminApi.create>[0] }) =>
      id ? orgPlansAdminApi.update(id, body) : orgPlansAdminApi.create(body),
    onSuccess: () => { refresh(); toast.success("Plan saved"); },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => orgPlansAdminApi.remove(id),
    onSuccess: () => { refresh(); toast.success("Plan deleted"); },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading || !plans) return <div className="p-6 md:p-8 text-muted-foreground">Loading…</div>;

  return (
    <div className="space-y-6 p-6 md:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Organization plans</h1>
          <p className="text-muted-foreground">Subscription plans, prices and limits for organizations.</p>
        </div>
        <PlanDialog
          orgs={orgs}
          trigger={<Button><Plus /> New plan</Button>}
          saving={save.isPending}
          onSave={(body) => save.mutateAsync({ body })}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {plans.map((p) => (
          <Card key={p.id} className={p.active ? undefined : "opacity-70"}>
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                    <Receipt className="h-4 w-4 text-primary" /> {p.name}
                    {p.isFree && <Badge variant="secondary">Free</Badge>}
                    {p.orgId && <Badge variant="outline">Custom</Badge>}
                    {!p.active && <Badge variant="outline" className="text-muted-foreground">Inactive</Badge>}
                  </CardTitle>
                  <CardDescription className="truncate">
                    {p.code}{p.orgId ? ` · for ${p.orgName ?? "an organization"}` : ""}
                  </CardDescription>
                </div>
                <div className="flex gap-1">
                  <PlanDialog
                    plan={p}
                    orgs={orgs}
                    trigger={<Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Edit ${p.name}`}><Pencil className="h-3.5 w-3.5" /></Button>}
                    saving={save.isPending}
                    onSave={(body) => save.mutateAsync({ id: p.id, body })}
                  />
                  {!p.isFree && (
                    <ConfirmDialog
                      trigger={
                        <Button
                          variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          aria-label={`Delete ${p.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      }
                      title={`Delete plan "${p.name}"?`}
                      description="Plans used by an organization or an order can't be deleted — deactivate them instead."
                      pending={remove.isPending}
                      onConfirm={async () => { await remove.mutateAsync(p.id).catch(() => undefined); }}
                    />
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-2xl font-bold">{money(p.monthlyPriceCents)}</span>
                <span className="text-sm text-muted-foreground">/ month</span>
                {p.yearlyPriceCents != null && (
                  <span className="text-sm text-muted-foreground">· {money(p.yearlyPriceCents)} / year</span>
                )}
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                {([
                  ["Seats", lim(p.seatLimit)],
                  ["Courses", lim(p.courseLimit)],
                  ["Video minutes", lim(p.courseMinutesLimit)],
                  ["Team users", lim(p.staffLimit)],
                  ["Storage", lim(p.storageGbLimit, " GB")],
                  ["Streaming", lim(p.streamingGbMonthly, " GB/mo")],
                  ["Uploads", lim(p.uploadMinutesMonthly, " min/mo")],
                  ["Custom certificates", p.customCertificates ? "Yes" : "No"],
                ] as const).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="text-right font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-muted-foreground">
                {p.orgCount ?? 0} organization{p.orgCount === 1 ? "" : "s"} on this plan
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

type Form = Record<
  | "code" | "name" | "description" | "orgId" | "sortOrder" | "monthly" | "yearly"
  | "seatLimit" | "courseLimit" | "courseMinutesLimit" | "staffLimit"
  | "storageGbLimit" | "streamingGbMonthly" | "uploadMinutesMonthly",
  string
> & { active: boolean; customCertificates: boolean };

const str = (n: number | null | undefined) => (n == null ? UNLIMITED : String(n));
const dollars = (cents: number | null | undefined) => (cents == null ? "" : (cents / 100).toFixed(2));

function formFrom(p?: OrgPlanDto): Form {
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
    customCertificates: p?.customCertificates ?? false,
  };
}

/** "" → NaN so the schema reports it instead of silently sending 0. */
const int = (v: string) => (v.trim() === "" ? NaN : Number(v));
const nullableInt = (v: string) => (v === UNLIMITED ? null : int(v));
const cents = (v: string) => (v.trim() === "" ? NaN : Math.round(Number(v) * 100));

function PlanDialog({
  plan, orgs, trigger, onSave, saving,
}: {
  plan?: OrgPlanDto;
  orgs: OrganizationDto[];
  trigger: React.ReactNode;
  onSave: (body: Parameters<typeof orgPlansAdminApi.create>[0]) => Promise<unknown>;
  saving: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Form>(() => formFrom(plan));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  const isFree = plan?.isFree ?? false;
  const orgItems = [
    { value: PUBLIC, label: "Public — every organization" },
    ...orgs.map((o) => ({ value: o.id, label: o.name })),
  ];

  function save() {
    const parsed = UpsertOrgPlanSchema.safeParse({
      code: f.code,
      name: f.name,
      description: f.description.trim() || null,
      orgId: f.orgId === PUBLIC ? null : f.orgId,
      active: f.active,
      sortOrder: int(f.sortOrder),
      monthlyPriceCents: cents(f.monthly),
      yearlyPriceCents: f.yearly.trim() ? cents(f.yearly) : null,
      seatLimit: int(f.seatLimit),
      courseLimit: int(f.courseLimit),
      courseMinutesLimit: int(f.courseMinutesLimit),
      staffLimit: int(f.staffLimit),
      storageGbLimit: nullableInt(f.storageGbLimit),
      streamingGbMonthly: nullableInt(f.streamingGbMonthly),
      uploadMinutesMonthly: nullableInt(f.uploadMinutesMonthly),
      customCertificates: f.customCertificates,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      toast.error(`${issue.path.join(".") || "Plan"}: ${issue.message}`);
      return;
    }
    onSave(parsed.data).then(() => setOpen(false)).catch(() => undefined);
  }

  const numberField = (k: keyof Form, label: string) => (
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
    <Dialog open={open} onOpenChange={(next) => { if (next) setF(formFrom(plan)); setOpen(next); }}>
      <DialogTrigger render={trigger as React.ReactElement} />
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>{plan ? `Edit ${plan.name}` : "New plan"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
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
          {!plan && (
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
              Custom certificates
              <Switch checked={f.customCertificates} onCheckedChange={(v) => set("customCertificates", v)} />
            </label>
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
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving && <Loader2 className="animate-spin" />}{saving ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
