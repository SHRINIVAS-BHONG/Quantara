import { useEffect, useRef, useState, type FormEvent } from "react";
import { ask, useApi, type AskEvent, type Summary } from "../api";
import { Load } from "../ui";

const EXAMPLES = [
  "Who has the strongest evidence of skill?",
  "Which profit leaders are probably just lucky?",
  "Does following skilled forecasters actually work?",
];

export function Ask() {
  const summary = useApi<Summary>("/api/summary");
  const [question, setQuestion] = useState("");
  const [events, setEvents] = useState<AskEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController>(null);
  useEffect(() => () => abort.current?.abort(), []);

  async function run(text: string) {
    abort.current?.abort();
    const mine = (abort.current = new AbortController());
    setQuestion(text);
    setEvents([]);
    setBusy(true);
    try {
      for await (const event of ask(text, mine.signal)) setEvents((old) => [...old, event]);
    } catch (error) {
      if (!mine.signal.aborted) setEvents((old) => [...old, { type: "error", message: (error as Error).message }]);
    } finally {
      if (abort.current === mine) setBusy(false);
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (question.trim().length >= 3) void run(question.trim());
  };
  const last = events.at(-1);

  return (
    <div className="stack">
      <header>
        <h1>Ask the analyst</h1>
        <p className="lede">
          It looks things up in the same data as the rest of this site. Every number in its answer is checked
          against what it looked up, and any that cannot be found are listed.
        </p>
      </header>
      <Load state={summary}>
        {(s) => !s.analyst_available ? (
          <p className="notice">The analyst is off. Set OPENROUTER_API_KEY in .env and restart the server to use it.</p>
        ) : (
          <>
            <div>
              <form className="ask" onSubmit={submit}>
                <input aria-label="Your question" maxLength={500} value={question} onChange={(e) => setQuestion(e.target.value)} />
                <button className="primary" disabled={busy || question.trim().length < 3}>Ask</button>
              </form>
              <div className="suggest">
                {EXAMPLES.map((q) => <button key={q} type="button" className="small" disabled={busy} onClick={() => void run(q)}>{q}</button>)}
              </div>
            </div>
            {(busy || last) && (
              <section className="panel" aria-live="polite" aria-busy={busy}>
                <ol className="steps">
                  {events.map((e, i) =>
                    e.type === "lookup" ? <li key={i}>Looked up <code>{e.tool} {JSON.stringify(e.args)}</code></li>
                    : e.type === "checking" ? <li key={i}>Sent back to fix numbers it could not support: {e.unverified.join(", ")}</li>
                    : null)}
                </ol>
                {busy && <p className="dim">Working…</p>}
                {last?.type === "error" && <p role="alert">{last.message}</p>}
                {last?.type === "answer" && (
                  <>
                    <p className="answer">{last.text}</p>
                    {last.unverified.length > 0 && (
                      <p className="notice" style={{ marginTop: 14 }}>Not found in the data, so do not rely on: {last.unverified.join(", ")}</p>
                    )}
                  </>
                )}
              </section>
            )}
          </>
        )}
      </Load>
    </div>
  );
}
