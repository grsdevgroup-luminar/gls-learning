"use client";

import { QuizEditor, emptyQuiz } from "@/components/shared/quiz-editor";
import { VideoUpload } from "@/components/shared/video-upload";
import { LessonResources } from "./lesson-resources";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import type { BLesson, BuilderLessonType } from "./course-builder.types";
import { articleDurationSec, isTemp, quizDurationSec } from "./course-builder.utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowDown, ArrowUp, Eye, FileText, GripVertical, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type LessonTypeOption = { value: BuilderLessonType; label: string };

export function LessonEditor({ courseId, sectionId, lesson, lessonTypes, patchLesson, setLessonType, removeLesson, issue, canMoveUp, canMoveDown, dragging, canDrop, dropTarget, onMoveUp, onMoveDown, onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop }: { courseId?: string; sectionId: string; lesson: BLesson; lessonTypes: LessonTypeOption[]; patchLesson: (sectionId: string, lessonId: string, patch: Partial<BLesson>) => void; setLessonType: (sectionId: string, lessonId: string, type: BuilderLessonType) => void; removeLesson: (sectionId: string, lessonId: string) => void; issue?: string; canMoveUp: boolean; canMoveDown: boolean; dragging: boolean; canDrop: boolean; dropTarget: boolean; onMoveUp: () => void; onMoveDown: () => void; onDragStart: () => void; onDragEnd: () => void; onDragOver: () => void; onDragLeave: () => void; onDrop: () => void; }) {
  return (                          <div
                            key={lesson.id}
                            id={`course-lesson-${lesson.id}`}
                            className={cn("min-w-0 max-w-full scroll-mt-24 rounded-lg border bg-card p-3", issue && "border-destructive/70 ring-1 ring-destructive/30", dragging && "opacity-50", dropTarget && "ring-2 ring-primary")}
                            onDragOver={(e) => {
                              if (!canDrop) return;
                              e.preventDefault();
                              e.stopPropagation();
                              onDragOver();
                            }}
                            onDragLeave={(e) => {
                              if (!e.currentTarget.contains(e.relatedTarget as Node)) onDragLeave();
                            }}
                            onDrop={(e) => {
                              if (!canDrop) return;
                              e.preventDefault();
                              e.stopPropagation();
                              onDrop();
                            }}
                          >
                            <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                              <div className="flex min-w-0 flex-1 items-center gap-1">
                                <span
                                  draggable
                                  onDragStart={(e) => {
                                    e.stopPropagation();
                                    e.dataTransfer.effectAllowed = "move";
                                    e.dataTransfer.setData("text/plain", lesson.id);
                                    onDragStart();
                                  }}
                                  onDragEnd={(e) => { e.stopPropagation(); onDragEnd(); }}
                                  title="Drag to reorder lesson"
                                  aria-label="Drag to reorder lesson"
                                  className="shrink-0 cursor-grab active:cursor-grabbing"
                                >
                                  <GripVertical className="h-4 w-4 text-muted-foreground" />
                                </span>
                              <Input
                                value={lesson.title}
                                onChange={(e) =>
                                  patchLesson(sectionId, lesson.id, {
                                    title: e.target.value,
                                  })
                                }
                                className="h-8 min-w-0 flex-1"
                                placeholder="Lesson title"
                              />
                              </div>
                              <Select
                                value={lesson.type}
                                onValueChange={(v) =>
                                  v &&
                                  setLessonType(
                                    sectionId,
                                    lesson.id,
                                    v as BuilderLessonType,
                                  )
                                }
                              >
                                <SelectTrigger className="h-8 w-full shrink-0 sm:w-28">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {lessonTypes.map((t) => (
                                    <SelectItem key={t.value} value={t.value}>
                                      {t.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <label className="flex shrink-0 items-center justify-between gap-1.5 text-xs text-muted-foreground sm:justify-start">
                                <Eye className="h-3.5 w-3.5" /> Preview
                                <Switch
                                  size="sm"
                                  checked={lesson.preview}
                                  onCheckedChange={() =>
                                    patchLesson(sectionId, lesson.id, {
                                      preview: !lesson.preview,
                                    })
                                  }
                                />
                              </label>
                              <div className="flex shrink-0 items-center self-end sm:self-auto">
                                <Button type="button" size="icon-sm" variant="ghost" onClick={onMoveUp} disabled={!canMoveUp} aria-label={`Move ${lesson.title || "lesson"} up`} title="Move lesson up"><ArrowUp className="h-4 w-4" /></Button>
                                <Button type="button" size="icon-sm" variant="ghost" onClick={onMoveDown} disabled={!canMoveDown} aria-label={`Move ${lesson.title || "lesson"} down`} title="Move lesson down"><ArrowDown className="h-4 w-4" /></Button>
                              <ConfirmDialog
                                trigger={
                                  <Button
                                    size="icon-sm"
                                    variant="ghost"
                                    aria-label="Remove lesson"
                                    className="self-end sm:self-auto"
                                  >
                                    <Trash2 className="h-4 w-4 text-muted-foreground" />
                                  </Button>
                                }
                                title="Remove this lesson?"
                                description="This can't be undone."
                                confirmLabel="Remove"
                                onConfirm={() => removeLesson(sectionId, lesson.id)}
                              />
                              </div>
                            </div>
                            {issue && <p className="mt-2 text-xs font-medium text-destructive" role="alert">Needs content: {issue}</p>}
                            <div className="mt-2">
                              {lesson.type === "quiz" ? (
                                <QuizEditor
                                  quiz={lesson.quiz ?? emptyQuiz()}
                                  onChange={(quiz) =>
                                    patchLesson(sectionId, lesson.id, {
                                      quiz,
                                      quizDirty: true,
                                      durationSec: quizDurationSec(quiz),
                                    })
                                  }
                                />
                              ) : lesson.type === "video" ? (
                                <VideoUpload
                                  compact
                                  courseId={courseId}
                                  lessonId={lesson.id}
                                  initiallyUploaded={
                                    lesson.hasVideo && !lesson.replacingVideo
                                  }
                                  initialUploadId={lesson.uploadId}
                                  replacingVideo={lesson.replacingVideo}
                                  committedVideo={
                                    lesson.cfVideoUid
                                      ? {
                                          uid: lesson.cfVideoUid,
                                          uploadId: lesson.uploadId,
                                          label: lesson.videoLabel ?? undefined,
                                        }
                                      : null
                                  }
                                  onReplaceRequested={() =>
                                    patchLesson(sectionId, lesson.id, {
                                      replacingVideo: true,
                                    })
                                  }
                                  onReplaceCancelled={() =>
                                    patchLesson(sectionId, lesson.id, {
                                      replacingVideo: false,
                                    })
                                  }
                                  onUploaded={({
                                    uploadId,
                                    uid,
                                    filename,
                                    durationSec,
                                  }) =>
                                    patchLesson(sectionId, lesson.id, {
                                      cfVideoUid: uid,
                                      uploadId,
                                      hasVideo: true,
                                      replacingVideo: false,
                                      videoLabel: filename,
                                      ...(durationSec ? { durationSec } : {}),
                                    })
                                  }
                                />
                              ) : (
                                <Textarea
                                  value={lesson.articleContent}
                                  onChange={(e) =>
                                    patchLesson(sectionId, lesson.id, {
                                      articleContent: e.target.value,
                                      durationSec: articleDurationSec(
                                        e.target.value,
                                      ),
                                    })
                                  }
                                  placeholder="Write the article content students will read for this lesson…"
                                  className="h-48 min-h-48 max-h-48 resize-none overflow-y-auto text-sm"
                                />
                              )}
                            </div>
                            {lesson.type === "video" && (
                              <div className="mt-4 rounded-lg border border-dashed p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <Label className="text-sm">
                                      Featured PowerPoint slides (Optional)
                                    </Label>
                                    <p className="text-xs text-muted-foreground">
                                      Attach one .pptx to show in Slides mode.
                                      Add other files under Downloadable resources.
                                    </p>
                                  </div>
                                  <label
                                    htmlFor={`pptx-upload-${lesson.id}`}
                                    className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm font-medium shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground"
                                  >
                                    <Upload className="h-4 w-4" />
                                    Choose PowerPoint
                                  </label>
                                  <input
                                    id={`pptx-upload-${lesson.id}`}
                                    className="hidden"
                                    type="file"
                                    accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                                    onChange={(e) => {
                                      const file = e.target.files?.[0];
                                      if (!file) {
                                        e.currentTarget.value = "";
                                        return;
                                      }
                                      if (
                                        !file.name
                                          .toLowerCase()
                                          .endsWith(".pptx") ||
                                        file.type !==
                                          "application/vnd.openxmlformats-officedocument.presentationml.presentation"
                                      ) {
                                        toast.error(
                                          "Only .pptx PowerPoint files are supported.",
                                        );
                                        e.currentTarget.value = "";
                                        return;
                                      }
                                      patchLesson(sectionId, lesson.id, {
                                        pendingPptxFile: file,
                                        pptxName: file.name,
                                        removePptx: false,
                                      });
                                    }}
                                  />
                                </div>
                                {lesson.pptxName && (
                                  <div className="mt-2 flex items-center gap-2 text-xs">
                                    <FileText className="h-4 w-4 text-primary" />
                                    <span className="flex-1 truncate">
                                      Current: {lesson.pptxName}
                                    </span>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() =>
                                        patchLesson(sectionId, lesson.id, {
                                          pendingPptxFile: null,
                                          pptxName: null,
                                          removePptx: true,
                                        })
                                      }
                                    >
                                      Remove
                                    </Button>
                                  </div>
                                )}
                              </div>
                            )}
                            <LessonResources
                              lessonId={lesson.id}
                              isNew={isTemp(lesson.id)}
                              resources={lesson.resources}
                              onChange={(resources) =>
                                patchLesson(sectionId, lesson.id, { resources })
                              }
                              pendingFiles={lesson.pendingResourceFiles}
                              onPendingUpload={(file) =>
                                patchLesson(sectionId, lesson.id, {
                                  pendingResourceFiles: [
                                    ...lesson.pendingResourceFiles,
                                    file,
                                  ],
                                })
                              }
                              onRemovePendingUpload={(index) =>
                                patchLesson(sectionId, lesson.id, {
                                  pendingResourceFiles:
                                    lesson.pendingResourceFiles.filter(
                                      (_, i) => i !== index,
                                    ),
                                })
                              }
                            />
                          </div>
  );
}
