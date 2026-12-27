"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

function selectionInside(el: HTMLElement | null): boolean {
  if (!el) return false;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
  for (let i = 0; i < sel.rangeCount; i++) {
    const range = sel.getRangeAt(i);
    if (
      el.contains(range.startContainer) ||
      el.contains(range.endContainer) ||
      el.contains(range.commonAncestorContainer)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Problem statement with copy / selection / drag protection to discourage
 * copying the statement into external tools. This is a client-side deterrent;
 * it cannot make the text cryptographically unreadable.
 */
export function ProtectedStatement({ markdown }: { markdown: string }) {
  const ref = useRef<HTMLElement | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [notice, setNotice] = useState(false);

  const warn = useCallback(() => {
    setNotice(true);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setNotice(false), 2000);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      /* selection may be unavailable */
    }
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const block = (e: Event) => {
      e.preventDefault();
      warn();
    };
    const blockSilent = (e: Event) => {
      e.preventDefault();
    };

    el.addEventListener("selectstart", blockSilent);
    el.addEventListener("dragstart", blockSilent);

    const onCopy = (e: ClipboardEvent) => {
      const target = e.target;
      if (selectionInside(el) || (target instanceof Node && el.contains(target))) {
        e.preventDefault();
        warn();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        target.closest("input, textarea, select, [contenteditable='true']")
      ) {
        return;
      }
      const targetInStatement = target instanceof Node && el.contains(target);
      const selectionInStatement = selectionInside(el);
      if (!targetInStatement && !selectionInStatement) return;
      const key = e.key.toLowerCase();
      if (key === "c" || key === "x") {
        if (selectionInStatement || targetInStatement) {
          e.preventDefault();
          warn();
        }
      } else if (key === "a" || key === "s" || key === "p" || key === "u") {
        e.preventDefault();
        warn();
      }
    };

    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      el.removeEventListener("selectstart", blockSilent);
      el.removeEventListener("dragstart", blockSilent);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("keydown", onKeyDown);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [warn]);

  const blockEvent = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    warn();
  };

  return (
    <>
      <article
        ref={ref}
        className="panel markdown statement"
        onCopy={blockEvent}
        onCut={blockEvent}
        onContextMenu={blockEvent}
        onDragStart={blockEvent}
      >
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[rehypeKatex]}
          components={{
            table: ({ children }) => (
              <div className="md-table-wrap">
                <table>{children}</table>
              </div>
            ),
          }}
        >
          {markdown}
        </ReactMarkdown>
      </article>
      {notice ? (
        <div className="copy-toast" role="status" aria-live="polite">
          ไม่สามารถคัดลอกข้อความโจทย์ได้
        </div>
      ) : null}
    </>
  );
}
