"use client";

import { AlertTriangle, Loader2 } from "lucide-react";
import { PLAN_OVER_LIMIT } from "@grslearning/shared";
import { ApiError } from "@/lib/api/errors";
import { Button } from "@/components/ui/button";

/** The API's message when a plan change would leave organizations over their
 *  limits (and the admin hasn't confirmed yet); null for any other error. */
export function overLimitMessage(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.status !== 409 || err.problem?.error !== PLAN_OVER_LIMIT) return null;
  const m = err.problem.message;
  return Array.isArray(m) ? m.join(" ") : m;
}

/** "These organizations already use more than this plan allows", with a way to go ahead. */
export function OverLimitWarning({
  message,
  saving,
  onConfirm,
  onCancel,
}: {
  message: string;
  saving: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="alert" className="space-y-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
      <div className="flex gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
        <p className="[overflow-wrap:anywhere]">{message}</p>
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" size="sm" onClick={onCancel} disabled={saving}>
          Go back
        </Button>
        <Button size="sm" onClick={onConfirm} disabled={saving}>
          {saving && <Loader2 className="animate-spin" />} Save anyway
        </Button>
      </div>
    </div>
  );
}
