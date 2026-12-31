import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useApi, type Summary } from "../api";
import { count, percent, today } from "../format";
import { Kept, useKept } from "../kept";
import { fundList, sampleStatement, useOffline } from "../offline";
import { PasswordNeeded, readPdf } from "../pdf";
import { peopleOn } from "../portfolio";
import { StatementError, parseStatement } from "../statement";
import { Hero, Load, wipe } from "../ui";
import { Twin } from "../visuals/Twin";
import { Result, type Loaded } from "./Result";

function Import({ onLoad }: { onLoad: (loaded: Loaded) => void }) {
  const [file, setFile] = useState<ArrayBuffer | null>(null);
  const [password, setPassword] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const read = async (source: Promise<ArrayBuffer>, secret?: string, sample = false) => {
    setBusy("Opening the file");
    setProblem(null);
    try {
      const data = await source;
      setFile(data);
      const [pages, funds] = await Promise.all([
        readPdf(data, secret, (page, of) => setBusy(`Reading page ${page} of ${of}`)),
        fundList(),
      ]);
      const statement = parseStatement(pages);
      onLoad({ statement, people: peopleOn(statement, funds, today()), sample });
    } catch (error) {
      if (error instanceof PasswordNeeded) {
        setAsking(true);
        setProblem(error.wasWrong ? error.message : null);
      } else {
        setProblem(
          error instanceof StatementError
            ? error.message
            : sample
              ? "The sample could not be loaded. Try again."
              : "This statement could not be read. If it opens normally on your device, please report the problem without attaching the statement.",
        );
      }
    } finally {
      setBusy(null);
    }
  };
  const choose = (chosen: File | undefined) => {
    if (!chosen) return;
    setAsking(false);
    setPassword("");
    void read(chosen.arrayBuffer());
  };
  const unlock = (e: FormEvent) => {
    e.preventDefault();
    if (file) void read(Promise.resolve(file), password);
  };

  // A file can be dropped anywhere on the page. Without this, missing a small target would open the PDF instead.
  const drop = useRef(choose);
  drop.current = choose;
  useEffect(() => {
    const hover = (e: DragEvent) => {
      e.preventDefault();
      setOver(e.type === "dragover");
    };
    const land = (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      drop.current(e.dataTransfer?.files[0]);
    };
    window.addEventListener("dragover", hover);
    window.addEventListener("dragleave", hover);
    window.addEventListener("drop", land);
    return () => {
      window.removeEventListener("dragover", hover);
      window.removeEventListener("dragleave", hover);
      window.removeEventListener("drop", land);
    };
  }, []);

  return (
    <div className="import">
      {over && <div className="landing-strip" aria-hidden>Drop your statement</div>}
      {asking ? (
        <form className="actions" onSubmit={unlock}>
          <label className="field">
            Password for this file
            <input type="password" autoFocus autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button className="primary" disabled={busy !== null || !password}>Open</button>
          <button type="button" onClick={() => { setAsking(false); setFile(null); setProblem(null); }}>Choose another file</button>
        </form>
      ) : (
        <div className="actions">
          <button className="primary" disabled={busy !== null} onClick={() => picker.current?.click()}>Choose your statement</button>
          <button disabled={busy !== null} onClick={() => void read(sampleStatement(), undefined, true)}>Try a sample</button>
          <input ref={picker} type="file" accept="application/pdf,.pdf" hidden aria-label="Statement file" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
      <p className="small" aria-live="polite">{busy ?? <>A PDF from CAMS or KFintech. <span className="with-mouse">Drop it anywhere on this page. </span>It never leaves your device.</>}</p>
      <details>
        <summary>How to get your statement</summary>
        <ol className="plain">
          <li>On camsonline.com or kfintech.com, ask for a Consolidated Account Statement (CAS) covering both CAMS and KFintech.</li>
          <li>Choose <strong>Detailed</strong>, and a period that starts before your first investment.</li>
          <li>Give the email address your funds have. The PDF arrives by email, locked with the password you chose.</li>
        </ol>
      </details>
    </div>
  );
}

function Landing({ onLoad }: { onLoad: (loaded: Loaded) => void }) {
  const summary = useApi<Summary>("/api/summary");
  const offline = useOffline();
  return (
    <>
      <Hero field="regular">
        <div className="opening">
          <div>
            <h1>Your mutual fund has a cheaper twin</h1>
            <p className="lede">
              A Regular plan pays a yearly commission to whoever sold it. The Direct plan of the same fund does not.
              Moving across counts as a sale, so tax gets in the way. Your statement is enough to work out which units
              to switch, and when, so that you lose the least to both.
            </p>
            <Import onLoad={onLoad} />
          </div>
          <Twin />
        </div>
      </Hero>
      <div className="shell stack">
        <Load state={summary}>
          {(s) => (
            <section>
              <h2>Every fund we could compare says the same thing</h2>
              <dl className="facts">
                <div>
                  <dd>{count(s.commission.n_funds - s.commission.n_regular_cheaper)} of {count(s.commission.n_funds)}</dd>
                  <dt>funds where the Regular plan returned less than its Direct twin</dt>
                </div>
                <div>
                  <dd>{percent(s.commission.median, 2)}</dd>
                  <dt>typical commission, taken every year from everything you hold</dt>
                </div>
                <div>
                  <dd>{count(s.plans.regular.ahead)} of {count(s.plans.regular.judged)}</dd>
                  <dt>Regular plans shown to earn it back by beating a mix of index funds</dt>
                </div>
              </dl>
              <p><Link to="/evidence">How each of these was tested</Link></p>
            </section>
          )}
        </Load>
        <section className="proof">
          <div>
            <h2>Turn off your Wi-Fi and try it</h2>
            <p className={offline ? "ready on" : "ready"} role="status">{offline ? "Ready. This page now works with no connection." : "Getting ready to work offline…"}</p>
          </div>
          <ul className="plain">
            <li><strong>Your statement is read inside this tab.</strong> It shows your PAN and every purchase you have made, so nobody else should have it, including us.</li>
            <li><strong>The page fetches one list of every fund's prices.</strong> It is the same for everyone, so asking for it does not reveal which funds are yours.</li>
            <li><strong>Your browser enforces it.</strong> The page is only allowed to connect to this site, and it sends nothing while it reads your statement or makes your plan.</li>
          </ul>
        </section>
        <p>No statement to hand? <Link to="/estimate">Type in your funds for a quick estimate</Link></p>
      </div>
    </>
  );
}

export function Plan() {
  const kept = useContext(Kept);
  const [loaded, setLoaded] = useKept<Loaded | null>("statement", null);
  const change = (next: Loaded | null) => {
    kept.clear(); // Another statement starts with its own settings.
    wipe(() => setLoaded(next));
  };
  return loaded ? <Result loaded={loaded} onClose={() => change(null)} /> : <Landing onLoad={change} />;
}
