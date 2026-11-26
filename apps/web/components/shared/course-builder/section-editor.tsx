"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { LessonEditor } from "./lesson-editor";
import type { BSection, BuilderLessonType } from "./course-builder.types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GripVertical, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";

type LessonTypeOption = { value: BuilderLessonType; label: string };

export function SectionEditor({ section, index, dragSection, dragLesson, collapsed, issues, lessonTypes, onDragStart, onDragEnd, onDrop, onMoveLesson, setDragLesson, onPatch, onRemove, onAddLesson, patchLesson, setLessonType, removeLesson, courseId }: {
  section: BSection;
  index: number;
  dragSection: number | null;
  dragLesson: { sectionId: string; index: number } | null;
  collapsed: boolean;
  issues: { lessonId: string; reason: string }[];
  lessonTypes: LessonTypeOption[];
  onDragStart: () => void;
  onDragEnd: () => void;
  onDrop: () => void;
  onMoveLesson: (sectionId: string, from: number, to: number) => void;
  setDragLesson: (value: { sectionId: string; index: number } | null) => void;
  onPatch: (id: string, patch: Partial<BSection>) => void;
  onRemove: (id: string) => void;
  onAddLesson: (id: string) => void;
  patchLesson: (sectionId: string, lessonId: string, patch: Partial<import("./course-builder.types").BLesson>) => void;
  setLessonType: (sectionId: string, lessonId: string, type: BuilderLessonType) => void;
  removeLesson: (sectionId: string, lessonId: string) => void;
  courseId?: string;
}) {
  const [dropLessonIndex, setDropLessonIndex] = useState<number | null>(null);
  return (                  <div
                    key={section.id}
                    className={cn(
                      "min-w-0 max-w-full rounded-xl border bg-muted/20 p-3",
                      dragSection === index && "opacity-50",
                    )}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={onDrop}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        draggable
                        onDragStart={onDragStart}
                        onDragEnd={onDragEnd}
                        role="button"
                        tabIndex={0}
                        aria-label="Drag to reorder section"
                        className="shrink-0 cursor-grab"
                      >
                        <GripVertical className="h-4 w-4 text-muted-foreground" />
                      </span>
                      <Input
                        value={section.title}
                        onChange={(e) =>
                          onPatch(section.id, { title: e.target.value })
                        }
                        className="h-8 min-w-0 flex-1 font-medium"
                      />
                      <ConfirmDialog
                        trigger={
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Remove section"
                          >
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        }
                        title="Remove this section?"
                        description="All of its lessons will be removed too."
                        confirmLabel="Remove"
                        onConfirm={() => onRemove(section.id)}
                      />
                    </div>

                    {!collapsed && (
                      <div className="mt-3 space-y-3 pl-0 sm:pl-6">
                        {section.lessons.map((l, li) => (
                        <LessonEditor
                          key={l.id}
                          courseId={courseId}
                          sectionId={section.id}
                          lesson={l}
                          lessonTypes={lessonTypes}
                          patchLesson={patchLesson}
                          setLessonType={setLessonType}
                          removeLesson={removeLesson}
                          issue={issues.find((issue) => issue.lessonId === l.id)?.reason}
                          canMoveUp={li > 0}
                          canMoveDown={li < section.lessons.length - 1}
                          dragging={dragLesson?.sectionId === section.id && dragLesson.index === li}
                          canDrop={dragLesson?.sectionId === section.id && dragLesson.index !== li}
                          dropTarget={dragLesson?.sectionId === section.id && dragLesson.index !== li && dropLessonIndex === li}
                          onMoveUp={() => onMoveLesson(section.id, li, li - 1)}
                          onMoveDown={() => onMoveLesson(section.id, li, li + 1)}
                          onDragStart={() => setDragLesson({ sectionId: section.id, index: li })}
                          onDragEnd={() => { setDragLesson(null); setDropLessonIndex(null); }}
                          onDragOver={() => { if (dragLesson?.sectionId === section.id) setDropLessonIndex(li); }}
                          onDragLeave={() => setDropLessonIndex((current) => current === li ? null : current)}
                          onDrop={() => {
                            if (dragLesson?.sectionId === section.id) onMoveLesson(section.id, dragLesson.index, li);
                            setDropLessonIndex(null);
                          }}
                        />
                        ))}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() => onAddLesson(section.id)}
                        >
                          <Plus /> Add lesson
                        </Button>
                      </div>
                    )}
                  </div>
  );
}
