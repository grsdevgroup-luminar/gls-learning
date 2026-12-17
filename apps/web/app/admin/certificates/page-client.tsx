"use client";

import { useState, type FormEvent } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatStandardName, LEGACY_COURSE_TYPE_PRESETS, normalizeLegacyCourseType } from "@grslearning/shared";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiFetch } from "@/lib/api/client";
import { getApiErrorMessage } from "@/lib/api/errors";
import { useDebouncedSearch } from "@/lib/use-debounced-value";
import { AdminPagination, AdminRowsPerPage } from "../_components/admin-pagination";
import { IssuedCertificates } from "./_components/issued-certificates";
import { CertificateRowActions } from "./_components/certificate-row-actions";

/** Form values; optional fields are "" when blank (the API stores them as empty). */
type CertificateFields = {
  learnerName: string;
  courseName: string;
  /** "" = no course type. A ready-made type or any custom text. */
  courseType: string;
  standard: string;
  serial: string;
  uniqueId: string;
  courseNumber: string;
  courseStartDate: string;
  courseEndDate: string;
  issuedAt: string;
  expiresAt: string;
};
type LegacyCertificate = {
  id: string;
  learnerName: string;
  courseName: string | null;
  courseType: string | null;
  standard: string | null;
  serial: string;
  uniqueId: string | null;
  courseNumber: string | null;
  courseStartDate: string;
  courseEndDate: string;
  issuedAt: string;
  expiresAt: string | null;
  source: string;
  importedAt: string;
};
type LegacyCertificatePage = {
  items: LegacyCertificate[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

const LIST_KEY = ["admin", "legacy-certificates"] as const;

const empty: CertificateFields = {
  learnerName: "", courseName: "", courseType: "", standard: "", serial: "", uniqueId: "", courseNumber: "",
  courseStartDate: "", courseEndDate: "", issuedAt: "", expiresAt: "",
};

/** Select values for "no course type" and "type my own" (they never clash with a type's text). */
const NO_COURSE_TYPE = "__none__";
const CUSTOM_COURSE_TYPE = "__custom__";
const isPresetType = (value: string) => (LEGACY_COURSE_TYPE_PRESETS as readonly string[]).includes(value);

const textFields: { name: Exclude<keyof CertificateFields, "courseType">; label: string; placeholder: string; optional?: boolean; hint?: string }[] = [
  { name: "learnerName", label: "Certificate holder", placeholder: "Full name as printed" },
  { name: "serial", label: "Certificate Number", placeholder: "e.g. GFA/G163/01" },
  { name: "courseName", label: "Course name", placeholder: "e.g. FIRST AID TRAINING", optional: true, hint: "Or give a standard below. Without a course name, the course shows as the standard." },
  { name: "standard", label: "Standard", placeholder: "e.g. ISO 9001:2015 - Quality Management", optional: true },
  { name: "uniqueId", label: "Unique ID", placeholder: "Unique ID as printed", optional: true },
  { name: "courseNumber", label: "Course Number", placeholder: "Course Number as printed", optional: true },
];

/** Problems the API would reject, caught before sending. */
function formError(form: CertificateFields) {
  if (!form.courseName.trim() && !form.standard.trim()) {
    return "Give a course name or a standard, so the certificate shows which course it is for.";
  }
  if (form.courseStartDate > form.courseEndDate || form.courseEndDate > form.issuedAt) {
    return "Course start must be on or before course end, and the issue date must follow the course end.";
  }
  if (form.expiresAt && form.expiresAt <= form.issuedAt) {
    return "The expiry date must be after the issue date.";
  }
  return "";
}

export default function CertificatesAdminPage() {
  const [tab, setTab] = useState("issued");
  return (
    <div className="w-full min-w-0 space-y-6 p-4 md:p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-bold">Certificates</h1>
        <p className="text-sm text-muted-foreground">
          Edit or remove certificates issued on this platform and those from the previous site.
        </p>
      </div>
      <Tabs value={tab} onValueChange={(value) => setTab(String(value))} className="space-y-4">
        <TabsList className="max-w-full flex-wrap group-data-horizontal/tabs:h-auto">
          <TabsTrigger value="issued">Issued certificates</TabsTrigger>
          <TabsTrigger value="legacy">Legacy certificates</TabsTrigger>
          <TabsTrigger value="add">Add legacy certificate</TabsTrigger>
        </TabsList>
        <TabsContent value="issued">
          <IssuedCertificates />
        </TabsContent>
        <TabsContent value="legacy">
          <ManageCertificates />
        </TabsContent>
        <TabsContent value="add">
          <AddCertificate onAdded={() => setTab("legacy")} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* ─── Shared field grid ──────────────────────────────────────────────── */

function CertificateFieldsGrid({
  form,
  onChange,
  idPrefix,
}: {
  form: CertificateFields;
  onChange: (name: keyof CertificateFields, value: string) => void;
  idPrefix: string;
}) {
  // One training day: a single date fills both course dates.
  const [singleDay, setSingleDay] = useState(
    form.courseStartDate !== "" && form.courseStartDate === form.courseEndDate,
  );
  // Custom course type: a saved type that isn't one of the ready-made ones.
  const [customType, setCustomType] = useState(() => !!form.courseType && !isPresetType(form.courseType));
  /** Set a course date, and fill the issue date with it while that is still empty. */
  function setCourseDate(name: "courseStartDate" | "courseEndDate", value: string) {
    onChange(name, value);
    if (singleDay) onChange(name === "courseStartDate" ? "courseEndDate" : "courseStartDate", value);
    if ((singleDay || name === "courseEndDate") && !form.issuedAt) onChange("issuedAt", value);
  }
  function toggleSingleDay(on: boolean) {
    setSingleDay(on);
    if (on && form.courseStartDate) onChange("courseEndDate", form.courseStartDate);
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {textFields.map(({ name, label, placeholder, optional, hint }) => (
        <label key={name} htmlFor={`${idPrefix}-${name}`} className="min-w-0 space-y-1 text-sm">
          <span>{label}{optional && <span className="text-muted-foreground"> (optional)</span>}</span>
          <Input
            id={`${idPrefix}-${name}`}
            value={form[name]}
            onChange={(event) => onChange(name, event.target.value)}
            // Standard: "ISO 9001:2015 - Quality" → "ISO 9001:2015 — Quality"
            onBlur={name === "standard" ? (event) => onChange(name, formatStandardName(event.target.value)) : undefined}
            placeholder={placeholder}
            maxLength={300}
            required={!optional}
          />
          {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
        </label>
      ))}

      <div className="min-w-0 space-y-1 text-sm">
        <span id={`${idPrefix}-courseType-label`}>Course type<span className="text-muted-foreground"> (optional)</span></span>
        <Select
          value={customType ? CUSTOM_COURSE_TYPE : form.courseType || NO_COURSE_TYPE}
          onValueChange={(value) => {
            const custom = value === CUSTOM_COURSE_TYPE;
            setCustomType(custom);
            onChange("courseType", custom || value === NO_COURSE_TYPE ? "" : String(value));
          }}
        >
          <SelectTrigger className="w-full" aria-labelledby={`${idPrefix}-courseType-label`}>
            <SelectValue>{customType ? "Custom type…" : form.courseType || "None"}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_COURSE_TYPE}>None</SelectItem>
            {LEGACY_COURSE_TYPE_PRESETS.map((type) => (
              <SelectItem key={type} value={type}>{type}</SelectItem>
            ))}
            <SelectItem value={CUSTOM_COURSE_TYPE}>Custom type…</SelectItem>
          </SelectContent>
        </Select>
        {customType && (
          <Input
            id={`${idPrefix}-courseType-custom`}
            aria-label="Custom course type"
            value={form.courseType}
            onChange={(event) => onChange("courseType", event.target.value)}
            // A typed "lead auditor" becomes the ready-made "Lead Auditor".
            onBlur={(event) => {
              const value = normalizeLegacyCourseType(event.target.value) ?? "";
              onChange("courseType", value);
              if (isPresetType(value)) setCustomType(false);
            }}
            placeholder="e.g. Transition Training"
            maxLength={100}
            autoFocus
          />
        )}
        <span className="block text-xs text-muted-foreground">Shown as “Course type” on the verify page. Leave as None for courses like first aid.</span>
      </div>

      <div className="flex items-center gap-2 text-sm sm:col-span-2">
        <Switch id={`${idPrefix}-single-day`} checked={singleDay} onCheckedChange={toggleSingleDay} />
        <label htmlFor={`${idPrefix}-single-day`}>Single-day training</label>
      </div>
      {singleDay ? (
        <label htmlFor={`${idPrefix}-trainingDate`} className="min-w-0 space-y-1 text-sm">
          <span>Training date</span>
          <Input id={`${idPrefix}-trainingDate`} type="date" value={form.courseStartDate} onChange={(event) => setCourseDate("courseStartDate", event.target.value)} required />
        </label>
      ) : (
        <>
          <label htmlFor={`${idPrefix}-courseStartDate`} className="min-w-0 space-y-1 text-sm">
            <span>Course start date</span>
            <Input id={`${idPrefix}-courseStartDate`} type="date" value={form.courseStartDate} onChange={(event) => setCourseDate("courseStartDate", event.target.value)} required />
          </label>
          <label htmlFor={`${idPrefix}-courseEndDate`} className="min-w-0 space-y-1 text-sm">
            <span>Course end date</span>
            <Input id={`${idPrefix}-courseEndDate`} type="date" value={form.courseEndDate} onChange={(event) => setCourseDate("courseEndDate", event.target.value)} required />
          </label>
        </>
      )}
      <label htmlFor={`${idPrefix}-issuedAt`} className="min-w-0 space-y-1 text-sm">
        <span>Issue date</span>
        <Input id={`${idPrefix}-issuedAt`} type="date" value={form.issuedAt} onChange={(event) => onChange("issuedAt", event.target.value)} required />
      </label>
      <label htmlFor={`${idPrefix}-expiresAt`} className="min-w-0 space-y-1 text-sm">
        <span>Expiry date<span className="text-muted-foreground"> (optional)</span></span>
        <Input id={`${idPrefix}-expiresAt`} type="date" value={form.expiresAt} onChange={(event) => onChange("expiresAt", event.target.value)} />
        <span className="block text-xs text-muted-foreground">Last day it is valid. Verification shows “Expired” after this date.</span>
      </label>
    </div>
  );
}

/* ─── Add tab ────────────────────────────────────────────────────────── */

function AddCertificate({ onAdded }: { onAdded: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<CertificateFields>(empty);
  const [formKey, setFormKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function update(name: keyof CertificateFields, value: string) {
    setForm((previous) => ({ ...previous, [name]: value }));
    setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = formError(form);
    if (invalid) {
      setError(invalid);
      return;
    }
    setSaving(true);
    try {
      await apiFetch<{ created: boolean }>("/admin/legacy-certificates", { method: "POST", body: form });
      toast.success("Legacy certificate added. Its Certificate Number can now be verified.");
      setForm(empty);
      setFormKey((key) => key + 1);
      await queryClient.invalidateQueries({ queryKey: LIST_KEY });
      onAdded();
    } catch (cause) {
      setError(getApiErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card><CardContent className="space-y-4 py-6">
      <div>
        <h2 className="font-semibold">Add one certificate</h2>
        <p className="text-sm text-muted-foreground">Copy each value exactly as printed on the original certificate. Leave optional fields blank if the certificate doesn’t show them.</p>
      </div>
      <form onSubmit={(event) => void save(event)} className="space-y-4">
        <CertificateFieldsGrid key={formKey} form={form} onChange={update} idPrefix="add" />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={saving}>{saving && <Loader2 className="animate-spin" />}{saving ? "Saving…" : "Add certificate"}</Button>
      </form>
    </CardContent></Card>
  );
}

/* ─── Manage tab ─────────────────────────────────────────────────────── */

function ManageCertificates() {
  const [qInput, setQInput] = useState("");
  const q = useDebouncedSearch(qInput);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [editing, setEditing] = useState<LegacyCertificate | null>(null);
  const [removing, setRemoving] = useState<LegacyCertificate | null>(null);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: [...LIST_KEY, { page, pageSize, q }],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (q) params.set("q", q);
      return apiFetch<LegacyCertificatePage>(`/admin/legacy-certificates?${params}`);
    },
    placeholderData: keepPreviousData,
  });
  const items = data?.items ?? [];

  return (
    <Card><CardContent className="space-y-4 py-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-semibold">Legacy certificates</h2>
          <p className="text-sm text-muted-foreground">Certificates from the previous site. Correct or remove one; every change needs a reason and is recorded in the audit log.</p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={qInput}
            onChange={(event) => { setQInput(event.target.value); setPage(1); }}
            placeholder="Search name, number, ID or course"
            className="pl-8"
            aria-label="Search legacy certificates"
          />
        </div>
      </div>

      {isLoading ? (
        <p className="text-sm">Loading certificates…</p>
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(error)}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{q ? `No certificates match “${q}”.` : "No legacy certificates found."}</p>
      ) : (
        <div className={`overflow-x-auto rounded-lg border transition-opacity ${isFetching ? "opacity-60" : ""}`}>
          <table className="w-full min-w-240 text-left text-sm">
            <thead className="bg-muted/40"><tr>
              <th className="p-2">Holder</th><th className="p-2">Certificate Number</th><th className="p-2">Unique ID</th>
              <th className="p-2">Type</th><th className="p-2">Course</th><th className="p-2">Issued</th><th className="p-2">Expires</th><th className="p-2 text-right">Actions</th>
            </tr></thead>
            <tbody>{items.map((certificate) => (
              <tr key={certificate.id} className="border-t align-middle">
                <td className="p-2">{certificate.learnerName}</td>
                <td className="p-2 font-mono text-xs">{certificate.serial}</td>
                <td className="p-2 font-mono text-xs">{certificate.uniqueId ?? <span className="text-muted-foreground">—</span>}</td>
                <td className="whitespace-nowrap p-2">{certificate.courseType ?? <span className="text-muted-foreground">—</span>}</td>
                <td className="max-w-64 truncate p-2" title={courseLabel(certificate)}>{courseLabel(certificate)}</td>
                <td className="whitespace-nowrap p-2">{certificate.issuedAt.slice(0, 10)}</td>
                <td className="whitespace-nowrap p-2">{certificate.expiresAt ? certificate.expiresAt.slice(0, 10) : <span className="text-muted-foreground">—</span>}</td>
                <td className="p-2 text-right">
                  <CertificateRowActions
                    serial={certificate.serial}
                    onEdit={() => setEditing(certificate)}
                    onRemove={() => setRemoving(certificate)}
                  />
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      {data && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <AdminRowsPerPage value={pageSize} onChange={(size) => { setPageSize(size); setPage(1); }} />
          <AdminPagination page={data.page} totalPages={data.totalPages} onPageChange={setPage} total={data.total} itemLabel="certificate" />
        </div>
      )}

      {editing && <EditCertificateDialog certificate={editing} onClose={() => setEditing(null)} />}
      {removing && <RemoveCertificateDialog certificate={removing} onClose={() => setRemoving(null)} />}
    </CardContent></Card>
  );
}

/** The course as verification shows it: its printed name, or else its standard. */
function courseLabel(certificate: LegacyCertificate) {
  return certificate.courseName ?? certificate.standard ?? "—";
}

function toFields(certificate: LegacyCertificate): CertificateFields {
  return {
    learnerName: certificate.learnerName,
    courseName: certificate.courseName ?? "",
    courseType: certificate.courseType ?? "",
    standard: certificate.standard ?? "",
    serial: certificate.serial,
    uniqueId: certificate.uniqueId ?? "",
    courseNumber: certificate.courseNumber ?? "",
    courseStartDate: certificate.courseStartDate.slice(0, 10),
    courseEndDate: certificate.courseEndDate.slice(0, 10),
    issuedAt: certificate.issuedAt.slice(0, 10),
    expiresAt: certificate.expiresAt ? certificate.expiresAt.slice(0, 10) : "",
  };
}

function EditCertificateDialog({ certificate, onClose }: { certificate: LegacyCertificate; onClose: () => void }) {
  const queryClient = useQueryClient();
  const original = toFields(certificate);
  const [form, setForm] = useState<CertificateFields>(original);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const changed = (Object.keys(original) as (keyof CertificateFields)[]).filter((key) => form[key].trim() !== original[key]);
  const numbersChanged = changed.includes("serial") || changed.includes("uniqueId");

  function update(name: keyof CertificateFields, value: string) {
    setForm((previous) => ({ ...previous, [name]: value }));
    setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = formError(form);
    if (invalid) return setError(invalid);
    if (changed.length === 0) return setError("Nothing has changed.");
    if (reason.trim().length < 5) return setError("Give a reason for this change (at least 5 characters).");
    setSaving(true);
    try {
      await apiFetch(`/admin/legacy-certificates/${encodeURIComponent(certificate.id)}`, {
        method: "PATCH",
        body: { ...form, reason: reason.trim() },
      });
      toast.success("Certificate updated.");
      await queryClient.invalidateQueries({ queryKey: LIST_KEY });
      onClose();
    } catch (cause) {
      setError(getApiErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit certificate</DialogTitle>
          <DialogDescription>
            Correct the details for <span className="font-mono">{certificate.serial}</span>. Copy values exactly as printed on the original certificate.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void save(event)} className="space-y-4">
          <CertificateFieldsGrid form={form} onChange={update} idPrefix="edit" />
          {numbersChanged && (
            <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
              You are changing the Certificate Number or Unique ID. Links and QR codes using the old number will stop verifying.
            </p>
          )}
          <label htmlFor="edit-reason" className="block space-y-1 text-sm">
            <span>Reason for change <span className="text-destructive">*</span></span>
            <Textarea id="edit-reason" value={reason} onChange={(event) => { setReason(event.target.value); setError(""); }} placeholder="e.g. Holder's name was misspelled on import" maxLength={500} rows={2} required />
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" disabled={saving || changed.length === 0}>
              {saving && <Loader2 className="animate-spin" />}{saving ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveCertificateDialog({ certificate, onClose }: { certificate: LegacyCertificate; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [confirmSerial, setConfirmSerial] = useState("");
  const [reason, setReason] = useState("");
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const confirmed = confirmSerial.trim().toLowerCase() === certificate.serial.toLowerCase();
  const ready = confirmed && reason.trim().length >= 5;

  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    setRemoving(true);
    try {
      await apiFetch(`/admin/legacy-certificates/${encodeURIComponent(certificate.id)}`, {
        method: "DELETE",
        body: { confirmSerial: confirmSerial.trim(), reason: reason.trim() },
      });
      toast.success("Certificate removed. It can no longer be verified.");
      await queryClient.invalidateQueries({ queryKey: LIST_KEY });
      onClose();
    } catch (cause) {
      setError(getApiErrorMessage(cause));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !removing && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-destructive">Remove certificate</DialogTitle>
          <DialogDescription>
            This permanently removes the certificate for <strong className="text-foreground">{certificate.learnerName}</strong>.
            Its Certificate Number and Unique ID will no longer verify. A copy is kept in the audit log.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void remove(event)} className="space-y-4">
          <label htmlFor="remove-confirm" className="block space-y-1 text-sm">
            <span>Type <span className="select-all rounded bg-muted px-1 font-mono">{certificate.serial}</span> to confirm</span>
            <Input id="remove-confirm" value={confirmSerial} onChange={(event) => { setConfirmSerial(event.target.value); setError(""); }} autoComplete="off" spellCheck={false} aria-invalid={confirmSerial.length > 0 && !confirmed} />
          </label>
          <label htmlFor="remove-reason" className="block space-y-1 text-sm">
            <span>Reason for removal <span className="text-destructive">*</span></span>
            <Textarea id="remove-reason" value={reason} onChange={(event) => { setReason(event.target.value); setError(""); }} placeholder="e.g. Duplicate of another record" maxLength={500} rows={2} required />
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={removing}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={!ready || removing}>
              {removing && <Loader2 className="animate-spin" />}{removing ? "Removing…" : "Remove certificate"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
