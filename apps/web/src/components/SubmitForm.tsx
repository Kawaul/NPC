"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type KeyboardEvent } from "react";

const STARTER = `import sys

def main():
    data = sys.stdin.buffer.read().split()
    # TODO: implement your solution

if __name__ == "__main__":
    main()
`;

export function SubmitForm({
  problemId,
  languages,
}: {
  problemId: number;
  languages: readonly string[];
}) {
  const router = useRouter();
  const [language, setLanguage] = useState(languages[0] ?? "python3");
  const [source, setSource] = useState(STARTER);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submit();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      void submit();
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = `${source.slice(0, start)}    ${source.slice(end)}`;
      setSource(next);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 4;
      });
    }
  }

  return (
    <form className="card stack" onSubmit={onSubmit}>
      <div className="between">
        <h2 style={{ margin: 0 }}>ส่งคำตอบ</h2>
        <span className="muted small">Ctrl+Enter เพื่อส่ง</span>
      </div>
      <label className="field">
        ภาษา
        <select value={language} onChange={(e) => setLanguage(e.target.value)}>
          {languages.map((l) => (
            <option key={l} value={l}>
              {l === "python3" ? "Python 3" : l}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        โค้ดของคุณ
        <textarea
          className="code"
          spellCheck={false}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </label>
      {error ? <div className="alert alert-error">{error}</div> : null}
      <div className="row">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? "กำลังส่ง..." : "ส่งคำตอบ"}
        </button>
        <span className="muted small">อ่าน input จาก stdin และเขียนผลลัพธ์ไปยัง stdout</span>
      </div>
    </form>
  );
}
