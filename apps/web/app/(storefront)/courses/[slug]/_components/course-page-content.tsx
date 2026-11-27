import type { CourseDetailDto } from "@grslearning/shared";
import { Check } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { CourseCurriculum } from "./course-curriculum";
import { FormattedCourseText } from "@/components/shared/formatted-course-text";
import { CourseSectionNav } from "./course-section-nav";

function List({ items }: { items: string[] }) {
  return <ul className="grid gap-3 sm:grid-cols-2">{items.map((item, index) => (
    <li key={`${index}-${item}`} className="flex min-w-0 gap-2 text-sm">
      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span className="min-w-0 break-words">{item}</span>
    </li>
  ))}</ul>;
}

export function CoursePageContent({ course }: { course: CourseDetailDto }) {
  const content = course.pageContent;
  const quizCount = course.sections.flatMap((section) => section.lessons).filter((lesson) => lesson.type === "QUIZ").length;
  const hasAssessment = Boolean(content.assessment || content.certificate || quizCount);
  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "content", label: "Content" },
    ...(hasAssessment ? [{ id: "assessment", label: "Assessment" }] : []),
    { id: "prerequisites", label: "Prerequisites" },
    ...(content.faqs.length ? [{ id: "questions", label: "Common Q&A" }] : []),
  ];
  const panels = {
    overview: <section id="overview" aria-labelledby="overview-heading" className="min-w-0 space-y-5">
      <h2 id="overview-heading" className="text-2xl font-bold">Overview</h2>
      <p className="whitespace-pre-line break-words text-sm leading-relaxed text-foreground/85"><FormattedCourseText text={course.description} /></p>
      {course.whatYouLearn.length > 0 && <Card><CardContent className="space-y-4 pt-6"><h3 className="text-lg font-semibold">What you&apos;ll learn</h3><List items={course.whatYouLearn} /></CardContent></Card>}
      {content.outcomes.length > 0 && <Card><CardContent className="space-y-4 pt-6"><h3 className="text-lg font-semibold">What you&apos;ll be able to do</h3><List items={content.outcomes} /></CardContent></Card>}
      {content.competencyUnits.length > 0 && <Card><CardContent className="space-y-4 pt-6"><h3 className="text-lg font-semibold">Skills covered</h3><List items={content.competencyUnits} /></CardContent></Card>}
      {content.audience.length > 0 && <div className="space-y-3"><h3 className="text-lg font-semibold">Who this course is for</h3><List items={content.audience} /></div>}
    </section>,

    content: <section id="content" aria-label="Content" className="min-w-0"><CourseCurriculum course={course} /></section>,

    assessment: hasAssessment ? <section id="assessment" aria-labelledby="assessment-heading" className="min-w-0 space-y-4">
      <h2 id="assessment-heading" className="text-2xl font-bold">Assessment</h2>
      {quizCount > 0 && <p className="text-sm text-muted-foreground">This course includes {quizCount} {quizCount === 1 ? "quiz" : "quizzes"} in its curriculum.</p>}
      {content.assessment && <p className="whitespace-pre-line break-words text-sm leading-relaxed text-foreground/85"><FormattedCourseText text={content.assessment} /></p>}
      {content.certificate && <div className="rounded-lg border p-4"><h3 className="mb-2 font-semibold">Certificate</h3><p className="whitespace-pre-line break-words text-sm text-foreground/85"><FormattedCourseText text={content.certificate} /></p></div>}
    </section> : null,

    prerequisites: <section id="prerequisites" aria-labelledby="prerequisites-heading" className="min-w-0 space-y-3">
      <h2 id="prerequisites-heading" className="text-2xl font-bold">Prerequisites</h2>
      {course.requirements.length ? <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">{course.requirements.map((item, index) => <li key={`${index}-${item}`} className="break-words">{item}</li>)}</ul> : <p className="text-sm text-muted-foreground">No prerequisites listed for this course.</p>}
    </section>,

    questions: content.faqs.length > 0 ? <section id="questions" aria-labelledby="questions-heading" className="min-w-0 space-y-3">
      <h2 id="questions-heading" className="text-2xl font-bold">Common Q&amp;A</h2>
      <Accordion>{content.faqs.map((faq, index) => <AccordionItem key={`${index}-${faq.question}`} value={`faq-${index}`}>
        <AccordionTrigger className="min-w-0 text-left">{faq.question}</AccordionTrigger>
        <AccordionContent><p className="whitespace-pre-line break-words text-sm text-muted-foreground">{faq.answer}</p></AccordionContent>
      </AccordionItem>)}</Accordion>
    </section> : null,
  };
  return <div className="min-w-0"><CourseSectionNav tabs={tabs} panels={panels} /></div>;
}
