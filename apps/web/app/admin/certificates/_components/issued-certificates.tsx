"use client";

import { useState, type FormEvent } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Search } from "lucide-react";
import { CertificateRowActions } from "./certificate-row-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiFetch } from "@/lib/api/client";
import { getApiErrorMessage } from "@/lib/api/errors";
import { useDebouncedSearch } from "@/lib/use-debounced-value";
import { AdminPagination, AdminRowsPerPage } from "../../_components/admin-pagination";

type IssuedCertificate = {
  id: string;
  serial: string;
  uniqueId: string;
  learnerName: string;
  /** Null = no account and no email was given. */
  learnerEmail: string | null;
  /** False = issued for an in-person class without a student account. */
  hasAccount: boolean;
  courseTitle: string;
  /** The course's ISO standard. */
  standard: string;
  courseNumber: string;
  courseStartDate: string;
  courseEndDate: string;
  issuedAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  /** Who issued it for an in-person class; null = automatic on completion. */
  issuedBy: { name: string; role: string } | null;
};
type IssuedPage = { items: IssuedCertificate[]; total: number; page: number; pageSize: number; totalPages: number };
type Status = "active" | "revoked" | "all";

type EditFields = Pick<IssuedCertificate,
  "learnerName" | "serial" | "uniqueId" | "courseNumber" | "courseStartDate" | "courseEndDate" | "issuedAt">;

const LIST_KEY = ["admin", "issued-certificates"] as const;

const STATUS_LABELS: Record<Status, string> = { active: "Active", revoked: "Removed", all: "All" };

const textFields: { name: keyof EditFields; label: string }[] = [
  { name: "learnerName", label: "Certificate holder" },
  { name: "courseNumber", label: "Course Number" },
  { name: "serial", label: "Certificate Number" },
  { name: "uniqueId", label: "Unique ID" },
];
const dateFields: { name: keyof EditFields; label: string }[] = [
  { name: "courseStartDate", label: "Course start date" },
  { name: "courseEndDate", label: "Course end date" },
  { name: "issuedAt", label: "Issue date" },
];

/** Certificates issued on this platform: search, edit, remove (revoke) and restore. */
export function IssuedCertificates() {
  const [qInput, setQInput] = useState("");
  const q = useDebouncedSearch(qInput);
  const [status, setStatus] = useState<Status>("active");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [editing, setEditing] = useState<IssuedCertificate | null>(null);
  const [revoking, setRevoking] = useState<IssuedCertificate | null>(null);
  const [restoring, setRestoring] = useState<IssuedCertificate | null>(null);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: [...LIST_KEY, { page, pageSize, q, status }],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), status });
      if (q) params.set("q", q);
      return apiFetch<IssuedPage>(`/admin/certificates?${params}`);
    },
    placeholderData: keepPreviousData,
  });
  const items = data?.items ?? [];

  return (
    <Card><CardContent className="space-y-4 py-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="font-semibold">Issued certificates</h2>
          <p className="text-sm text-muted-foreground">
            Certificates learners earned on this platform. Every change needs a reason and is recorded in the audit log.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select value={status} onValueChange={(value) => { setStatus(value as Status); setPage(1); }}>
            <SelectTrigger className="w-full sm:w-32" aria-label="Certificate status">
              <SelectValue>{STATUS_LABELS[status]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(STATUS_LABELS) as Status[]).map((value) => (
                <SelectItem key={value} value={value}>{STATUS_LABELS[value]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={qInput}
              onChange={(event) => { setQInput(event.target.value); setPage(1); }}
              placeholder="Search name, email, course, standard or number"
              className="pl-8"
              aria-label="Search issued certificates"
            />
          </div>
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm">Loading certificates…</p>
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(error)}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{q ? `No certificates match “${q}”.` : status === "revoked" ? "No removed certificates." : "No certificates found."}</p>
      ) : (
        <div className={`overflow-x-auto rounded-lg border transition-opacity ${isFetching ? "opacity-60" : ""}`}>
          {/* Same columns as the Legacy tab. "Standard" is the course's ISO
              standard; the course title is shown beneath it. */}
          <table className="w-full min-w-215 text-left text-sm">
            <thead className="bg-muted/40"><tr>
              <th className="p-2">Holder</th><th className="p-2">Certificate Number</th><th className="p-2">Unique ID</th>
              <th className="p-2">Standard</th><th className="p-2">Issued</th><th className="p-2 text-right">Actions</th>
            </tr></thead>
            <tbody>{items.map((certificate) => {
              const removed = Boolean(certificate.revokedAt);
              return (
                <tr key={certificate.id} className={`border-t align-middle ${removed ? "bg-muted/30 text-muted-foreground" : ""}`}>
                  <td className="p-2">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground">{certificate.learnerName}</span>
                      {!certificate.hasAccount && <Badge variant="outline">No account</Badge>}
                      {removed && (
                        <Badge variant="outline" className="border-destructive/40 text-destructive" title={certificate.revokedReason ?? undefined}>Removed</Badge>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">{certificate.learnerEmail ?? "No email"}</div>
                  </td>
                  <td className="p-2 font-mono text-xs">{certificate.serial}</td>
                  <td className="p-2 font-mono text-xs">{certificate.uniqueId}</td>
                  <td className="max-w-64 p-2">
                    <div className="truncate" title={certificate.standard}>{certificate.standard || "—"}</div>
                    <div className="truncate text-xs text-muted-foreground" title={certificate.courseTitle}>{certificate.courseTitle}</div>
                  </td>
                  <td className="whitespace-nowrap p-2">
                    <div>{certificate.issuedAt}</div>
                    {certificate.issuedBy && (
                      <div className="text-xs text-muted-foreground">
                        In person, by {certificate.issuedBy.name} ({certificate.issuedBy.role === "ADMIN" ? "Admin" : "Instructor"})
                      </div>
                    )}
                  </td>
                  <td className="p-2 text-right">
                    <CertificateRowActions
                      serial={certificate.serial}
                      removed={removed}
                      onEdit={() => setEditing(certificate)}
                      onRemove={() => setRevoking(certificate)}
                      onRestore={() => setRestoring(certificate)}
                    />
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}

      {data && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <AdminRowsPerPage value={pageSize} onChange={(size) => { setPageSize(size); setPage(1); }} />
          <AdminPagination page={data.page} totalPages={data.totalPages} onPageChange={setPage} total={data.total} itemLabel="certificate" />
        </div>
      )}

      {editing && <EditDialog certificate={editing} onClose={() => setEditing(null)} />}
      {revoking && <RevokeDialog certificate={revoking} onClose={() => setRevoking(null)} />}
      {restoring && <RestoreDialog certificate={restoring} onClose={() => setRestoring(null)} />}
    </CardContent></Card>
  );
}

function ReasonField({ id, label, value, onChange, placeholder }: {
  id: string; label: string; value: string; onChange: (value: string) => void; placeholder: string;
}) {
  return (
    <label htmlFor={id} className="block space-y-1 text-sm">
      <span>{label} <span className="text-destructive">*</span></span>
      <Textarea id={id} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} maxLength={500} rows={2} required />
    </label>
  );
}

function useSubmit(onClose: () => void) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(request: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    try {
      await request();
      toast.success(success);
      await queryClient.invalidateQueries({ queryKey: LIST_KEY });
      onClose();
    } catch (cause) {
      setError(getApiErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

function EditDialog({ certificate, onClose }: { certificate: IssuedCertificate; onClose: () => void }) {
  const original: EditFields = {
    learnerName: certificate.learnerName,
    serial: certificate.serial,
    uniqueId: certificate.uniqueId,
    courseNumber: certificate.courseNumber,
    courseStartDate: certificate.courseStartDate,
    courseEndDate: certificate.courseEndDate,
    issuedAt: certificate.issuedAt,
  };
  const [form, setForm] = useState<EditFields>(original);
  const [reason, setReason] = useState("");
  const { busy, error, setError, run } = useSubmit(onClose);
  const changed = (Object.keys(original) as (keyof EditFields)[]).filter((key) => form[key].trim() !== original[key]);
  const numbersChanged = changed.includes("serial") || changed.includes("uniqueId");

  function update(name: keyof EditFields, value: string) {
    setForm((previous) => ({ ...previous, [name]: value }));
    setError("");
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed.length === 0) return setError("Nothing has changed.");
    if (form.courseStartDate > form.courseEndDate || form.courseStartDate > form.issuedAt) {
      return setError("Course start must be on or before both the course end and the issue date.");
    }
    if (reason.trim().length < 5) return setError("Give a reason for this change (at least 5 characters).");
    void run(
      () => apiFetch(`/admin/certificates/${encodeURIComponent(certificate.id)}`, {
        method: "PATCH",
        body: { ...form, reason: reason.trim() },
      }),
      "Certificate updated.",
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit certificate</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-foreground">{certificate.courseTitle}</span> · {certificate.learnerEmail ?? "No email"}.
            The course title comes from the course itself.{certificate.hasAccount && " Date changes apply to this certificate only, not the learner's enrollment."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {textFields.map(({ name, label }) => (
              <label key={name} htmlFor={`issued-${name}`} className="min-w-0 space-y-1 text-sm">
                <span>{label}</span>
                <Input id={`issued-${name}`} value={form[name]} onChange={(event) => update(name, event.target.value)} maxLength={300} required />
              </label>
            ))}
            {dateFields.map(({ name, label }) => (
              <label key={name} htmlFor={`issued-${name}`} className="min-w-0 space-y-1 text-sm">
                <span>{label}</span>
                <Input id={`issued-${name}`} type="date" value={form[name]} onChange={(event) => update(name, event.target.value)} required />
              </label>
            ))}
          </div>
          {numbersChanged && (
            <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
              You are changing the Certificate Number or Unique ID. Shared links, printed copies and QR codes using the old number will stop verifying.
            </p>
          )}
          <ReasonField id="issued-edit-reason" label="Reason for change" value={reason} onChange={(value) => { setReason(value); setError(""); }} placeholder="e.g. Learner's legal name was misspelled" />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || changed.length === 0}>
              {busy && <Loader2 className="animate-spin" />}{busy ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RevokeDialog({ certificate, onClose }: { certificate: IssuedCertificate; onClose: () => void }) {
  const [confirmSerial, setConfirmSerial] = useState("");
  const [reason, setReason] = useState("");
  const { busy, error, setError, run } = useSubmit(onClose);
  const confirmed = confirmSerial.trim().toLowerCase() === certificate.serial.toLowerCase();
  const ready = confirmed && reason.trim().length >= 5;

  function revoke(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    void run(
      () => apiFetch(`/admin/certificates/${encodeURIComponent(certificate.id)}/revoke`, {
        method: "POST",
        body: { confirmSerial: confirmSerial.trim(), reason: reason.trim() },
      }),
      "Certificate removed. It no longer verifies.",
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-destructive">Remove certificate</DialogTitle>
          <DialogDescription>
            <strong className="text-foreground">{certificate.learnerName}</strong>&apos;s certificate for {certificate.courseTitle} will
            stop verifying{certificate.hasAccount ? ", its PDF will be unavailable and it will disappear from their dashboard" : " and its PDF will be unavailable"}.
            {certificate.learnerEmail ? " The learner is notified, and a" : " There is no email to notify the learner. A"} new one will not be issued. You can restore it later from the Removed filter.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={revoke} className="space-y-4">
          <label htmlFor="revoke-confirm" className="block space-y-1 text-sm">
            <span>Type <span className="select-all rounded bg-muted px-1 font-mono">{certificate.serial}</span> to confirm</span>
            <Input id="revoke-confirm" value={confirmSerial} onChange={(event) => { setConfirmSerial(event.target.value); setError(""); }} autoComplete="off" spellCheck={false} aria-invalid={confirmSerial.length > 0 && !confirmed} />
          </label>
          <ReasonField id="revoke-reason" label="Reason for removal" value={reason} onChange={(value) => { setReason(value); setError(""); }} placeholder="e.g. Issued in error / assessment misconduct" />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={!ready || busy}>
              {busy && <Loader2 className="animate-spin" />}{busy ? "Removing…" : "Remove certificate"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RestoreDialog({ certificate, onClose }: { certificate: IssuedCertificate; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const { busy, error, setError, run } = useSubmit(onClose);

  function restore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (reason.trim().length < 5) return setError("Give a reason (at least 5 characters).");
    void run(
      () => apiFetch(`/admin/certificates/${encodeURIComponent(certificate.id)}/restore`, {
        method: "POST",
        body: { reason: reason.trim() },
      }),
      "Certificate restored. It verifies again.",
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Restore certificate</DialogTitle>
          <DialogDescription>
            {certificate.learnerName}&apos;s certificate <span className="font-mono">{certificate.serial}</span> will verify again{certificate.hasAccount && " and reappear on their dashboard"}.
            {certificate.revokedReason ? <> It was removed because: “{certificate.revokedReason}”.</> : null}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={restore} className="space-y-4">
          <ReasonField id="restore-reason" label="Reason for restoring" value={reason} onChange={(value) => { setReason(value); setError(""); }} placeholder="e.g. Removed by mistake" />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || reason.trim().length < 5}>
              {busy && <Loader2 className="animate-spin" />}{busy ? "Restoring…" : "Restore certificate"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
