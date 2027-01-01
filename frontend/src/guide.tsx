/** What helps a visitor find the way: the three steps, the parts of a long page, and what to do next. */
import { useContext, useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { PlanOpen } from "./kept";

/** The title of the browser tab, so that tabs and history can be told apart. */
export function useTitle(title: string | undefined): void {
  useEffect(() => {
    if (title) document.title = `${title} | Quantara`;
  }, [title]);
}

const STEPS = [
  { name: "See the cost", to: "/estimate" },
  { name: "Open your statement", to: "/plan" },
  { name: "Follow your plan", to: null },
] as const;

/** Where this page sits in the three steps. */
export function Way({ at }: { at: 1 | 2 | 3 }) {
  return (
    <ol className="way no-print" aria-label="Steps">
      {STEPS.map((step, i) => {
        const here = i + 1 === at;
        // With a plan open, the second step is over: its page shows the plan.
        const over = at === 3 && i === 1;
        const to = here || over ? null : step.to;
        return (
          <li key={step.name} aria-current={here ? "step" : undefined} className={over ? "past" : undefined}>
            {to ? <Link to={to}>{step.name}</Link> : step.name}
          </li>
        );
      })}
    </ol>
  );
}

/** Which part of the page is showing. It is kept in the address, so Back and links work. */
export function usePart(names: readonly string[]): string {
  const [params] = useSearchParams();
  const asked = params.get("part");
  return asked && names.includes(asked) ? asked : names[0]!;
}

/** The parts of a long page, one shown at a time. */
export function Parts({ label, parts, at }: { label: string; parts: { id: string; name: string }[]; at: string }) {
  const bar = useRef<HTMLElement>(null);
  const shown = useRef(at);
  useEffect(() => {
    if (shown.current === at) return;
    shown.current = at;
    // A new part starts at its top, unless that is already in view.
    const top = bar.current?.parentElement?.getBoundingClientRect().top ?? 0;
    if (top < 0) bar.current?.parentElement?.scrollIntoView({ behavior: "instant" });
  }, [at]);
  return (
    <nav className="parts no-print" aria-label={label} ref={bar}>
      <div className="shell">
        {parts.map((p) => (
          <Link key={p.id} to={`?part=${p.id}`} preventScrollReset aria-current={p.id === at ? "true" : undefined}>{p.name}</Link>
        ))}
      </div>
    </nav>
  );
}

/** How every page ends: one thing to do next, and at most one other. */
export function NextStep({ title, children, to, action, or }: {
  title: string;
  children: ReactNode;
  to: string;
  action: string;
  or?: { to: string; action: string };
}) {
  const open = useContext(PlanOpen);
  const back = open && to.startsWith("/plan");
  const second = or && !(open && or.to.startsWith("/plan")) ? or : null;
  return (
    <section className="next-step no-print">
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
      <div className="actions">
        <Link className="button" to={back ? "/plan" : to}>{back ? "Back to my plan" : action}</Link>
        {second && <Link to={second.to}>{second.action}</Link>}
      </div>
    </section>
  );
}

/** Shown in place of anything that has to be fetched while a statement is open. */
export function CutOff() {
  const { pathname, search } = useLocation();
  const open = useContext(PlanOpen);
  return (
    <div className="notice" role="alert">
      <p>This needs the internet, and this tab is cut off from it to protect the statement you opened.</p>
      <p className="actions">
        <a href={pathname + search} target="_blank" rel="noopener">Open this page in a new tab</a>
        <Link to="/plan">{open ? "Back to my plan" : "Go to My plan"}</Link>
      </p>
    </div>
  );
}
