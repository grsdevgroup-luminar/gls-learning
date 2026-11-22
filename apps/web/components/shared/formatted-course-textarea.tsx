"use client";

import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { Bold, Highlighter } from "lucide-react";
import { cn } from "@/lib/utils";

// The database keeps the existing plain-text format. Only these two marks are
// converted into DOM nodes; pasted HTML is never admitted into the editor.
function addFormattedText(parent: Node, text: string, depth = 0) {
  if (depth > 4) {
    parent.appendChild(document.createTextNode(text));
    return;
  }
  const pattern = /(\*\*|==)([\s\S]+?)\1/g;
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) parent.appendChild(document.createTextNode(text.slice(cursor, start)));
    const mark = document.createElement(match[1] === "**" ? "strong" : "mark");
    addFormattedText(mark, match[2], depth + 1);
    parent.appendChild(mark);
    cursor = start + match[0].length;
  }
  if (cursor < text.length) parent.appendChild(document.createTextNode(text.slice(cursor)));
}

function readFormattedText(parent: Node): string {
  let result = "";
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      result += node.textContent ?? "";
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const element = node as HTMLElement;
    const content = readFormattedText(element);
    if (element.tagName === "STRONG" || element.tagName === "B") result += content ? `**${content}**` : "";
    else if (element.tagName === "MARK") result += content ? `==${content}==` : "";
    else if (element.tagName === "BR") result += "\n";
    else if (element.tagName === "DIV" || element.tagName === "P") {
      result += (result ? "\n" : "") + (content === "\n" ? "" : content);
    } else result += content;
  }
  return result;
}

function setEditorText(editor: HTMLElement, value: string) {
  editor.replaceChildren();
  addFormattedText(editor, value);
}

export function FormattedCourseTextarea({ id, label, value, onChange, placeholder, maxLength, className, required, invalid, describedBy, allowOverLimit = false }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength: number;
  className?: string;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string;
  allowOverLimit?: boolean;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const lastValueRef = useRef<string | null>(null);
  const rangeRef = useRef<Range | null>(null);
  const [empty, setEmpty] = useState(!value);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || value === lastValueRef.current) return;
    setEditorText(editor, value);
    lastValueRef.current = value;
    setEmpty(!value);
  }, [value]);

  useEffect(() => {
    document.addEventListener("selectionchange", rememberSelection);
    return () => document.removeEventListener("selectionchange", rememberSelection);
  });

  function rememberSelection() {
    const selection = window.getSelection();
    const editor = editorRef.current;
    if (editor && selection?.rangeCount && editor.contains(selection.anchorNode)) {
      rangeRef.current = selection.getRangeAt(0).cloneRange();
    }
  }

  function commit() {
    const editor = editorRef.current;
    if (!editor) return;
    const next = editor.textContent ? readFormattedText(editor) : "";
    if (!allowOverLimit && next.length > maxLength) {
      setEditorText(editor, lastValueRef.current ?? "");
      setEmpty(!lastValueRef.current);
      editor.focus();
      return;
    }
    lastValueRef.current = next;
    setEmpty(!next);
    onChange(next);
  }

  function format(tag: "strong" | "mark") {
    const editor = editorRef.current;
    const selection = window.getSelection();
    const range = rangeRef.current;
    if (!editor || !selection || !range || range.collapsed || !editor.contains(range.commonAncestorContainer)) {
      editor?.focus();
      return;
    }
    let ancestor: Node | null = range.commonAncestorContainer;
    while (ancestor && ancestor !== editor) {
      if (ancestor.nodeType === Node.ELEMENT_NODE && (ancestor as Element).tagName.toLowerCase() === tag) {
        const parent = ancestor.parentNode;
        if (parent) {
          while (ancestor.firstChild) parent.insertBefore(ancestor.firstChild, ancestor);
          parent.removeChild(ancestor);
          commit();
        }
        editor.focus();
        return;
      }
      ancestor = ancestor.parentNode;
    }
    const wrapper = document.createElement(tag);
    wrapper.appendChild(range.extractContents());
    range.insertNode(wrapper);
    range.setStartAfter(wrapper);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    rangeRef.current = range.cloneRange();
    commit();
    editor.focus();
  }

  function pastePlainText(event: ClipboardEvent<HTMLDivElement>) {
    event.preventDefault();
    const selection = window.getSelection();
    const editor = editorRef.current;
    if (!selection || !editor) return;
    const range = selection.rangeCount && editor.contains(selection.anchorNode)
      ? selection.getRangeAt(0) : rangeRef.current;
    if (!range || !editor.contains(range.commonAncestorContainer)) return;
    range.deleteContents();
    const node = document.createTextNode(event.clipboardData.getData("text/plain"));
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    rangeRef.current = range.cloneRange();
    commit();
  }

  return <div className={cn("min-w-0 overflow-hidden rounded-md border bg-background focus-within:ring-2 focus-within:ring-ring", (invalid || value.length > maxLength) && "border-destructive")}>
    <div className="flex items-center gap-1 border-b bg-muted/30 px-2 py-1" role="toolbar" aria-label="Text formatting">
      <button type="button" className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
        onMouseDown={(event) => event.preventDefault()} onClick={() => format("strong")} aria-label="Bold selected text" title="Bold selected text">
        <Bold className="size-4" />
      </button>
      <button type="button" className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
        onMouseDown={(event) => event.preventDefault()} onClick={() => format("mark")} aria-label="Highlight selected text" title="Highlight selected text">
        <Highlighter className="size-4" />
      </button>
      <span className={cn("ml-auto text-xs tabular-nums text-muted-foreground", value.length > maxLength && "font-medium text-destructive")}>{value.length}/{maxLength}</span>
    </div>
    <div className="relative">
      {empty && placeholder && <span className="pointer-events-none absolute left-3 top-2 text-sm text-muted-foreground/70">{placeholder}</span>}
      <div ref={editorRef} id={id} contentEditable role="textbox" aria-label={label} aria-multiline="true" aria-required={required}
        aria-invalid={invalid} aria-describedby={describedBy} suppressContentEditableWarning
        onInput={commit} onSelect={rememberSelection} onKeyUp={rememberSelection} onMouseUp={rememberSelection}
        onTouchEnd={rememberSelection} onPaste={pastePlainText}
        className={cn("min-h-24 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2 text-sm outline-none", className,
          "[&_mark]:rounded-sm [&_mark]:bg-yellow-200 [&_mark]:px-0.5 [&_mark]:text-yellow-950 [&_strong]:font-semibold")} />
    </div>
  </div>;
}
