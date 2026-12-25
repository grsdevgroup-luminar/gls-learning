"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { businessNumberLabel, type OrganizationApplicationDto } from "@grslearning/shared";
import { orgApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const ORG_APPLICATIONS_KEY = ["admin-organization-applications"];

/** Signup-page organization applications. Review opens the normal create
 *  dialog pre-filled; creating the org approves the application. */
export function ApplicationsPanel({ onReview }: { onReview: (app: OrganizationApplicationDto) => void }) {
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState<OrganizationApplicationDto | null>(null);
  const [note, setNote] = useState("");
  const { data: apps = [] } = useQuery({ queryKey: ORG_APPLICATIONS_KEY, queryFn: orgApi.applications });

  const reject = useMutation({
    mutationFn: () => orgApi.rejectApplication(rejecting!.id, note.trim()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ORG_APPLICATIONS_KEY });
      toast("Application rejected", { description: rejecting?.orgName });
      setRejecting(null);
      setNote("");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  if (!apps.length) return null;

  return (
    <Card>
      <CardContent className="space-y-3">
        <h2 className="font-semibold">Pending applications ({apps.length})</h2>
        <ul className="divide-y">
          {apps.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 text-sm">
                <div className="font-medium">{a.orgName}</div>
                <div className="text-muted-foreground">
                  {a.name} · {a.email} · {a.country} · {a.seatCount} learners · {new Date(a.appliedAt).toLocaleDateString()}
                </div>
                {a.businessNumber && (
                  <div className="text-muted-foreground">{businessNumberLabel(a.country)}: {a.businessNumber}</div>
                )}
                {a.customFields.length > 0 && (
                  <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-muted-foreground">
                    {a.customFields.map((f, i) => (
                      <div key={i} className="contents">
                        <dt className="font-medium">{f.label}</dt>
                        <dd className="break-words">{f.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setRejecting(a)}>Reject</Button>
                <Button size="sm" onClick={() => onReview(a)}>Review &amp; approve</Button>
              </div>
            </li>
          ))}
        </ul>
      </CardContent>

      <Dialog open={!!rejecting} onOpenChange={(open) => !open && setRejecting(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Reject {rejecting?.orgName}?</DialogTitle>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="reject-note">Reason (emailed to the applicant)</Label>
            <Textarea
              id="reject-note"
              rows={3}
              value={note}
              maxLength={1000}
              placeholder="e.g. We couldn't verify the business registration number."
              onChange={(e) => setNote(e.target.value)}
            />
            <p className="text-right text-xs text-muted-foreground">{note.length.toLocaleString()} / 1,000</p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setRejecting(null)}>Cancel</Button>
            <Button variant="destructive" disabled={!note.trim() || reject.isPending} onClick={() => reject.mutate()}>
              {reject.isPending && <Loader2 className="animate-spin" />} Reject
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
