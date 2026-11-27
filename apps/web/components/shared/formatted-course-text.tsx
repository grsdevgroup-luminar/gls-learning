import type { ReactNode } from "react";

export function stripCourseFormatting(value: string) {
  return value.replace(/\*\*([\s\S]+?)\*\*/g, "$1").replace(/==([\s\S]+?)==/g, "$1");
}

/** Render the two supported inline marks as React nodes. All other input stays escaped text. */
function renderMarks(value: string, depth: number, highlighted = false): ReactNode[] {
  if (depth > 4) return [value];
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*|==)([\s\S]+?)\1/g;
  let cursor = 0;
  for (const match of value.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) nodes.push(value.slice(cursor, start));
    const content = renderMarks(match[2], depth + 1, highlighted || match[1] === "==");
    nodes.push(match[1] === "**"
      ? <strong key={start} className={highlighted ? "font-semibold" : "font-semibold text-foreground"}>{content}</strong>
      : <mark key={start} className="rounded-sm bg-yellow-200 px-0.5 text-yellow-950 dark:bg-yellow-300">{content}</mark>);
    cursor = start + match[0].length;
  }
  if (cursor < value.length) nodes.push(value.slice(cursor));
  return nodes;
}

export function FormattedCourseText({ text }: { text: string }) {
  return <>{renderMarks(text, 0)}</>;
}
