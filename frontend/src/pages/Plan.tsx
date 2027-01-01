import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { today } from "../format";
import { NextStep, useTitle, Way } from "../guide";
import { everything, fundList, sampleStatement, useOffline } from "../offline";
import { PasswordNeeded, readPdf } from "../pdf";
import { peopleOn } from "../portfolio";
import { leave, seal } from "../seal";
import { StatementError, parseStatement } from "../statement";
import { Hero } from "../ui";
import { Result, type Loaded } from "./Result";

function Import({ onLoad }: { onLoad: (loaded: Loaded) => void }) {
  const [file, setFile] = useState<ArrayBuffer | null>(null);
  const [password, setPassword] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const read = async (open: () => Promise<ArrayBuffer>, secret?: string, sample = false) => {
    setBusy("Getting ready");
    setProblem(null);
    try {
      await everything();
      seal(); // From here on the browser refuses every connection from this tab. Only then is the file read.
      setBusy("Opening the file");
      const data = await open();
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
              ? "The example could not be loaded. Try again."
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
    void read(() => chosen.arrayBuffer());
  };
  const unlock = (e: FormEvent) => {
    e.preventDefault();
    if (file) void read(() => Promise.resolve(file), password);
  };

  // A link to the example opens it straight away, once.
  const [params] = useSearchParams();
  const go = useNavigate();
  const example = params.has("example");
  const started = useRef(false);
  useEffect(() => {
    if (!example) started.current = false;
    if (!example || started.current) return;
    started.current = true;
    void go("/plan", { replace: true });
    void read(sampleStatement, undefined, true);
  });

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
          <button disabled={busy !== null} onClick={() => void read(sampleStatement, undefined, true)}>See an example</button>
          <input ref={picker} type="file" accept="application/pdf,.pdf" hidden aria-label="Statement file" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
      <p className="small" aria-live="polite">{busy ?? <>A PDF from CAMS or KFintech. <span className="with-mouse">Drop it anywhere on this page. </span>It never leaves your device.</>}</p>
    </div>
  );
}

function Landing({ onLoad }: { onLoad: (loaded: Loaded) => void }) {
  const offline = useOffline();
  return (
    <>
      <Hero field="regular">
        <Way at={2} />
        <div className="opening">
          <div>
            <h1>Make your switch plan</h1>
            <p className="lede">Open your mutual fund statement here. You get the units to move to Direct plans, the dates to do it, and the tax on each step.</p>
            <Import onLoad={onLoad} />
          </div>
          <section className="card get">
            <h2>No statement yet? It is free</h2>
            <ol className="plain">
              <li>Go to <a href="https://www.camsonline.com/Investors/Statements/Consolidated-Account-Statement" target="_blank" rel="noopener noreferrer">the CAMS statement page</a> or <a href="https://mfs.kfintech.com/investor/General/ConsolidatedAccountStatement" target="_blank" rel="noopener noreferrer">the KFintech one</a>. Either covers your funds at both.</li>
              <li>Choose <strong>Detailed</strong>, and a period that starts before your first investment.</li>
              <li>Give the email address your funds have, and make up a password for the file.</li>
              <li>Save the PDF that arrives by email, then choose it here.</li>
            </ol>
          </section>
        </div>
      </Hero>
      <div className="shell stack">
        <section className="proof">
          <div>
            <h2>Your statement stays on your device</h2>
            <p className={offline ? "ready on" : "ready"} role="status">{offline ? "Ready. You can turn off your Wi-Fi and this page still works." : "Getting ready to work offline…"}</p>
          </div>
          <ul className="plain">
            <li><strong>It is read inside this tab.</strong> It shows your PAN and every purchase you have made, so nobody else should have it, including us.</li>
            <li><strong>Your browser enforces it.</strong> Just before your file is opened, this tab cuts itself off from the internet. The page cannot undo that, and you can test it once your plan is made.</li>
            <li><strong>The page fetches one list of every fund's prices.</strong> It is the same for everyone, so asking for it does not reveal which funds are yours.</li>
          </ul>
        </section>
        <NextStep title="Not ready to open a statement?" to="/estimate" action="Check my cost">
          Type in your funds and rough amounts to see what commission takes. You can come back for the plan later.
        </NextStep>
      </div>
    </>
  );
}

export function Plan({ loaded, onLoad }: { loaded: Loaded | null; onLoad: (next: Loaded | null) => void }) {
  useTitle(loaded ? "Your switch plan" : "Make your switch plan");
  return loaded ? <Result loaded={loaded} onClose={() => leave(() => onLoad(null))} /> : <Landing onLoad={onLoad} />;
}
