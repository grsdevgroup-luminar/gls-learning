"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ORG_PLAN_OPTION_KINDS,
  UpsertOrgPlanOptionSchema,
  type OrgPlanOptionDto,
  type OrgPlanOptionKind,
} from "@grslearning/shared";
import { orgPlansAdminApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { formatAud } from "@/lib/format";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Blocks, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

const KEY = ["admin", "org-plan-options"] as const;

const KIND_INFO: Record<
  OrgPlanOptionKind,
  { title: string; unit: string }
> = {
  SEATS: { title: "Learner seats", unit: "seats" },
  COURSES: { title: "Courses", unit: "courses" },
  COURSE_MINUTES: { title: "Course video", unit: "min" },
  STAFF: { title: "Team users", unit: "users" },
  STORAGE_GB: { title: "Video storage", unit: "GB" },
  STREAMING_GB: { title: "Video streaming / month", unit: "GB" },
  UPLOAD_MINUTES: { title: "Video uploads / month", unit: "min" },
};

const money = (cents: number) => formatAud(cents / 100);
const dollars = (cents: number | null | undefined) =>
  cents == null ? "" : (cents / 100).toFixed(2);
/** "" → NaN so the schema reports it instead of silently sending 0. */
const cents = (v: string) =>
  v.trim() === "" ? NaN : Math.round(Number(v) * 100);
const int = (v: string) => (v.trim() === "" ? NaN : Number(v));

type Editing = { kind: OrgPlanOptionKind; option?: OrgPlanOptionDto };

/** Admin → Organization plans: the choices organizations build their own plan
 *  from (Billing → Build a custom plan), and what every request includes. */
export function PlanOptionsSection() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: KEY,
    queryFn: orgPlansAdminApi.options,
  });
  const [editing, setEditing] = useState<Editing | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });

  const remove = useMutation({
    mutationFn: (id: string) => orgPlansAdminApi.removeOption(id),
    onSuccess: () => {
      refresh();
      toast.success("Option deleted");
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isLoading || !data)
    return <div className="h-40 animate-pulse rounded-xl bg-muted" />;

  const missing = ORG_PLAN_OPTION_KINDS.filter(
    (k) => !data.options.some((o) => o.kind === k && o.active),
  );

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <Blocks className="h-4 w-4 shrink-0 text-primary" /> Custom plan
              options
            </CardTitle>
            <CardDescription>
              On Billing, organizations pick one choice per limit in &ldquo;Build
              a custom plan&rdquo; and send it to you. They don&apos;t see these
              prices: only you see the estimate (the total of their picks). You
              set the final price in Admin &rarr; Organizations &rarr; Plan,
              where the plan form is filled in from their picks, and they see it
              once you save.
            </CardDescription>
          </div>
          {missing.length ? (
            <Badge variant="outline" className="text-muted-foreground">
              Hidden from organizations
            </Badge>
          ) : (
            <Badge>Shown to organizations</Badge>
          )}
        </div>
        {missing.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Add at least one active choice for{" "}
            {missing.map((k) => KIND_INFO[k].title.toLowerCase()).join(", ")} to
            show the choices to organizations. Until then they can still send a
            note-only request.
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {ORG_PLAN_OPTION_KINDS.map((kind) => {
            const rows = data.options.filter((o) => o.kind === kind);
            return (
              <div key={kind} className="space-y-2 rounded-xl border p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">{KIND_INFO[kind].title}</p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditing({ kind })}
                  >
                    <Plus /> Add
                  </Button>
                </div>
                {rows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No choices yet.
                  </p>
                ) : (
                  <ul className="divide-y text-sm">
                    {rows.map((o) => (
                      <li
                        key={o.id}
                        className={`flex items-center gap-2 py-2 ${o.active ? "" : "opacity-60"}`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">
                            {o.value.toLocaleString()} {KIND_INFO[kind].unit}
                            {!o.active && (
                              <span className="ml-2 text-xs font-normal text-muted-foreground">
                                (off)
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {money(o.monthlyPriceCents)} / month
                            {o.yearlyPriceCents != null
                              ? ` · ${money(o.yearlyPriceCents)} / year`
                              : " · monthly only"}
                          </p>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 shrink-0"
                          aria-label={`Edit ${o.value} ${KIND_INFO[kind].unit}`}
                          onClick={() => setEditing({ kind, option: o })}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <ConfirmDialog
                          trigger={
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                              aria-label={`Delete ${o.value} ${KIND_INFO[kind].unit}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          }
                          title={`Delete the ${o.value.toLocaleString()} ${KIND_INFO[kind].unit} choice?`}
                          description="Organizations can no longer pick it. Requests already sent and plans already made keep their values."
                          pending={remove.isPending}
                          onConfirm={async () => {
                            await remove
                              .mutateAsync(o.id)
                              .catch(() => undefined);
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </CardContent>
      <OptionDialog
        editing={editing}
        onClose={() => setEditing(null)}
        onSaved={refresh}
      />
    </Card>
  );
}

function OptionDialog({
  editing,
  onClose,
  onSaved,
}: {
  editing: Editing | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      open={!!editing}
      onOpenChange={(open) => !open && !saving && onClose()}
    >
      <DialogContent className="sm:max-w-md">
        {editing && (
          <OptionForm
            key={editing.option?.id ?? editing.kind}
            editing={editing}
            onClose={onClose}
            onSaved={onSaved}
            onSaving={setSaving}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function OptionForm({
  editing,
  onClose,
  onSaved,
  onSaving,
}: {
  editing: Editing;
  onClose: () => void;
  onSaved: () => void;
  onSaving: (saving: boolean) => void;
}) {
  const [value, setValue] = useState(
    editing.option ? String(editing.option.value) : "",
  );
  const [monthly, setMonthly] = useState(
    dollars(editing.option?.monthlyPriceCents),
  );
  const [yearly, setYearly] = useState(
    dollars(editing.option?.yearlyPriceCents),
  );
  const [active, setActive] = useState(editing.option?.active ?? true);

  const body = {
    kind: editing.kind,
    value: int(value),
    monthlyPriceCents: cents(monthly),
    yearlyPriceCents: yearly.trim() === "" ? null : cents(yearly),
    active,
  };
  const parsed = UpsertOrgPlanOptionSchema.safeParse(body);
  const error = parsed.success ? null : parsed.error.issues[0];

  const save = useMutation({
    mutationFn: () =>
      editing.option
        ? orgPlansAdminApi.updateOption(editing.option.id, parsed.data!)
        : orgPlansAdminApi.createOption(parsed.data!),
    onMutate: () => onSaving(true),
    onSettled: () => onSaving(false),
    onSuccess: () => {
      onSaved();
      toast.success(editing.option ? "Option saved" : "Option added");
      onClose();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const info = KIND_INFO[editing.kind];
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {editing.option ? "Edit" : "Add"} {info.title.toLowerCase()} choice
        </DialogTitle>
      </DialogHeader>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="opt-value">Amount ({info.unit})</Label>
          <Input
            id="opt-value"
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="e.g. 50"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="opt-monthly">Price / month (A$)</Label>
            <Input
              id="opt-monthly"
              inputMode="decimal"
              value={monthly}
              onChange={(e) => setMonthly(e.target.value)}
              placeholder="0.00"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="opt-yearly">Price / year (A$)</Label>
            <Input
              id="opt-yearly"
              inputMode="decimal"
              value={yearly}
              onChange={(e) => setYearly(e.target.value)}
              placeholder="Monthly only"
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Organizations don&apos;t see these prices. Leave the yearly price empty
          if this choice has no yearly price.
        </p>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Offered to organizations</span>
          <Switch checked={active} onCheckedChange={setActive} />
        </label>
        {error && (
          <p className="text-sm text-destructive">
            {error.path[0] === "value"
              ? `Amount: ${error.message}`
              : error.message}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button
          onClick={() => save.mutate()}
          disabled={!parsed.success || save.isPending}
        >
          {save.isPending && <Loader2 className="animate-spin" />} Save
        </Button>
      </DialogFooter>
    </>
  );
}
