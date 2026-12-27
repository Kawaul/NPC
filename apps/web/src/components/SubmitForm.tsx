"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { RUN_VERDICT_LABELS, type RunVerdict } from "@npc/shared";
import { tokenizePython } from "@/lib/highlightPython";

const STARTER = `def main():
    # ตัวอย่าง: อ่านข้อมูลด้วย input() แล้วพิมพ์ผลลัพธ์ด้วย print()
    # a, b = map(int, input().split())
    print("Hello, World!")

if __name__ == "__main__":
    main()
`;

const INDENT = "    ";
const DRAFT_PREFIX = "npc:draft:v2:";
const MAX_RUN_INPUT = 20_000;
const EOF_READ_RE = /EOFError[\s\S]*EOF when reading a line/;

/** Does the source appear to read from standard input? (comments ignored) */
function sourceReadsInput(code: string): boolean {
  const stripped = code.replace(/#[^\n]*/g, "");
  return /\binput\s*\(/.test(stripped) || /\bsys\.stdin\b/.test(stripped);
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/**
 * The console emulates an interactive terminal by re-running the batch
 * sandbox with all lines entered so far. A run that hit EOF while calling
 * input() (or exited without output on the very first empty run) means the
 * program is waiting for the user to type the next line.
 */
function isWaitingForInput(result: RunResult, sentLines: string[], code: string): boolean {
  if (result.verdict === "CE") return false;
  if (result.verdict === "RE" && EOF_READ_RE.test(result.stderr)) return true;
  if (sentLines.length === 0 && sourceReadsInput(code)) {
    if (result.verdict === "RE") return true;
    if (result.verdict === "OK" && result.stdout.trim() === "") return true;
  }
  return false;
}

type AssistKind = "keyword" | "builtin";

interface AssistItem {
  label: string;
  kind: AssistKind;
  detail: string;
}

interface CompletionState {
  wordStart: number;
  caret: number;
  items: AssistItem[];
  index: number;
  left: number;
  top: number;
}

interface RunResult {
  verdict: RunVerdict;
  stdout: string;
  stderr: string;
  timeMs: number;
  memoryKb: number;
  compileOutput: string | null;
}

const KEYWORDS = [
  "and", "as", "assert", "async", "await", "break", "class", "continue",
  "def", "del", "elif", "else", "except", "False", "finally", "for", "from",
  "global", "if", "import", "in", "is", "lambda", "None", "nonlocal", "not",
  "or", "pass", "raise", "return", "True", "try", "while", "with", "yield",
];

const BUILTINS = [
  "abs", "all", "any", "bin", "bool", "chr", "dict", "divmod", "enumerate",
  "filter", "float", "frozenset", "input", "int", "isinstance", "iter", "len",
  "list", "map", "max", "min", "next", "ord", "pow", "print", "range",
  "reversed", "round", "set", "sorted", "str", "sum", "super", "tuple", "zip",
];

const BUILTIN_DETAILS: Record<string, string> = {
  print: "แสดงผลลัพธ์",
  input: "อ่านข้อมูลหนึ่งบรรทัดจากผู้ใช้",
  range: "ช่วงตัวเลข",
  len: "ความยาว",
  map: "แปลงทุกค่า",
  sorted: "เรียงลำดับ",
  enumerate: "ได้ดัชนีกับค่า",
  sum: "ผลรวม",
  min: "ค่าน้อยสุด",
  max: "ค่ามากสุด",
  int: "แปลงเป็นจำนวนเต็ม",
  float: "แปลงเป็นทศนิยม",
  str: "แปลงเป็นข้อความ",
  list: "สร้างลิสต์",
  set: "สร้างเซต",
  dict: "สร้างดิกชันนารี",
  zip: "จับคู่ลำดับ",
  reversed: "ย้อนลำดับ",
  abs: "ค่าสัมบูรณ์",
  pow: "ยกกำลัง",
  any: "มีค่าจริงหรือไม่",
  all: "จริงทั้งหมดหรือไม่",
  chr: "รหัส -> ตัวอักษร",
  ord: "ตัวอักษร -> รหัส",
};

const ASSIST_ITEMS: AssistItem[] = [
  ...KEYWORDS.map((label) => ({ label, kind: "keyword" as const, detail: "คำสั่ง Python" })),
  ...BUILTINS.map((label) => ({
    label,
    kind: "builtin" as const,
    detail: BUILTIN_DETAILS[label] ?? "built-in",
  })),
];

const KIND_LABEL: Record<AssistKind, string> = {
  keyword: "คำสั่ง",
  builtin: "ฟังก์ชัน",
};

function expandTabs(line: string): string {
  let out = "";
  for (const ch of line) {
    if (ch === "\t") out += " ".repeat(INDENT.length - (out.length % INDENT.length));
    else out += ch;
  }
  return out;
}

function caretCoords(el: HTMLTextAreaElement, pos: number): { left: number; top: number } {
  const style = window.getComputedStyle(el);
  const before = el.value.slice(0, pos);
  const lines = before.split("\n");
  const lineIndex = lines.length - 1;
  const lineText = expandTabs(lines[lineIndex] ?? "");
  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padTop = parseFloat(style.paddingTop) || 0;
  const lineHeight =
    parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 13.5) * 1.65;

  let width = lineText.length * 8.1;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    width = ctx.measureText(lineText).width;
  }

  return {
    left: padLeft + width - el.scrollLeft,
    top: padTop + (lineIndex + 1) * lineHeight - el.scrollTop,
  };
}

function popupPosition(el: HTMLTextAreaElement, caret: number): { left: number; top: number } {
  const coords = caretCoords(el, caret);
  const maxLeft = Math.max(0, el.clientWidth - 240);
  return {
    left: Math.max(0, Math.min(coords.left, maxLeft)),
    top: Math.max(0, coords.top),
  };
}

function fmtRunMs(ms: number): string {
  if (!ms) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

function fmtRunMem(kb: number): string {
  if (!kb) return "—";
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
}

type RunPhase = "idle" | "starting" | "running" | "awaiting" | "done";

export function SubmitForm({
  problemId,
  userId,
  languages,
}: {
  problemId: number;
  userId: number;
  languages: readonly string[];
}) {
  const router = useRouter();
  const draftKey = `${DRAFT_PREFIX}${userId}:${problemId}`;
  const [language, setLanguage] = useState(languages[0] ?? "python3");
  const [source, setSource] = useState(STARTER);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [completion, setCompletion] = useState<CompletionState | null>(null);

  const [runPhase, setRunPhase] = useState<RunPhase>("idle");
  const [runLines, setRunLines] = useState<string[]>([]);
  const [runStdout, setRunStdout] = useState("");
  const [runStderr, setRunStderr] = useState("");
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [consoleInput, setConsoleInput] = useState("");
  const runBusy = runPhase === "starting" || runPhase === "running";
  const [caret, setCaret] = useState(0);

  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const linesRef = useRef<HTMLDivElement | null>(null);
  const pendingSel = useRef<{ start: number; end: number } | null>(null);
  const mountedRef = useRef(true);
  const runSeq = useRef(0);
  const consoleInputRef = useRef<HTMLInputElement | null>(null);
  const consoleTermRef = useRef<HTMLDivElement | null>(null);

  const tokens = useMemo(() => tokenizePython(source), [source]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runSeq.current += 1;
    };
  }, []);

  // Focus the console input when the running program asks for input.
  useEffect(() => {
    if (runPhase !== "awaiting") return;
    const timer = window.setTimeout(() => consoleInputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [runPhase]);

  // Keep the terminal scrolled to the newest output.
  useEffect(() => {
    const el = consoleTermRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [runLines, runStdout, runStderr, runPhase, runResult, runError, consoleInput]);

  // Keep drafts per user + problem in the browser so refreshing does not lose code.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(draftKey);
      if (saved && saved.trim()) {
        setSource(saved);
        setCompletion(null);
      }
    } catch {
      /* localStorage may be unavailable (private mode) */
    }
  }, [draftKey]);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        window.localStorage.setItem(draftKey, source);
      } catch {
        /* ignore quota / privacy errors */
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [draftKey, source]);

  // Restore the caret after we programmatically replace the textarea value.
  useEffect(() => {
    const sel = pendingSel.current;
    if (!sel) return;
    pendingSel.current = null;
    const el = taRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(sel.start, sel.end);
    if (highlightRef.current) {
      highlightRef.current.scrollTop = el.scrollTop;
      highlightRef.current.scrollLeft = el.scrollLeft;
    }
    setCaret(sel.end);
  }, [source]);

  // Keep the syntax-highlight layer aligned with the textarea's scroll position.
  useEffect(() => {
    const el = taRef.current;
    const hl = highlightRef.current;
    if (!el || !hl) return;
    hl.scrollTop = el.scrollTop;
    hl.scrollLeft = el.scrollLeft;
    if (linesRef.current) linesRef.current.scrollTop = el.scrollTop;
  }, [tokens]);

  function applySource(next: string, start: number, end: number = start) {
    if (next === source) {
      const el = taRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(start, end);
      }
      return;
    }
    pendingSel.current = { start, end };
    setSource(next);
  }

  function updateCompletionFor(text: string, caret: number) {
    const el = taRef.current;
    if (!el) return;
    const before = text.slice(0, caret);
    const match = before.match(/[A-Za-z_][A-Za-z0-9_]*$/);
    if (!match) {
      setCompletion(null);
      return;
    }
    const prefix = match[0];
    const q = prefix.toLowerCase();
    const items = ASSIST_ITEMS.filter(
      (item) => item.label.toLowerCase().startsWith(q) && item.label.toLowerCase() !== q,
    ).slice(0, 8);
    if (items.length === 0) {
      setCompletion(null);
      return;
    }
    setCompletion({
      wordStart: caret - prefix.length,
      caret,
      items,
      index: 0,
      ...popupPosition(el, caret),
    });
  }

  function openCompletion() {
    const el = taRef.current;
    if (!el) return;
    const caret = el.selectionStart;
    const before = source.slice(0, caret);
    const match = before.match(/[A-Za-z_][A-Za-z0-9_]*$/);
    const prefix = match?.[0] ?? "";
    const q = prefix.toLowerCase();
    let items = prefix
      ? ASSIST_ITEMS.filter(
          (item) => item.label.toLowerCase().startsWith(q) && item.label.toLowerCase() !== q,
        )
      : ASSIST_ITEMS;
    if (items.length === 0) items = ASSIST_ITEMS;
    setCompletion({
      wordStart: caret - prefix.length,
      caret,
      items: items.slice(0, 10),
      index: 0,
      ...popupPosition(el, caret),
    });
  }

  function acceptCompletion(item: AssistItem) {
    if (!completion) return;
    const next =
      source.slice(0, completion.wordStart) + item.label + source.slice(completion.caret);
    setCompletion(null);
    applySource(next, completion.wordStart + item.label.length);
  }

  function handleChange(e: ChangeEvent<HTMLTextAreaElement>) {
    const value = e.target.value;
    const caretPos = e.target.selectionStart;
    setSource(value);
    setCaret(caretPos);
    updateCompletionFor(value, caretPos);
  }

  function newlineWithIndent() {
    const el = taRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const before = source.slice(0, start);
    const after = source.slice(end);
    const lineStart = before.lastIndexOf("\n") + 1;
    const line = before.slice(lineStart);
    const match = line.match(/^[ \t]*/);
    let indent = match ? match[0] : "";
    if (line.trimEnd().endsWith(":")) indent += INDENT;
    const inserted = `\n${indent}`;
    setCompletion(null);
    applySource(before + inserted + after, start + inserted.length);
  }

  function indentSelection() {
    const el = taRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    setCompletion(null);
    if (start === end) {
      applySource(source.slice(0, start) + INDENT + source.slice(end), start + INDENT.length);
      return;
    }
    const lineStart = source.lastIndexOf("\n", start - 1) + 1;
    const block = source.slice(lineStart, end);
    const lines = block.split("\n");
    const indented = lines.map((line) => INDENT + line).join("\n");
    applySource(
      source.slice(0, lineStart) + indented + source.slice(end),
      start + INDENT.length,
      end + INDENT.length * lines.length,
    );
  }

  function dedentSelection() {
    const el = taRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    setCompletion(null);
    const lineStart = source.lastIndexOf("\n", start - 1) + 1;
    let blockEnd = end;
    if (start === end) {
      const nextNl = source.indexOf("\n", start);
      blockEnd = nextNl === -1 ? source.length : nextNl;
    }
    const block = source.slice(lineStart, blockEnd);
    const lines = block.split("\n");
    let removedTotal = 0;
    let removedFirst = 0;
    const dedented = lines
      .map((line, idx) => {
        const match = line.match(/^[ \t]{1,4}/);
        const n = match ? match[0].length : 0;
        if (idx === 0) removedFirst = n;
        removedTotal += n;
        return line.slice(n);
      })
      .join("\n");
    const next = source.slice(0, lineStart) + dedented + source.slice(blockEnd);
    let newStart = Math.max(lineStart, start - removedFirst);
    let newEnd = Math.max(newStart, end - removedTotal);
    if (start === end) newEnd = newStart;
    applySource(next, newStart, newEnd);
  }

  function insertPair(open: string, close: string) {
    const el = taRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    setCompletion(null);
    if (start !== end) {
      const selected = source.slice(start, end);
      const next = source.slice(0, start) + open + selected + close + source.slice(end);
      applySource(next, start + 1, start + 1 + selected.length);
      return;
    }
    const next = source.slice(0, start) + open + close + source.slice(end);
    applySource(next, start + 1);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    const el = e.currentTarget;
    const mod = e.ctrlKey || e.metaKey;

    if (mod && e.shiftKey && e.key === "Enter") {
      e.preventDefault();
      startRun();
      return;
    }
    if (mod && e.key === "Enter") {
      e.preventDefault();
      void submit();
      return;
    }
    if (mod && e.code === "Space") {
      e.preventDefault();
      openCompletion();
      return;
    }
    if (e.key === "Escape" && completion) {
      e.preventDefault();
      setCompletion(null);
      return;
    }

    if (completion) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setCompletion((cur) =>
          cur ? { ...cur, index: (cur.index + 1) % cur.items.length } : cur,
        );
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setCompletion((cur) =>
          cur
            ? { ...cur, index: (cur.index - 1 + cur.items.length) % cur.items.length }
            : cur,
        );
        return;
      }
      if (e.key === "Tab" || e.key === "Enter") {
        e.preventDefault();
        const item = completion.items[completion.index];
        if (item) acceptCompletion(item);
        return;
      }
    }

    if (e.key === "Tab") {
      e.preventDefault();
      if (e.shiftKey) dedentSelection();
      else indentSelection();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      newlineWithIndent();
      return;
    }

    if (!mod && !e.altKey) {
      const start = el.selectionStart;
      const end = el.selectionEnd;

      // Backspace between an empty pair removes both characters (like VS Code).
      if (e.key === "Backspace" && start === end && start > 0) {
        const before = source[start - 1];
        const after = source[start];
        const isEmptyPair =
          (before === "(" && after === ")") ||
          (before === "[" && after === "]") ||
          (before === "{" && after === "}") ||
          ((before === '"' || before === "'") && before === after);
        if (isEmptyPair) {
          e.preventDefault();
          setCompletion(null);
          applySource(source.slice(0, start - 1) + source.slice(start + 1), start - 1);
          return;
        }
      }

      const pairs: Record<string, string> = {
        "(": ")",
        "[": "]",
        "{": "}",
        '"': '"',
        "'": "'",
      };
      const closers = new Set([")", "]", "}", '"', "'"]);
      // Typing a closing bracket/quote when it is already next to the caret
      // moves over it instead of duplicating it (like VS Code).
      if (closers.has(e.key) && start === end && source[start] === e.key) {
        e.preventDefault();
        const nextPos = start + 1;
        setCompletion(null);
        el.setSelectionRange(nextPos, nextPos);
        return;
      }
      if (pairs[e.key]) {
        const isQuote = e.key === '"' || e.key === "'";
        if (isQuote && start === end) {
          const prev = start > 0 ? source[start - 1]! : "";
          // Do not auto-pair quotes in the middle of a word or string.
          if (/[A-Za-z0-9_)\]'"}]/.test(prev)) {
            e.preventDefault();
            setCompletion(null);
            applySource(source.slice(0, start) + e.key + source.slice(end), start + 1);
            return;
          }
        }
        e.preventDefault();
        insertPair(e.key, pairs[e.key]!);
        return;
      }
    }
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function resetRunConsole() {
    runSeq.current += 1;
    setRunPhase("idle");
    setRunLines([]);
    setRunStdout("");
    setRunStderr("");
    setRunResult(null);
    setRunError(null);
    setConsoleInput("");
  }

  async function runWithLines(
    lines: string[],
    kind: "fresh" | "input",
  ): Promise<"advanced" | "failed" | "stale"> {
    const code = source;
    if (!code.trim()) {
      setRunError("กรุณาเขียนโค้ดก่อนทดสอบ");
      if (kind === "fresh") setRunPhase("idle");
      return "failed";
    }
    const input = lines.length > 0 ? `${lines.join("\n")}\n` : "";
    if (input.length > MAX_RUN_INPUT) {
      setRunError(
        `อินพุตทดสอบยาวเกินไป (ไม่เกิน ${MAX_RUN_INPUT.toLocaleString()} ตัวอักษร)`,
      );
      if (kind === "fresh") setRunPhase("idle");
      return "failed";
    }

    const token = ++runSeq.current;
    const alive = () => mountedRef.current && token === runSeq.current;
    setRunError(null);
    setRunPhase(kind === "fresh" ? "starting" : "running");
    if (kind === "fresh") {
      setRunLines([]);
      setRunStdout("");
      setRunStderr("");
      setRunResult(null);
      setConsoleInput("");
      setCompletion(null);
    }

    try {
      let createdRes: Response | null = null;
      let createdData: { id?: number; error?: string } = {};
      for (let attempt = 0; attempt < 4; attempt += 1) {
        createdRes = await fetch("/api/runs", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ problemId, language, source: code, input }),
        });
        if (createdRes.status === 401) {
          window.location.href = "/login";
          return "stale";
        }
        createdData = (await createdRes.json().catch(() => ({}))) as {
          id?: number;
          error?: string;
        };
        // The API enforces a short cooldown between trial runs; while the user
        // is feeding input line by line we retry briefly instead of failing.
        if (
          createdRes.status === 429 &&
          createdData.error?.includes("ถี่เกินไป") &&
          attempt < 3
        ) {
          await sleep(320);
          if (!alive()) return "stale";
          continue;
        }
        break;
      }
      if (!alive()) return "stale";
      if (!createdRes || !createdRes.ok || !createdData.id) {
        if (alive()) {
          setRunError(createdData.error ?? "เริ่มทดสอบไม่สำเร็จ");
          setRunPhase(kind === "fresh" ? "idle" : "awaiting");
        }
        return "failed";
      }

      const runId = createdData.id;
      const deadline = Date.now() + 45_000;
      let finalResult: RunResult | null = null;
      while (alive() && Date.now() < deadline) {
        await sleep(300);
        if (!alive()) return "stale";
        const poll = await fetch(`/api/runs/${runId}`, { cache: "no-store" });
        if (poll.status === 401) {
          window.location.href = "/login";
          return "stale";
        }
        const body = (await poll.json().catch(() => ({}))) as {
          status?: string;
          errorMessage?: string | null;
          result?: RunResult | null;
          error?: string;
        };
        if (!alive()) return "stale";
        if (!poll.ok) {
          setRunError(body.error ?? "โหลดผลทดสอบไม่สำเร็จ");
          setRunPhase(kind === "fresh" ? "idle" : "awaiting");
          return "failed";
        }
        if (body.status === "done" && body.result) {
          finalResult = body.result;
          break;
        }
        if (body.status === "error") {
          setRunError(body.errorMessage ?? "ทดสอบไม่สำเร็จ");
          setRunPhase(kind === "fresh" ? "idle" : "awaiting");
          return "failed";
        }
      }
      if (!alive()) return "stale";
      if (!finalResult) {
        setRunError("ทดสอบใช้เวลานานเกินไป กรุณาลองใหม่");
        setRunPhase(kind === "fresh" ? "idle" : "awaiting");
        return "failed";
      }

      const normalized: RunResult = {
        ...finalResult,
        stdout: normalizeNewlines(finalResult.stdout),
        stderr: normalizeNewlines(finalResult.stderr),
        compileOutput:
          finalResult.compileOutput === null
            ? null
            : normalizeNewlines(finalResult.compileOutput),
      };

      if (isWaitingForInput(normalized, lines, code)) {
        setRunLines(lines);
        setRunStdout(normalized.stdout);
        setRunStderr("");
        setRunResult(null);
        setRunPhase("awaiting");
        return "advanced";
      }

      setRunLines(lines);
      setRunStdout(normalized.stdout);
      setRunStderr(normalized.stderr);
      setRunResult(normalized);
      setRunPhase("done");
      return "advanced";
    } catch {
      if (alive()) {
        setRunError("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่");
        setRunPhase(kind === "fresh" ? "idle" : "awaiting");
        return "failed";
      }
      return "stale";
    }
  }

  function startRun() {
    if (runBusy) return;
    void runWithLines([], "fresh");
  }

  function stopRun() {
    runSeq.current += 1;
    setRunPhase("idle");
    setRunError(null);
    setConsoleInput("");
  }

  async function sendConsoleLine() {
    if (runPhase !== "awaiting") return;
    const line = consoleInput;
    const prevLines = runLines;
    const nextLines = [...runLines, line];
    if (nextLines.join("\n").length + 1 > MAX_RUN_INPUT) {
      setRunError(
        `อินพุตทดสอบยาวเกินไป (ไม่เกิน ${MAX_RUN_INPUT.toLocaleString()} ตัวอักษร)`,
      );
      return;
    }
    setConsoleInput("");
    setRunError(null);
    setRunLines(nextLines);
    const outcome = await runWithLines(nextLines, "input");
    if (outcome === "failed" && mountedRef.current) {
      setRunLines(prevLines);
      setConsoleInput(line);
      setRunPhase("awaiting");
    }
  }

  async function submit() {
    if (busy) return;
    if (!source.trim()) {
      setError("กรุณาเขียนโค้ดก่อนส่ง");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/submissions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ problemId, language, source }),
      });
      const data = (await res.json().catch(() => ({}))) as { id?: number; error?: string };
      if (!res.ok || !data.id) {
        setError(data.error ?? "ส่งคำตอบไม่สำเร็จ");
        return;
      }
      router.push(`/submissions/${data.id}`);
    } catch {
      setError("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่");
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submit();
  }

  const lineCount = source.split("\n").length;
  const beforeCaret = source.slice(0, caret);
  const caretLine = beforeCaret.split("\n").length;
  const caretCol = caret - beforeCaret.lastIndexOf("\n");

  return (
    <form className="submit-card ide-card" onSubmit={onSubmit}>
      <div className="ide-tabs">
        <span className="ide-tab">
          <span className="ide-tab-dot" aria-hidden="true" />
          solution.py
        </span>
        <div className="ide-tabs-right">
          <label className="editor-lang">
            <span className="sr-only">ภาษา</span>
            <select
              value={language}
              onChange={(e) => {
                setLanguage(e.target.value);
                resetRunConsole();
              }}
            >
              {languages.map((l) => (
                <option key={l} value={l}>
                  {l === "python3" ? "Python 3" : l}
                </option>
              ))}
            </select>
          </label>
          <button
            className="btn submit-btn ide-submit"
            type="submit"
            disabled={busy}
            title="ส่งคำตอบ (Ctrl+Enter)"
          >
            {busy ? "กำลังส่ง..." : "ส่งคำตอบ"}
          </button>
        </div>
      </div>

      <div className="ide-body">
        <div className="editor-frame ide-editor">
          <div className="editor-with-lines">
            <div ref={linesRef} className="editor-lines" aria-hidden="true">
              {Array.from({ length: lineCount }, (_, i) => (
                <span key={i}>{i + 1}</span>
              ))}
            </div>
            <div className="editor-body">
              <label className="sr-only" htmlFor="submission-source">
                โค้ดของคุณ
              </label>
              <pre ref={highlightRef} className="editor-highlight" aria-hidden="true">
                {tokens.map((tok, idx) =>
                  tok.kind === "ws" ? (
                    tok.text
                  ) : (
                    <span key={idx} className={`tok-${tok.kind}`}>
                      {tok.text}
                    </span>
                  ),
                )}
                {"\n "}
              </pre>
              <textarea
                ref={taRef}
                id="submission-source"
                className="editor-area"
                spellCheck={false}
                value={source}
                onChange={handleChange}
                onKeyDown={onKeyDown}
                onClick={() => setCompletion(null)}
                onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
                onBlur={() => setCompletion(null)}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  if (linesRef.current) linesRef.current.scrollTop = el.scrollTop;
                  if (highlightRef.current) {
                    highlightRef.current.scrollTop = el.scrollTop;
                    highlightRef.current.scrollLeft = el.scrollLeft;
                  }
                  setCompletion(null);
                }}
                aria-autocomplete="list"
                aria-expanded={completion ? true : false}
                aria-controls="editor-completion"
              />
              {completion ? (
                <ul
                  className="completion-pop"
                  id="editor-completion"
                  role="listbox"
                  style={{ left: completion.left, top: completion.top }}
                >
                  {completion.items.map((item, idx) => (
                    <li
                      key={`${item.kind}-${item.label}`}
                      role="option"
                      aria-selected={idx === completion.index}
                      className={`completion-item${idx === completion.index ? " is-selected" : ""}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        acceptCompletion(item);
                      }}
                      onMouseEnter={() =>
                        setCompletion((cur) => (cur ? { ...cur, index: idx } : cur))
                      }
                    >
                      <span className="completion-kind">{KIND_LABEL[item.kind]}</span>
                      <span className="completion-label">{item.label}</span>
                      <span className="completion-detail">{item.detail}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        </div>

        <div className="editor-statusbar" aria-hidden="true">
          <span>{language === "python3" ? "Python 3" : language}</span>
          <span>UTF-8</span>
          <span>Spaces: 4</span>
          <span className="status-right">
            Ln {caretLine}, Col {caretCol}
          </span>
        </div>

        <div className="console-panel">
          <div className="console-head">
            <span className="console-tab">CONSOLE</span>
            <span className="console-badge">ทดสอบโค้ด · ไม่คิดคะแนน</span>
            <span className="console-shortcut">Ctrl+Shift+Enter</span>
          </div>
          <div className="console-body">
            <div
              ref={consoleTermRef}
              className={`console-terminal${runPhase === "awaiting" ? " is-awaiting" : ""}`}
              aria-live="polite"
              onClick={() => {
                if (runPhase !== "awaiting") return;
                const sel = window.getSelection();
                if (sel && sel.toString()) return;
                consoleInputRef.current?.focus();
              }}
            >
              {runPhase === "idle" &&
              runLines.length === 0 &&
              !runStdout &&
              !runStderr &&
              !runError ? (
                <div className="console-idle">
                  กด &quot;ทดสอบโค้ด&quot; ก่อน แล้วพิมพ์อินพุตลงใน console ได้เลยเหมือนรันใน VS Code
                </div>
              ) : null}
              {runLines.map((line, idx) => (
                <div key={idx} className="console-echo">
                  {line || " "}
                </div>
              ))}
              {runStdout ? <pre className="console-output">{runStdout}</pre> : null}
              {runResult?.verdict === "CE" && runResult.compileOutput ? (
                <pre className="console-output is-stderr">{runResult.compileOutput}</pre>
              ) : null}
              {runStderr ? <pre className="console-output is-stderr">{runStderr}</pre> : null}
              {runPhase === "starting" ? (
                <div className="console-pending" role="status">
                  กำลังส่งโค้ดเข้าคิวทดสอบ...
                </div>
              ) : null}
              {runPhase === "running" ? (
                <div className="console-pending" role="status">
                  กำลังรัน...
                </div>
              ) : null}
              {runPhase === "awaiting" ? (
                <>
                  <span className="sr-only" role="status">
                    โปรแกรมกำลังรออินพุต
                  </span>
                  <label className="sr-only" htmlFor="console-input">
                    อินพุตสำหรับโปรแกรม
                  </label>
                  <input
                    ref={consoleInputRef}
                    id="console-input"
                    className="console-typing"
                    value={consoleInput}
                    onChange={(e) => {
                      setConsoleInput(e.target.value);
                      if (runError) setRunError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void sendConsoleLine();
                      }
                    }}
                    placeholder="พิมพ์อินพุต เช่น 4 2 แล้วกด Enter"
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </>
              ) : null}
              {runPhase === "done" &&
              runResult &&
              !runStdout &&
              !runStderr &&
              runResult.verdict !== "CE" ? (
                <div className="console-no-output">(โปรแกรมไม่มีผลลัพธ์)</div>
              ) : null}
              {runPhase === "idle" && (runLines.length > 0 || runStdout || runStderr) ? (
                <div className="console-stopped">
                  หยุดการทดสอบแล้ว — กด &quot;ทดสอบโค้ด&quot; เพื่อเริ่มใหม่
                </div>
              ) : null}
            </div>

            {runPhase === "done" && runResult ? (
              <div
                className={`console-result tone-${runResult.verdict}`}
                role="status"
                aria-live="polite"
              >
                <span className="run-result-verdict">{runResult.verdict}</span>
                <span className="run-result-label">
                  {RUN_VERDICT_LABELS[runResult.verdict] ?? runResult.verdict}
                </span>
                <span className="run-result-meta">
                  {fmtRunMs(runResult.timeMs)} · {fmtRunMem(runResult.memoryKb)}
                </span>
              </div>
            ) : null}

            {runError ? <div className="alert alert-error">{runError}</div> : null}

            <div className="console-run-row">
              <button
                className="btn btn-run"
                type="button"
                onClick={startRun}
                disabled={runBusy || busy}
              >
                {runBusy
                  ? "กำลังทดสอบ..."
                  : runPhase === "awaiting"
                    ? "▶ ทดสอบใหม่"
                    : "▶ ทดสอบโค้ด"}
              </button>
              {runPhase === "starting" || runPhase === "running" || runPhase === "awaiting" ? (
                <button className="btn console-stop" type="button" onClick={stopRun}>
                  ■ หยุด
                </button>
              ) : null}
              <span className="console-note">พิมพ์อินพุตใน console หลังกดทดสอบ · ผลไม่คิดคะแนน</span>
            </div>
            {error ? <div className="alert alert-error">{error}</div> : null}
          </div>
        </div>
      </div>

      <div className="ide-shortcuts">
        <span>Ctrl+Space คำแนะนำ · Tab ย่อหน้า · Shift+Tab ลดย่อหน้า · Enter ขึ้นบรรทัดพร้อมย่อหน้า</span>
        <span>Ctrl+Enter ส่งคำตอบ (ตรวจกับเทสต์จริงและคิดคะแนน)</span>
      </div>
    </form>
  );
}
