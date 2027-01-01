"use client";

import { createContext, useContext } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { orgUploadMinutesLeft, type OrgUploadAllowanceDto } from "@grslearning/shared";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { authoringApi } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { clearVideoUploadDraftById } from "@/lib/video-upload-draft";

/** Present only while an organization's owner or team user edits its course:
 *  those uploads count against the plan. Admins and instructors have no provider. */
export interface OrgUploadContextValue {
  orgSlug: string;
  billingHref: string;
  /** Set for a course that isn't saved yet: saves the draft and passes the
   *  file on to the saved lesson. False when the draft couldn't be saved. */
  saveDraftFirst?: (lessonId: string, file: File) => Promise<boolean>;
}

const OrgUploadContext = createContext<OrgUploadContextValue | null>(null);
export const OrgUploadProvider = OrgUploadContext.Provider;
export const useOrgUpload = () => useContext(OrgUploadContext);

export function useOrgUploadAllowance(orgSlug: string | undefined) {
  const qc = useQueryClient();
  const query = {
    queryKey: ["org-upload-allowance", orgSlug],
    queryFn: () => authoringApi.orgUploadAllowance(orgSlug!),
  };
  const { data } = useQuery({
    ...query,
    enabled: !!orgSlug,
    // Minutes come back as uploads finish processing.
    refetchInterval: (q) => (q.state.data?.unfinished.length ? 30_000 : false),
  });
  return {
    allowance: data,
    fetchAllowance: () =>
      qc.fetchQuery({ ...query, staleTime: 0 }),
    refreshAllowance: () => void qc.invalidateQueries({ queryKey: query.queryKey }),
  };
}

/** Minutes left this month, why a video was refused, and unfinished uploads
 *  that can be discarded to free their minutes. */
export function OrgUploadInfo({
  allowance,
  notice,
  ownUploadId,
  billingHref,
  onDiscarded,
}: {
  allowance: OrgUploadAllowanceDto | undefined;
  notice: string;
  /** This lesson's own upload, which has its own Discard button. */
  ownUploadId: string | null;
  billingHref: string;
  onDiscarded: () => void;
}) {
  const left = allowance ? orgUploadMinutesLeft(allowance) : null;
  const unfinished = (allowance?.unfinished ?? []).filter(
    (u) => u.canDiscard && u.uploadId !== ownUploadId && (!!notice || u.state === "interrupted"),
  );

  async function discard(uploadId: string) {
    try {
      await authoringApi.discardUpload(uploadId);
      clearVideoUploadDraftById(uploadId);
      toast.success("Upload discarded");
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    }
    onDiscarded();
  }

  return (
    <div className="mt-2 space-y-2 text-xs">
      {notice && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-2 text-destructive">
          {notice}{" "}
          {notice.includes("upgrade your plan") && (
            <Link href={billingHref} className="font-medium underline underline-offset-2">
              Upgrade
            </Link>
          )}
        </p>
      )}
      {unfinished.map((u) => (
        <div key={u.uploadId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border p-2">
          <span className="min-w-0 flex-1 break-words text-muted-foreground">
            <span className="font-medium text-foreground">{u.filename}</span>{" "}
            {u.state === "interrupted" ? "was interrupted" : "is still uploading"}
            {u.reservedSec > 0 && ` · holding ${Math.ceil(u.reservedSec / 60)} min`}
          </span>
          <ConfirmDialog
            trigger={
              <Button type="button" variant="ghost" size="sm">
                <Trash2 className="h-4 w-4" /> Discard
              </Button>
            }
            title={`Discard ${u.filename}?`}
            description="The upload stops, and the minutes it's holding become available again."
            confirmLabel="Discard"
            onConfirm={() => void discard(u.uploadId)}
          />
        </div>
      ))}
      {allowance && allowance.limitMinutes !== null && (
        <p className="text-muted-foreground">
          {left} of {allowance.limitMinutes} upload minutes left this month
        </p>
      )}
    </div>
  );
}
