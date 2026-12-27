'use client';

import { useState } from 'react';
import {
  HOME_POPULAR_COURSE_LIMIT,
  HOME_TOP_COURSE_LIMIT,
  type HomeCourseRefDto,
  type HomeCoursesInput,
  type PlatformSettingsDto,
} from '@grslearning/shared';
import { useUpdateSettings } from '@/lib/api/hooks';
import { getApiErrorMessage } from '@/lib/api/errors';
import { CourseMultiSelect } from '@/components/shared/course-multi-select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ArrowDown, ArrowUp, House, Loader2, Plus, X } from 'lucide-react';
import { toast } from 'sonner';

type SectionKey = keyof HomeCoursesInput;

const SECTIONS: { key: SectionKey; title: string; limit: number; empty: string }[] = [
  {
    key: 'top',
    title: 'Top courses',
    limit: HOME_TOP_COURSE_LIMIT,
    empty: 'No courses picked. The home page shows the best-selling courses of the last 90 days.',
  },
  {
    key: 'popular',
    title: 'Popular right now',
    limit: HOME_POPULAR_COURSE_LIMIT,
    empty: 'No courses picked. The home page shows the first courses of the course list.',
  },
];

/** Admin → Settings: choose which courses the home page shows, and in what order. */
export function HomeCoursesCard({ settings }: { settings: PlatformSettingsDto }) {
  const update = useUpdateSettings();
  const [picking, setPicking] = useState<SectionKey | null>(null);
  const [draft, setDraft] = useState<string[]>([]);

  const ids = (key: SectionKey) => settings.homeCourses[key].map((c) => c.id);

  function save(next: HomeCoursesInput, message: string, after?: () => void) {
    update.mutate(
      { homeCourses: next },
      {
        onSuccess: () => {
          toast.success(message);
          after?.();
        },
        onError: (e) => toast.error(getApiErrorMessage(e)),
      },
    );
  }

  function saveSection(key: SectionKey, list: string[], message: string, after?: () => void) {
    save({ top: ids('top'), popular: ids('popular'), [key]: list }, message, after);
  }

  function move(key: SectionKey, index: number, by: -1 | 1) {
    const list = ids(key);
    const target = index + by;
    if (target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target], list[index]];
    saveSection(key, list, 'Order saved');
  }

  function openPicker(key: SectionKey) {
    setDraft(ids(key));
    setPicking(key);
  }

  const active = SECTIONS.find((s) => s.key === picking);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <House className="h-4 w-4 text-primary" /> Home page courses
        </CardTitle>
        <CardDescription>
          Choose the courses the home page shows and their order. Leave a section empty to
          keep it automatic.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {SECTIONS.map((section) => {
          const courses = settings.homeCourses[section.key];
          return (
            <div key={section.key} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-medium">
                  {section.title}{' '}
                  <span className="text-muted-foreground">
                    ({courses.length}/{section.limit})
                  </span>
                </div>
                <div className="flex gap-2">
                  {courses.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={update.isPending}
                      onClick={() => saveSection(section.key, [], `${section.title} is automatic again`)}
                    >
                      Use automatic
                    </Button>
                  )}
                  <Button variant="outline" size="sm" disabled={update.isPending} onClick={() => openPicker(section.key)}>
                    <Plus /> Choose courses
                  </Button>
                </div>
              </div>
              {courses.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                  {section.empty}
                </p>
              ) : (
                <ol className="divide-y rounded-lg border">
                  {courses.map((course, index) => (
                    <CourseRow
                      key={course.id}
                      course={course}
                      position={index + 1}
                      disabled={update.isPending}
                      isFirst={index === 0}
                      isLast={index === courses.length - 1}
                      onUp={() => move(section.key, index, -1)}
                      onDown={() => move(section.key, index, 1)}
                      onRemove={() =>
                        saveSection(
                          section.key,
                          ids(section.key).filter((id) => id !== course.id),
                          'Course removed',
                        )
                      }
                    />
                  ))}
                </ol>
              )}
            </div>
          );
        })}
      </CardContent>

      <Dialog open={!!picking} onOpenChange={(open) => !open && setPicking(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Choose courses: {active?.title}</DialogTitle>
            <DialogDescription>
              Pick up to {active?.limit} published courses. New picks are added to the end of
              the list; reorder them after saving.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium">
            {draft.length}/{active?.limit} selected
          </p>
          <CourseMultiSelect
            publicOnly
            selectedIds={draft}
            onChange={(next) => {
              if (active && next.length > active.limit) {
                toast.error(`You can pick at most ${active.limit} courses here`);
                return;
              }
              setDraft(next);
            }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPicking(null)}>
              Cancel
            </Button>
            <Button
              disabled={update.isPending}
              onClick={() => picking && saveSection(picking, draft, 'Home page courses saved', () => setPicking(null))}
            >
              {update.isPending && <Loader2 className="animate-spin" />} Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function CourseRow({
  course,
  position,
  disabled,
  isFirst,
  isLast,
  onUp,
  onDown,
  onRemove,
}: {
  course: HomeCourseRefDto;
  position: number;
  disabled: boolean;
  isFirst: boolean;
  isLast: boolean;
  onUp: () => void;
  onDown: () => void;
  onRemove: () => void;
}) {
  return (
    <li className="flex items-center gap-2 p-2 pl-3">
      <span className="w-5 shrink-0 text-sm tabular-nums text-muted-foreground">{position}.</span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm">{course.title}</p>
        {!course.available && (
          <Badge variant="secondary" className="mt-1 text-muted-foreground">
            Not shown: unpublished or not public
          </Badge>
        )}
      </div>
      <Button variant="ghost" size="icon-sm" aria-label="Move up" disabled={disabled || isFirst} onClick={onUp}>
        <ArrowUp />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Move down" disabled={disabled || isLast} onClick={onDown}>
        <ArrowDown />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Remove" disabled={disabled} onClick={onRemove}>
        <X />
      </Button>
    </li>
  );
}
