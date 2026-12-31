"use client";

import { useRef, useState, type ClipboardEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import {
  inPersonAccountQuerySchema,
  parseInPersonLearners,
  type CourseSummaryDto,
  type InPersonPreviewDto,
  type IssueInPersonCertificatesInput,
  type IssueInPersonCertificatesResultDto,
} from "@grslearning/shared";
import { api } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { CourseSelect } from "@/components/shared/course-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Row = { id: number; name: string; email: string };

const MAX_LEARNERS = 100;

/** In-person classes run outside the platform: learners get the normal,
 *  verifiable certificate, never online course access. A student account is
 *  optional: with one it lands on their dashboard, without one it is emailed
 *  or handed over by the issuer. Review first, then issue what was reviewed.
 *  Used by the instructor portal and the admin panel. */
export function InPersonTraining() {
  const [course, setCourse] = useState<CourseSummaryDto | null>(null);
  const nextId = useRef(1);
  const [learners, setLearners] = useState<Row[]>([
    { id: 0, name: "", email: "" },
  ]);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [price, setPrice] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  // The exact request that was reviewed; any edit to the form discards it.
  const [review, setReview] = useState<{
    body: IssueInPersonCertificatesInput;
    rows: InPersonPreviewDto;
  } | null>(null);
  const [result, setResult] =
    useState<IssueInPersonCertificatesResultDto | null>(null);

  const preview = useMutation({
    mutationFn: async (body: IssueInPersonCertificatesInput) => ({
      body,
      rows: await api.previewInPersonCertificates(body),
    }),
    onSuccess: setReview,
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const issue = useMutation({
    mutationFn: (body: IssueInPersonCertificatesInput) =>
      api.issueInPersonCertificates(body),
    onSuccess: (res) => {
      setReview(null);
      setResult(res);
      setLearners([newRow()]);
      if (res.issued.length)
        toast.success(
          `${res.issued.length} certificate${res.issued.length === 1 ? "" : "s"} issued`,
        );
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const busy = preview.isPending || issue.isPending;
  // Blank rows are ignored.
  const filled = learners.filter((l) => l.name.trim() || l.email.trim());
  const ready =
    course &&
    filled.length > 0 &&
    start &&
    end &&
    price !== "" &&
    Number(price) >= 0;

  function newRow(name = "", email = ""): Row {
    return { id: nextId.current++, name, email };
  }

  /** Every change to the rows goes through here, so none keeps a stale review. */
  function changeLearners(change: (rows: Row[]) => Row[]) {
    setLearners(change);
    setReview(null);
    setErrors([]);
  }

  /** A list pasted into any field (from a spreadsheet, email or document)
   *  becomes one row per learner. A single value pastes as normal. */
  function pasteList(e: ClipboardEvent<HTMLInputElement>, rowId: number) {
    const text = e.clipboardData.getData("text").trim();
    if (!/[\n\t]/.test(text)) return;
    e.preventDefault();
    const pasted = parseInPersonLearners(text);
    changeLearners((rows) => {
      const at = rows.findIndex((r) => r.id === rowId);
      const blank = !rows[at]?.name.trim() && !rows[at]?.email.trim();
      const added = pasted.learners.map((l) => newRow(l.name, l.email ?? ""));
      const next = [...rows];
      next.splice(blank ? at : at + 1, blank && added.length ? 1 : 0, ...added);
      return next;
    });
    setErrors(pasted.errors.map((message) => `Not added: ${message}`));
  }

  function reviewLearners() {
    setResult(null);
    if (filled.length > MAX_LEARNERS) {
      setErrors([`Add at most ${MAX_LEARNERS} learners at a time.`]);
      return;
    }
    setErrors([]);
    if (!course) return;
    preview.mutate({
      courseId: course.id,
      learners: filled.map((l) => ({
        name: l.name.trim(),
        email: l.email.trim() || null,
      })),
      courseStartDate: start,
      courseEndDate: end,
      soldPriceCents: Math.round(Number(price) * 100),
    });
  }

  const toIssue = review?.rows.filter((r) => r.outcome !== "skip").length ?? 0;

  return (
    <div className="max-w-5xl space-y-6 p-6 md:p-8">
      <header>
        <h1 className="font-heading text-2xl font-bold tracking-tight">
          In-person training
        </h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Taught the class in person? Issue certificates here. Learners don&apos;t
          need an account to have or verify a certificate. This does not give
          them online access to the course.
        </p>
      </header>

      <form
        onChange={() => setReview(null)}
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) reviewLearners();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="course">Course</Label>
          <CourseSelect
            id="course"
            value={course}
            onChange={(c) => {
              setCourse(c);
              setReview(null);
            }}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="start">Start date</Label>
            <Input
              id="start"
              type="date"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="end">End date</Label>
            <Input
              id="end"
              type="date"
              required
              min={start || undefined}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="price">Sold price per learner (AUD)</Label>
            <Input
              id="price"
              type="number"
              required
              min={0}
              step="0.01"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </div>
        </div>

        <fieldset className="min-w-0 space-y-3">
          <legend className="text-sm font-medium">Learners</legend>
          <p className="text-xs text-muted-foreground">
            The name is printed on the certificate. The email is optional. You
            can also paste a list with names and emails into any row.
          </p>
          <ul className="space-y-3 sm:space-y-2">
            {learners.map((l, n) => (
              <LearnerRow
                key={l.id}
                row={l}
                number={n + 1}
                onChange={(patch) =>
                  changeLearners((rows) =>
                    rows.map((r) => (r.id === l.id ? { ...r, ...patch } : r)),
                  )
                }
                onPaste={(e) => pasteList(e, l.id)}
                onRemove={
                  learners.length > 1
                    ? () =>
                        changeLearners((rows) =>
                          rows.filter((r) => r.id !== l.id),
                        )
                    : undefined
                }
              />
            ))}
          </ul>
          {errors.length > 0 && (
            <ul role="alert" className="space-y-1 text-sm text-destructive">
              {errors.map((e, n) => (
                <li key={n}>{e}</li>
              ))}
            </ul>
          )}
          <Button
            type="button"
            variant="outline"
            disabled={learners.length >= MAX_LEARNERS}
            onClick={() => changeLearners((rows) => [...rows, newRow()])}
          >
            <Plus className="h-4 w-4" /> Add learner
          </Button>
        </fieldset>

        <Button
          type="submit"
          variant={review ? "outline" : "default"}
          disabled={!ready || busy}
        >
          {preview.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          Review learners
        </Button>
      </form>

      {review && (
        <section aria-labelledby="review-heading" className="space-y-4">
          <div>
            <h2 id="review-heading" className="font-semibold">
              Check before issuing
            </h2>
            <p className="text-sm text-muted-foreground">
              Learners with an account get their account name printed. Other
              names are printed exactly as shown. Emails go out as soon as you
              issue.
            </p>
          </div>
          <ul className="divide-y rounded-lg border">
            {review.rows.map((r, n) => (
              <li
                key={n}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3 text-sm"
              >
                <LearnerLabel {...r} />
                <span className="flex items-center gap-2 text-muted-foreground">
                  {r.outcome === "account" ? (
                    <>
                      <Badge>Has an account</Badge> Goes to their dashboard
                      and email
                    </>
                  ) : r.outcome === "guest" ? (
                    <>
                      <Badge variant="outline">No account</Badge>
                      {r.email
                        ? "Will be emailed"
                        : "No email: you give them the number"}
                    </>
                  ) : (
                    <>
                      <Badge variant="destructive">Skipped</Badge> {r.reason}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            disabled={!toIssue || busy}
            onClick={() => issue.mutate(review.body)}
          >
            {issue.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Issue {toIssue} certificate{toIssue === 1 ? "" : "s"}
          </Button>
        </section>
      )}

      {result && (
        <section aria-labelledby="result-heading" className="space-y-4">
          <h2 id="result-heading" className="font-semibold">
            Issued certificates
          </h2>
          <ul className="divide-y rounded-lg border">
            {result.issued.map((r) => (
              <li
                key={r.serial}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3 text-sm"
              >
                <LearnerLabel {...r} />
                <span className="flex items-center gap-4">
                  <span className="font-mono text-xs">{r.serial}</span>
                  <a
                    className="text-primary hover:underline"
                    href={`/verify/${encodeURIComponent(r.serial)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Verify
                  </a>
                  <a
                    className="text-primary hover:underline"
                    href={`/api/certificates/${encodeURIComponent(r.serial)}/pdf`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    PDF
                  </a>
                </span>
              </li>
            ))}
            {result.skipped.map((r, n) => (
              <li
                key={`skipped-${n}`}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3 text-sm"
              >
                <LearnerLabel {...r} />
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Badge variant="destructive">Skipped</Badge> {r.reason}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** One learner: name, optional email, and whether that email has an account. */
function LearnerRow({
  row,
  number,
  onChange,
  onPaste,
  onRemove,
}: {
  row: Row;
  number: number;
  onChange: (patch: Partial<Row>) => void;
  onPaste: (e: ClipboardEvent<HTMLInputElement>) => void;
  onRemove?: () => void;
}) {
  const typed = row.email.trim().toLowerCase();
  const email = useDebouncedValue(typed, 400);
  const valid = inPersonAccountQuerySchema.safeParse({ email }).success;
  const account = useQuery({
    queryKey: ["in-person-account", email],
    queryFn: () => api.inPersonAccount(email),
    enabled: valid,
    staleTime: 60_000,
  });
  // Nothing is claimed about an email that is still being typed.
  const settled = typed === email;
  const hasAccount = settled && valid ? account.data?.hasAccount : undefined;
  const invalid = settled && !!email && !valid;

  return (
    <li className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_11rem_auto] sm:items-center sm:border-0 sm:p-0">
      <Input
        aria-label={`Learner ${number} name`}
        placeholder={hasAccount ? "Name comes from their account" : "Full name"}
        autoComplete="off"
        maxLength={120}
        value={hasAccount ? "" : row.name}
        disabled={hasAccount}
        required={hasAccount === false}
        onChange={(e) => onChange({ name: e.target.value })}
        onPaste={onPaste}
      />
      <Input
        type="email"
        aria-label={`Learner ${number} email (optional)`}
        placeholder="Email (optional)"
        autoComplete="off"
        value={row.email}
        aria-invalid={invalid || undefined}
        aria-describedby={`learner-${row.id}-status`}
        onChange={(e) => onChange({ email: e.target.value })}
        onPaste={onPaste}
      />
      <span
        id={`learner-${row.id}-status`}
        aria-live="polite"
        className="flex items-center text-xs text-muted-foreground"
      >
        {!typed ? (
          row.name.trim() && "No email"
        ) : invalid ? (
          <span className="text-destructive">Check this email</span>
        ) : hasAccount === true ? (
          <Badge>Has an account</Badge>
        ) : hasAccount === false ? (
          <Badge variant="outline">No student account</Badge>
        ) : account.isError ? (
          "Couldn’t check"
        ) : (
          "Checking…"
        )}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={`Remove learner ${number}`}
        className={onRemove ? "justify-self-end" : "invisible"}
        onClick={onRemove}
      >
        <X className="h-4 w-4" />
      </Button>
    </li>
  );
}

function LearnerLabel({ name, email }: { name: string; email: string | null }) {
  return (
    <span className="min-w-0 break-words">
      <span className="font-medium">{name || email}</span>
      {name && email && (
        <span className="ml-2 text-muted-foreground">{email}</span>
      )}
    </span>
  );
}
