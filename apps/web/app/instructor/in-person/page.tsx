"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApprovalGate } from "../_components/approval-gate";

/** In-person classes run outside the platform: learners get the normal,
 *  verifiable certificate and a notification, never online course access. */
export default function InstructorInPersonPage() {
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), 300);
  const [course, setCourse] = useState<{ id: string; title: string } | null>(
    null,
  );
  const [emails, setEmails] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [price, setPrice] = useState("");

  const courses = useQuery({
    queryKey: ["catalog", "in-person", q],
    queryFn: () => api.courses({ q: q || undefined, page: 1, pageSize: 20 }),
  });

  const issue = useMutation({
    mutationFn: () =>
      api.issueInPersonCertificates({
        courseId: course!.id,
        emails: emails.split(/[\s,;]+/).filter(Boolean),
        courseStartDate: start,
        courseEndDate: end,
        soldPriceCents: Math.round(Number(price) * 100),
      }),
    onSuccess: (res) => {
      if (res.issued.length) {
        toast.success(
          `${res.issued.length} certificate${res.issued.length === 1 ? "" : "s"} issued`,
        );
        setEmails("");
      }
      for (const s of res.skipped)
        toast.warning(s.email, { description: s.reason });
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });

  const ready =
    course &&
    emails.trim() &&
    start &&
    end &&
    price !== "" &&
    Number(price) >= 0;

  return (
    <ApprovalGate>
      <div className="max-w-6xl space-y-6 p-6 md:p-8">
        <header>
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            In-person training
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Taught the class in person? Issue certificates here. Learners are
            notified and can verify their certificate as usual. This does not
            give them online access to the course.
          </p>
        </header>

        <form
          className="grid gap-6 lg:grid-cols-2 lg:gap-8"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) issue.mutate();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="course-search">Course</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="course-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search courses"
                className="pl-9"
              />
            </div>
            <ul
              className="max-h-60 divide-y overflow-auto rounded-lg border lg:max-h-[22rem]"
              role="listbox"
              aria-label="Courses"
            >
              {courses.isLoading ? (
                <li className="p-3 text-sm text-muted-foreground">Loading…</li>
              ) : !courses.data?.items.length ? (
                <li className="p-3 text-sm text-muted-foreground">
                  No courses found.
                </li>
              ) : (
                courses.data.items.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={course?.id === c.id}
                      onClick={() => setCourse({ id: c.id, title: c.title })}
                      className={`w-full px-3 py-2 text-left text-sm hover:bg-muted ${course?.id === c.id ? "bg-muted font-medium" : ""}`}
                    >
                      {c.title}
                    </button>
                  </li>
                ))
              )}
            </ul>
            {course && (
              <p className="text-xs text-muted-foreground">
                Selected: {course.title}
              </p>
            )}
          </div>

          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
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
              <div className="space-y-2 sm:col-span-2">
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

            <div className="space-y-2">
              <Label htmlFor="emails">Learner emails</Label>
              <Textarea
                id="emails"
                required
                rows={7}
                value={emails}
                onChange={(e) => setEmails(e.target.value)}
                placeholder="One per line. Each learner needs a student account."
              />
            </div>

            <Button type="submit" disabled={!ready || issue.isPending}>
              {issue.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Issue certificates
            </Button>
          </div>
        </form>
      </div>
    </ApprovalGate>
  );
}
