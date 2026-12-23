"use client";

import type { CreateOrganizationResultDto } from "@grslearning/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckCircle2, AlertTriangle } from "lucide-react";

/** Shown once after creating an org. The admin signs in with an emailed
 *  one-time code, so there are no credentials to hand over. */
export function CredentialsPanel({
  result,
  onClose,
}: {
  result: CreateOrganizationResultDto | null;
  onClose: () => void;
}) {
  if (!result) return null;

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{result.name} is ready</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-lg bg-muted/50 p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Admin email</p>
            <p className="mt-0.5 text-sm font-medium">{result.adminEmail}</p>
          </div>

          {result.welcomeEmailSent ? (
            <div className="flex items-start gap-2 text-sm text-success">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Welcome email sent to {result.adminEmail}.</span>
            </div>
          ) : (
            <div className="flex items-start gap-2 text-sm text-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>We couldn&apos;t send the welcome email — let the admin know their organization is ready.</span>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            The admin signs in at the login page with this email — we&apos;ll send them a one-time code. No password needed.
          </p>

          <Button className="w-full" onClick={onClose}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
