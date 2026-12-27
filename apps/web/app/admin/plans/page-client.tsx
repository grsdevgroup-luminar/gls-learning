"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { OrganizationDto } from "@grslearning/shared";
import { orgApi, orgPlansAdminApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { formatAud } from "@/lib/format";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Pencil, Plus, Receipt, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PlanFormDialog } from "./plan-form-dialog";

const KEY = ["admin", "org-plans"] as const;

const lim = (n: number | null, unit = "") => (n == null ? "Unlimited" : `${n.toLocaleString()}${unit}`);
const money = (cents: number) => formatAud(cents / 100);

export default function AdminPlans() {
  const qc = useQueryClient();
  const { data: plans, isLoading } = useQuery({ queryKey: KEY, queryFn: orgPlansAdminApi.list });
  const { data: orgs = [] } = useQuery<OrganizationDto[]>({ queryKey: ["admin-organizations"], queryFn: orgApi.list });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: KEY });
    qc.invalidateQueries({ queryKey: ["admin-organizations"] });
  };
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
        <PlanFormDialog orgs={orgs} trigger={<Button><Plus /> New plan</Button>} />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {plans.map((p) => (
          <Card key={p.id} className={p.active ? undefined : "opacity-70"}>
            <CardHeader className="pb-3">
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                    <Receipt className="h-4 w-4 shrink-0 text-primary" /> <span className="min-w-0 wrap-anywhere">{p.name}</span>
                    {p.isFree && <Badge variant="secondary">Free</Badge>}
                    {p.orgId && <Badge variant="outline">Custom</Badge>}
                    {!p.active && <Badge variant="outline" className="text-muted-foreground">Inactive</Badge>}
                  </CardTitle>
                  <CardDescription className="wrap-anywhere">
                    {p.code}{p.orgId ? ` · for ${p.orgName ?? "an organization"}` : ""}
                  </CardDescription>
                </div>
                <div className="flex shrink-0 gap-1">
                  <PlanFormDialog
                    plan={p}
                    trigger={<Button variant="ghost" size="icon" className="h-7 w-7" aria-label={`Edit ${p.name}`}><Pencil className="h-3.5 w-3.5" /></Button>}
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
