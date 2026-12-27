"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CUSTOM_PLAN_NOTE_MAX } from "@grslearning/shared";
import { Clock3, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { orgApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface Props {
  orgId: string;
  requestedSeats: number | null;
  request: { requestedAt: string; note: string | null } | null;
}

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

/** "Need a different size?": the owner asks GRS Learning to build a custom plan. */
export function CustomPlanRequestCard({ orgId, requestedSeats, request }: Props) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const tooLong = note.length > CUSTOM_PLAN_NOTE_MAX;

  async function submit() {
    if (sending || tooLong) return;
    setSending(true);
    try {
      await orgApi.requestCustomPlan(orgId, note.trim());
      toast.success("Custom plan requested", { description: "We'll email you when your plan is ready." });
      setOpen(false);
      setNote("");
      await qc.invalidateQueries({ queryKey: ["org"] });
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <Card variant="elevated">
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        {request ? (
          <div className="flex min-w-0 items-start gap-3">
            <Clock3 className="mt-0.5 size-5 shrink-0 text-warning" />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">Custom plan requested</p>
              <p className="text-sm text-muted-foreground">
                Sent on {longDate(request.requestedAt)}. We&apos;ll create your plan and email you when it&apos;s ready to buy here.
              </p>
              {request.note && (
                <p className="text-sm whitespace-pre-line [overflow-wrap:anywhere] text-muted-foreground">
                  Your note: &ldquo;{request.note}&rdquo;
                </p>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="flex min-w-0 items-start gap-3">
              <Sparkles className="mt-0.5 size-5 shrink-0 text-primary" />
              <div className="min-w-0 space-y-1">
                <p className="font-semibold">Need a different size?</p>
                <p className="text-sm text-muted-foreground">
                  Ask us for a custom plan with the seats and courses you need. Only your organization will see it.
                </p>
              </div>
            </div>
            <Button variant="outline" className="shrink-0" onClick={() => setOpen(true)}>
              Request a custom plan
            </Button>
          </>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={(o) => !sending && setOpen(o)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Request a custom plan</DialogTitle>
            <DialogDescription>
              Tell us what your organization needs. We&apos;ll create a plan for you and email you when it&apos;s ready.
              {requestedSeats != null && ` Your requested seats (${requestedSeats.toLocaleString("en-US")}) are included automatically.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label htmlFor="custom-plan-note" className="text-sm font-medium">
              Note <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id="custom-plan-note"
              rows={4}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. We need 40 seats, 10 courses and yearly billing."
              aria-invalid={tooLong || undefined}
            />
            <p className={`text-right text-xs ${tooLong ? "text-destructive" : "text-muted-foreground"}`}>
              {note.length.toLocaleString("en-US")} / {CUSTOM_PLAN_NOTE_MAX.toLocaleString("en-US")}
            </p>
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" disabled={sending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={sending || tooLong} onClick={submit}>
              {sending && <Loader2 className="size-4 animate-spin" />} Send request
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
