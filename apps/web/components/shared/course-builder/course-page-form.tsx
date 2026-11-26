"use client";

import { COURSE_BULLET_LIMITS, COURSE_PAGE_LIMITS, type CoursePageContent } from "@grslearning/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { FormattedCourseTextarea } from "@/components/shared/formatted-course-textarea";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type ListKey = "audience" | "outcomes" | "competencyUnits";
const lists: { key: ListKey; title: string; hint: string }[] = [
  { key: "audience", title: "Who this course is for", hint: "One audience group per line" },
  { key: "outcomes", title: "What students will be able to do", hint: "One outcome per line" },
  { key: "competencyUnits", title: "Skills covered", hint: "List the main skills taught, one per line. For example: Audit planning" },
];

function warnWhenExceeded(label: string, before: number, after: number, limit: number, unit = "characters") {
  if (before <= limit && after > limit) {
    toast.error(`${label} exceeds ${limit} ${unit}. Shorten it before saving.`);
  }
}

function LineField({ id, label, value, onChange, placeholder, maxCharacters, maxItems }: {
  id: string; label: string; value: string[]; onChange: (value: string[]) => void;
  placeholder: string; maxCharacters: number; maxItems: number;
}) {
  const longest = Math.max(0, ...value.map((line) => line.trim().length));
  const count = value.filter((line) => line.trim()).length;
  const tooLong = longest > maxCharacters;
  const tooMany = count > maxItems;
  return <div className="space-y-1.5">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <Label htmlFor={id}>{label}</Label>
      <span className={cn("text-xs tabular-nums text-muted-foreground", (tooLong || tooMany) && "font-medium text-destructive")}>
        {longest}/{maxCharacters} per line · {count}/{maxItems} lines
      </span>
    </div>
    <Textarea id={id} value={value.join("\n")} aria-invalid={tooLong || tooMany}
      onChange={(event) => {
        const next = event.target.value.split("\n");
        const nextLongest = Math.max(0, ...next.map((line) => line.trim().length));
        warnWhenExceeded(label, longest, nextLongest, maxCharacters, "characters per line");
        warnWhenExceeded(label, count, next.filter((line) => line.trim()).length, maxItems, "lines");
        onChange(next);
      }}
      placeholder={placeholder} className="h-24 min-h-24 max-h-24 resize-none overflow-y-auto" />
    {(tooLong || tooMany) && <p className="text-xs text-destructive" role="alert">
      {tooLong ? `Shorten a line to ${maxCharacters} characters or fewer.` : `Use ${maxItems} lines or fewer.`}
    </p>}
  </div>;
}

export function CoursePageForm({ value, onChange, whatYouLearn, onWhatYouLearnChange, requirements, onRequirementsChange }: {
  value: CoursePageContent;
  onChange: (value: CoursePageContent) => void;
  whatYouLearn: string[];
  onWhatYouLearnChange: (value: string[]) => void;
  requirements: string[];
  onRequirementsChange: (value: string[]) => void;
}) {
  const patch = <K extends keyof CoursePageContent>(key: K, next: CoursePageContent[K]) => onChange({ ...value, [key]: next });
  return (
    <Card className="min-w-0 max-w-full">
      <CardHeader>
        <CardTitle className="text-base">Course page content</CardTitle>
        <p className="text-xs text-muted-foreground">Optional. Empty sections stay hidden on the public page. Describe only access, assessment, and certificates this course actually provides.</p>
      </CardHeader>
      <CardContent className="min-w-0 space-y-5">
        <LineField id="page-whatYouLearn" label="What students will learn" value={whatYouLearn} onChange={onWhatYouLearnChange}
          placeholder="One learning point per line" maxCharacters={COURSE_BULLET_LIMITS.characters} maxItems={COURSE_BULLET_LIMITS.items} />
        <LineField id="page-requirements" label="Prerequisites" value={requirements} onChange={onRequirementsChange}
          placeholder="One requirement per line; leave empty if none are listed" maxCharacters={COURSE_BULLET_LIMITS.characters} maxItems={COURSE_BULLET_LIMITS.items} />
        {lists.map(({ key, title, hint }) => (
          <LineField key={key} id={`page-${key}`} label={title} value={value[key]} onChange={(next) => patch(key, next)}
            placeholder={hint} maxCharacters={COURSE_PAGE_LIMITS.listItemCharacters} maxItems={COURSE_PAGE_LIMITS.listItems} />
        ))}
        {(["assessment", "certificate"] as const).map((key) => (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={`page-${key}`}>{key === "assessment" ? "Assessment details" : "Certificate details"}</Label>
            <FormattedCourseTextarea id={`page-${key}`} label={key === "assessment" ? "Assessment details" : "Certificate details"} value={value[key]} onChange={(next) => {
              warnWhenExceeded(key === "assessment" ? "Assessment details" : "Certificate details", value[key].length, next.length,
                key === "assessment" ? COURSE_PAGE_LIMITS.assessmentCharacters : COURSE_PAGE_LIMITS.certificateCharacters);
              patch(key, next);
            }} allowOverLimit invalid={value[key].length > (key === "assessment" ? COURSE_PAGE_LIMITS.assessmentCharacters : COURSE_PAGE_LIMITS.certificateCharacters)}
              placeholder={key === "assessment" ? "How this course assesses students" : "Certificate available for this course"}
              maxLength={key === "assessment" ? COURSE_PAGE_LIMITS.assessmentCharacters : COURSE_PAGE_LIMITS.certificateCharacters}
              className="h-24 min-h-24 max-h-24 resize-none overflow-y-auto" />
            {value[key].length > (key === "assessment" ? COURSE_PAGE_LIMITS.assessmentCharacters : COURSE_PAGE_LIMITS.certificateCharacters) &&
              <p className="text-xs text-destructive" role="alert">Shorten this text before saving.</p>}
          </div>
        ))}
        <div id="page-faqs" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <Label>Common questions</Label>
            <span className="text-xs tabular-nums text-muted-foreground">{value.faqs.length}/{COURSE_PAGE_LIMITS.faqItems} questions</span>
          </div>
          {value.faqs.map((faq, index) => (
            <div key={index} className="min-w-0 space-y-2 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={`page-faq-${index}-question`}>Question {index + 1}</Label>
                <span className={cn("text-xs tabular-nums text-muted-foreground", faq.question.length > COURSE_PAGE_LIMITS.faqQuestionCharacters && "font-medium text-destructive")}>
                  {faq.question.length}/{COURSE_PAGE_LIMITS.faqQuestionCharacters}
                </span>
              </div>
              <Input id={`page-faq-${index}-question`} placeholder="Question" value={faq.question}
                aria-invalid={faq.question.length > COURSE_PAGE_LIMITS.faqQuestionCharacters}
                onChange={(event) => {
                  warnWhenExceeded(`Question ${index + 1}`, faq.question.length, event.target.value.length, COURSE_PAGE_LIMITS.faqQuestionCharacters);
                  patch("faqs", value.faqs.map((item, i) => i === index ? { ...item, question: event.target.value } : item));
                }} />
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={`page-faq-${index}-answer`}>Answer {index + 1}</Label>
                <span className={cn("text-xs tabular-nums text-muted-foreground", faq.answer.length > COURSE_PAGE_LIMITS.faqAnswerCharacters && "font-medium text-destructive")}>
                  {faq.answer.length}/{COURSE_PAGE_LIMITS.faqAnswerCharacters}
                </span>
              </div>
              <Textarea id={`page-faq-${index}-answer`} placeholder="Answer" value={faq.answer}
                aria-invalid={faq.answer.length > COURSE_PAGE_LIMITS.faqAnswerCharacters}
                onChange={(event) => {
                  warnWhenExceeded(`Answer ${index + 1}`, faq.answer.length, event.target.value.length, COURSE_PAGE_LIMITS.faqAnswerCharacters);
                  patch("faqs", value.faqs.map((item, i) => i === index ? { ...item, answer: event.target.value } : item));
                }} className="h-24 min-h-24 max-h-24 resize-none overflow-y-auto" />
              {(faq.question.length > COURSE_PAGE_LIMITS.faqQuestionCharacters || faq.answer.length > COURSE_PAGE_LIMITS.faqAnswerCharacters) &&
                <p className="text-xs text-destructive" role="alert">Shorten the highlighted field before saving.</p>}
              <Button type="button" variant="outline" size="sm" onClick={() => patch("faqs", value.faqs.filter((_, i) => i !== index))}>Remove question</Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" disabled={value.faqs.length >= COURSE_PAGE_LIMITS.faqItems}
            onClick={() => patch("faqs", [...value.faqs, { question: "", answer: "" }])}>Add question</Button>
        </div>
      </CardContent>
    </Card>
  );
}
