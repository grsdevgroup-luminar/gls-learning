"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api/client";
import { getApiErrorMessage } from "@/lib/api/errors";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

type CertificateFields = {
  learnerName: string;
  standard: string;
  serial: string;
  uniqueId: string;
  courseNumber: string;
  courseStartDate: string;
  courseEndDate: string;
  issuedAt: string;
};
type LegacyCertificate = CertificateFields & { source: string; importedAt: string };

const empty: CertificateFields = {
  learnerName: "", standard: "", serial: "", uniqueId: "", courseNumber: "",
  courseStartDate: "", courseEndDate: "", issuedAt: "",
};

const textFields: { name: keyof CertificateFields; label: string; placeholder: string }[] = [
  { name: "learnerName", label: "Certificate holder", placeholder: "Full name as printed" },
  { name: "standard", label: "Standard", placeholder: "Standard and title as printed" },
  { name: "serial", label: "Certificate Number", placeholder: "Certificate Number as printed" },
  { name: "uniqueId", label: "Unique ID", placeholder: "Unique ID as printed" },
  { name: "courseNumber", label: "Course Number", placeholder: "Course Number as printed" },
];

export default function LegacyCertificatesPage() {
  const [form, setForm] = useState<CertificateFields>(empty);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { data: certificates = [], isLoading: loadingList, error: listError, refetch } = useQuery({
    queryKey: ["admin", "legacy-certificates"],
    queryFn: () => apiFetch<LegacyCertificate[]>("/admin/legacy-certificates"),
  });

  function update(name: keyof CertificateFields, value: string) {
    setForm((previous) => ({ ...previous, [name]: value }));
    setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (form.courseStartDate > form.courseEndDate || form.courseEndDate > form.issuedAt) {
      setError("Course start must be on or before course end, and the issue date must follow the course end.");
      return;
    }
    setSaving(true);
    try {
      await apiFetch<{ created: boolean }>("/admin/legacy-certificates", {
        method: "POST", body: form,
      });
      toast.success("Legacy certificate added. Its Certificate Number can now be verified.");
      setForm(empty);
      await refetch();
    } catch (cause) {
      setError(getApiErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="w-full min-w-0 space-y-6 p-4 md:p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-bold">Legacy certificates</h1>
        <p className="text-sm text-muted-foreground">Add a certificate issued by the previous site. Bulk migration is handled by a separate script.</p>
      </div>
      <Card><CardContent className="space-y-4 py-6">
        <div>
          <h2 className="font-semibold">Add one certificate</h2>
          <p className="text-sm text-muted-foreground">Copy each value exactly as printed on the original certificate. All fields are required.</p>
        </div>
        <form onSubmit={(event) => void save(event)} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {textFields.map(({ name, label, placeholder }) => (
              <label key={name} className="min-w-0 space-y-1 text-sm">
                <span>{label}</span>
                <Input value={form[name]} onChange={(event) => update(name, event.target.value)} placeholder={placeholder} maxLength={300} required />
              </label>
            ))}
            {([
              ["courseStartDate", "Course start date"],
              ["courseEndDate", "Course end date"],
              ["issuedAt", "Issue date"],
            ] as const).map(([name, label]) => (
              <label key={name} className="min-w-0 space-y-1 text-sm">
                <span>{label}</span>
                <Input type="date" value={form[name]} onChange={(event) => update(name, event.target.value)} required />
              </label>
            ))}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={saving}>{saving && <Loader2 className="animate-spin" />}{saving ? "Saving…" : "Add certificate"}</Button>
        </form>
      </CardContent></Card>
      <Card><CardContent className="space-y-3 py-6">
        <div>
          <h2 className="font-semibold">Imported certificates</h2>
          <p className="text-sm text-muted-foreground">Most recent 100 records, including certificates added by script.</p>
        </div>
        {loadingList ? <p className="text-sm">Loading certificates…</p> : listError ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(listError)}</p> : certificates.length === 0 ? <p className="text-sm text-muted-foreground">No legacy certificates found.</p> : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="bg-muted/40"><tr>
                <th className="p-2">Holder</th><th className="p-2">Unique ID</th><th className="p-2">Certificate Number</th>
                <th className="p-2">Standard</th><th className="p-2">Issued</th><th className="p-2">Verify</th>
              </tr></thead>
              <tbody>{certificates.map((certificate) => <tr key={certificate.uniqueId} className="border-t">
                <td className="p-2">{certificate.learnerName}</td>
                <td className="p-2 font-mono text-xs">{certificate.uniqueId}</td>
                <td className="p-2 font-mono text-xs">{certificate.serial}</td>
                <td className="p-2">{certificate.standard}</td>
                <td className="p-2">{certificate.issuedAt.slice(0, 10)}</td>
                <td className="p-2"><Link className="text-primary underline" href={`/verify/${encodeURIComponent(certificate.serial)}`}>Open</Link></td>
              </tr>)}</tbody>
            </table>
          </div>
        )}
      </CardContent></Card>
    </div>
  );
}
