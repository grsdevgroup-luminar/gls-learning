"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { CourseSummaryDto } from "@grslearning/shared";
import { BookOpen, Check, ChevronsUpDown, Search } from "lucide-react";
import { api } from "@/lib/api/endpoints";
import { getApiErrorMessage } from "@/lib/api/errors";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { CourseArt } from "@/components/shared/course-art";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";

const PAGE_SIZE = 20;

/** Searchable dropdown for one published, public course. */
export function CourseSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: CourseSummaryDto | null;
  onChange: (course: CourseSummaryDto) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), 300);
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ["catalog", "course-select", q],
    // Admins would otherwise also get private courses.
    queryFn: () =>
      api.courses({
        q: q || undefined,
        visibility: "PUBLIC",
        page: 1,
        pageSize: PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  });
  const items = data?.items ?? [];

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSearch("");
      }}
    >
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            className="h-auto min-h-14 w-full justify-between gap-3 px-3 py-2 text-left font-normal"
          />
        }
      >
        {value ? (
          <CourseLine course={value} />
        ) : (
          <span className="flex items-center gap-3 text-muted-foreground">
            <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted">
              <BookOpen className="size-5" />
            </span>
            Choose the course you taught
          </span>
        )}
        <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--anchor-width)] gap-0 p-0">
        <div className="relative border-b p-2">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title, standard or category"
            aria-label="Search courses"
            className="search-input pl-8"
            autoFocus
          />
        </div>
        <ul
          aria-label="Courses"
          aria-busy={isFetching}
          className={`max-h-80 overflow-y-auto p-1 transition-opacity ${isFetching && !isLoading ? "opacity-60" : ""}`}
        >
          {isLoading ? (
            Array.from({ length: 4 }, (_, i) => (
              <li key={i} className="p-1">
                <Skeleton className="h-12 rounded-md" />
              </li>
            ))
          ) : error ? (
            <li role="alert" className="p-3 text-sm text-destructive">
              {getApiErrorMessage(error)}
            </li>
          ) : items.length === 0 ? (
            <li className="p-6 text-center text-sm text-muted-foreground">
              {q ? `No courses match “${q}”.` : "No published courses yet."}
            </li>
          ) : (
            items.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  aria-current={value?.id === c.id || undefined}
                  className="flex w-full items-center gap-3 rounded-md p-2 text-left outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 aria-[current]:bg-muted"
                  onClick={() => {
                    onChange(c);
                    setOpen(false);
                  }}
                >
                  <CourseLine course={c} />
                  {value?.id === c.id && (
                    <Check className="size-4 shrink-0 text-primary" />
                  )}
                </button>
              </li>
            ))
          )}
        </ul>
        {data && data.total > items.length && (
          <p className="border-t px-3 py-2 text-xs text-muted-foreground">
            Showing {items.length} of {data.total}. Search to find the rest.
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

function CourseLine({ course }: { course: CourseSummaryDto }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <CourseArt
        seed={course.thumbnail}
        title={course.title}
        iconSize={20}
        className="size-10 shrink-0 rounded-md"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {course.title}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {[course.isoStandard || course.category, course.courseNumber]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
    </span>
  );
}
