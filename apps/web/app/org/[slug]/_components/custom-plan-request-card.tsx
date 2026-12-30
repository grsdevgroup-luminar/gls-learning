"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  CUSTOM_PLAN_NOTE_MAX,
  describeCustomPlanRequest,
  ORG_PLAN_OPTION_KINDS,
  planBuildPrice,
  type CustomPlanRequestDetailsDto,
  type OrgPlanBuilderDto,
  type OrgPlanLimitsDto,
  type OrgPlanOptionKind,
  type PlanBuildSelection,
} from "@grslearning/shared";
import { Check, Clock3, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { orgApi } from "@/lib/api/endpoints";
import { ApiError, getApiErrorMessage } from "@/lib/api/errors";
import { formatAud, formatNumber } from "@/lib/format";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface Props {
  orgId: string;
  /** Options to pick from; null = not set up yet, so the request is a note only. */
  builder: OrgPlanBuilderDto | null;
  /** Limits in force now: the starting picks and the "Now:" hints. */
  limits: OrgPlanLimitsDto;
  requestedSeats: number | null;
  request: {
    requestedAt: string;
    note: string | null;
    details: CustomPlanRequestDetailsDto | null;
  } | null;
}

const KINDS: Record<
  OrgPlanOptionKind,
  { label: string; unit: string; limit: keyof OrgPlanLimitsDto }
> = {
  SEATS: { label: "Learner seats", unit: "seats", limit: "seatLimit" },
  COURSES: { label: "Courses", unit: "courses", limit: "courseLimit" },
  COURSE_MINUTES: {
    label: "Course video",
    unit: "minutes",
    limit: "courseMinutesLimit",
  },
  STAFF: { label: "Team users", unit: "users", limit: "staffLimit" },
  STORAGE_GB: { label: "Video storage", unit: "GB", limit: "storageGbLimit" },
  STREAMING_GB: {
    label: "Video streaming / month",
    unit: "GB",
    limit: "streamingGbMonthly",
  },
  UPLOAD_MINUTES: {
    label: "Video uploads / month",
    unit: "minutes",
    limit: "uploadMinutesMonthly",
  },
};

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
const money = (cents: number) => formatAud(cents / 100);

/** "Need a different size?": the owner picks what they need and sends it to
 *  GRS Learning, who sets up the plan; they pay for it later on Billing. */
export function CustomPlanRequestCard({
  orgId,
  builder,
  limits,
  requestedSeats,
  request,
}: Props) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  async function cancelRequest() {
    setCancelling(true);
    try {
      await orgApi.cancelCustomPlanRequest(orgId);
      toast.success("Request cancelled");
      await qc.invalidateQueries({ queryKey: ["org"] });
    } catch (e) {
      toast.error(getApiErrorMessage(e));
      // Already answered or cancelled elsewhere: show the current state.
      void qc.invalidateQueries({ queryKey: ["org"] });
    } finally {
      setCancelling(false);
    }
  }

  return (
    <Card variant="elevated">
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        {request ? (
          <>
            <div className="flex min-w-0 items-start gap-3">
              <Clock3 className="mt-0.5 size-5 shrink-0 text-warning" />
              <div className="min-w-0 space-y-1">
                <p className="font-semibold">Custom plan requested</p>
                <p className="text-sm text-muted-foreground">
                  Sent on {longDate(request.requestedAt)}. We&apos;ll set up
                  your plan and email you when it&apos;s ready to buy here.
                </p>
                {request.details && (
                  <p className="text-sm [overflow-wrap:anywhere]">
                    {describeCustomPlanRequest(request.details)}{" "}
                    <span className="text-muted-foreground">
                      · estimated {money(request.details.monthlyPriceCents)} /
                      month
                    </span>
                  </p>
                )}
                {request.note && (
                  <p className="text-sm whitespace-pre-line [overflow-wrap:anywhere] text-muted-foreground">
                    Your note: &ldquo;{request.note}&rdquo;
                  </p>
                )}
              </div>
            </div>
            <ConfirmDialog
              trigger={
                <Button variant="outline" className="w-full shrink-0 sm:w-auto">
                  Cancel request
                </Button>
              }
              title="Cancel your custom plan request?"
              description="GRS Learning won't set up this plan. You can send a new request any time."
              confirmLabel="Cancel request"
              pendingLabel="Cancelling..."
              pending={cancelling}
              onConfirm={cancelRequest}
            />
          </>
        ) : (
          <>
            <div className="flex min-w-0 items-start gap-3">
              <Sparkles className="mt-0.5 size-5 shrink-0 text-primary" />
              <div className="min-w-0 space-y-1">
                <p className="font-semibold">Need a different size?</p>
                <p className="text-sm text-muted-foreground">
                  Choose the seats, courses and storage you need and we&apos;ll
                  set up a plan just for your organization.
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              className="shrink-0"
              onClick={() => setOpen(true)}
            >
              Build a custom plan
            </Button>
          </>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          {open && (
            <RequestForm
              orgId={orgId}
              builder={builder}
              limits={limits}
              requestedSeats={requestedSeats}
              onDone={async () => {
                setOpen(false);
                await qc.invalidateQueries({ queryKey: ["org"] });
              }}
              onCancel={() => setOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function RequestForm({
  orgId,
  builder,
  limits,
  requestedSeats,
  onDone,
  onCancel,
}: Omit<Props, "request"> & {
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const tooLong = note.length > CUSTOM_PLAN_NOTE_MAX;

  const byKind = useMemo(
    () =>
      builder
        ? (Object.fromEntries(
            ORG_PLAN_OPTION_KINDS.map((k) => [
              k,
              builder.options.filter((o) => o.kind === k),
            ]),
          ) as Record<OrgPlanOptionKind, OrgPlanBuilderDto["options"]>)
        : null,
    [builder],
  );

  // Start from the smallest choice that covers what the org has now (seats: what it asked for).
  const [selection, setSelection] = useState<PlanBuildSelection | null>(() => {
    if (!byKind) return null;
    const want = (k: OrgPlanOptionKind) =>
      k === "SEATS"
        ? Math.max(limits.seatLimit, requestedSeats ?? 0)
        : (limits[KINDS[k].limit] ?? 0);
    return Object.fromEntries(
      ORG_PLAN_OPTION_KINDS.map((k) => {
        const list = byKind[k];
        return [
          k,
          (list.find((o) => o.value >= want(k)) ?? list[list.length - 1]).id,
        ];
      }),
    ) as PlanBuildSelection;
  });

  const chosen =
    byKind && selection
      ? ORG_PLAN_OPTION_KINDS.map((k) =>
          byKind[k].find((o) => o.id === selection[k]),
        )
      : [];
  const priced =
    chosen.length > 0 && chosen.every(Boolean)
      ? (chosen as NonNullable<(typeof chosen)[number]>[])
      : null;
  const monthly = priced ? planBuildPrice(priced, "MONTHLY")! : null;
  const yearly = priced ? planBuildPrice(priced, "YEARLY") : null;

  async function submit() {
    if (sending || tooLong) return;
    setSending(true);
    try {
      await orgApi.requestCustomPlan(
        orgId,
        note.trim(),
        selection ?? undefined,
      );
      toast.success("Request sent", {
        description: "We'll email you when your plan is ready.",
      });
      await onDone();
    } catch (e) {
      toast.error(getApiErrorMessage(e));
      // An option was switched off meanwhile: reload the choices.
      if (e instanceof ApiError && e.status === 409)
        void qc.invalidateQueries({ queryKey: ["org"] });
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Build a custom plan</DialogTitle>
        <DialogDescription>
          {byKind
            ? "Choose what your organization needs. We'll review it and add the plan to your Billing page. You only pay when you subscribe."
            : "Tell us what your organization needs. We'll create a plan for you and email you when it's ready."}
        </DialogDescription>
      </DialogHeader>

      {byKind && selection && (
        <div className="space-y-3">
          {ORG_PLAN_OPTION_KINDS.map((k) => {
            const now = limits[KINDS[k].limit];
            const current = byKind[k].find((o) => o.id === selection[k]);
            return (
              <div
                key={k}
                className="grid gap-1.5 sm:grid-cols-[1fr_11rem] sm:items-center sm:gap-4"
              >
                <div>
                  <Label htmlFor={`pick-${k}`}>{KINDS[k].label}</Label>
                  <p className="text-xs text-muted-foreground">
                    Now:{" "}
                    {now == null
                      ? "Unlimited"
                      : `${formatNumber(now)} ${KINDS[k].unit}`}
                  </p>
                </div>
                <Select
                  value={selection[k]}
                  onValueChange={(v) =>
                    v && setSelection({ ...selection, [k]: v })
                  }
                  disabled={sending}
                >
                  <SelectTrigger id={`pick-${k}`} className="w-full">
                    <SelectValue>
                      {current
                        ? `${formatNumber(current.value)} ${KINDS[k].unit}`
                        : "Choose"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {byKind[k].map((o) => (
                      <SelectItem key={o.id} value={o.id}>
                        {formatNumber(o.value)} {KINDS[k].unit}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          })}

          <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
            {["Custom certificates included"].map((f) => (
              <li key={f} className="flex items-center gap-1">
                <Check className="size-3.5 text-primary" /> {f}
              </li>
            ))}
          </ul>

          {monthly != null && (
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-lg bg-muted p-3">
              <span className="text-sm text-muted-foreground">
                Estimated price
              </span>
              <span>
                <span className="text-lg font-bold">{money(monthly)}</span>
                <span className="text-sm text-muted-foreground"> / month</span>
                {yearly != null && (
                  <span className="text-sm text-muted-foreground">
                    {" "}
                    or {money(yearly)} / year
                  </span>
                )}
              </span>
              <p className="w-full text-xs text-muted-foreground">
                GRS Learning confirms the final price.
              </p>
            </div>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="custom-plan-note">
          Note{" "}
          <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Textarea
          id="custom-plan-note"
          rows={byKind ? 2 : 4}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={
            byKind
              ? "Anything else we should know?"
              : "e.g. We need 40 seats, 10 courses and yearly billing."
          }
          aria-invalid={tooLong || undefined}
        />
        {note.length > CUSTOM_PLAN_NOTE_MAX * 0.8 && (
          <p
            className={`text-right text-xs ${tooLong ? "text-destructive" : "text-muted-foreground"}`}
          >
            {note.length.toLocaleString("en-US")} /{" "}
            {CUSTOM_PLAN_NOTE_MAX.toLocaleString("en-US")}
          </p>
        )}
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" disabled={sending} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          disabled={sending || tooLong || (!!byKind && !priced)}
          onClick={submit}
        >
          {sending && <Loader2 className="size-4 animate-spin" />} Send request
        </Button>
      </div>
    </>
  );
}
