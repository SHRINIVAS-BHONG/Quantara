import { Component, useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router";
import { useTitle } from "./guide";
import { Kept, PlanOpen } from "./kept";
import { Check } from "./pages/Check";
import { Evidence } from "./pages/Evidence";
import { Fund } from "./pages/Fund";
import { Funds } from "./pages/Funds";
import { Home } from "./pages/Home";
import { Plan } from "./pages/Plan";
import type { Loaded } from "./pages/Result";
import { Hero, wipe } from "./ui";

/** Every page, in the order a visitor needs them. The menu and the foot of the page both use this list. */
const PAGES = [
  { to: "/", name: "Home", about: "What this is and where to start" },
  { to: "/estimate", name: "My cost", about: "Type in your funds and see what commission takes" },
  { to: "/plan", name: "My plan", about: "Open your statement and get the units and dates to switch" },
  { to: "/funds", name: "Funds", about: "Look up the commission and record of any equity fund" },
  { to: "/evidence", name: "Proof", about: "How every claim here was tested, and where it is weak" },
];

/** A new page starts at its top, as it would without scripting. */
function ToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    // Not returned: browsers now answer with a promise, and React would try to run it as this effect's clean-up.
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);
  return null;
}

/** If a page breaks, this says so and leaves the menu working. Without it, React leaves an empty screen. */
class Safe extends Component<{ page: string; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  componentDidUpdate(before: { page: string }) {
    if (this.state.broken && before.page !== this.props.page) this.setState({ broken: false });
  }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <Hero field="plain">
        <h1>This page stopped working</h1>
        <p className="lede">That is a fault in Quantara, not in your statement. Nothing was sent anywhere.</p>
        <button className="primary" onClick={() => window.location.assign("/")}>Start again</button>
      </Hero>
    );
  }
}

function Missing() {
  useTitle("Page not found");
  return (
    <Hero field="plain">
      <h1>There is no page here</h1>
      <p className="lede">The address may be mistyped. <Link to="/">Go to the home page</Link></p>
    </Hero>
  );
}

export function App() {
  const { pathname } = useLocation();
  const [kept] = useState(() => new Map<string, unknown>());
  const [loaded, setLoaded] = useState<Loaded | null>(null); // Held here so that the plan outlives a visit to another page.
  const load = (next: Loaded | null) => {
    kept.clear(); // Another statement starts with its own settings.
    wipe(() => setLoaded(next));
  };
  return (
    <Kept value={kept}>
    <PlanOpen value={loaded !== null}>
      <header className="top">
        <div className="shell">
          <Link className="brand" to="/">
            <svg width="26" height="20" viewBox="0 0 26 20" aria-hidden fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
              <path d="M2 17C11 16 17 11 24 3" />
              <path d="M2 17C12 17 18 15 24 12" opacity="0.5" />
            </svg>
            Quantara
          </Link>
          <nav aria-label="Main">
            {PAGES.map((p) => <NavLink key={p.to} to={p.to} end={p.to === "/"}>{p.name}</NavLink>)}
          </nav>
        </div>
      </header>
      {loaded && pathname !== "/plan" && (
        <aside className="still-open no-print">
          <div className="shell">
            <span>{loaded.sample ? "The example plan" : "Your plan"} is still open in this tab.</span>
            <Link to="/plan">Back to {loaded.sample ? "the example plan" : "my plan"}</Link>
          </div>
        </aside>
      )}
      <main>
        <Safe page={pathname}>
          <ToTop />
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/estimate" element={<Check />} />
            <Route path="/plan" element={<Plan loaded={loaded} onLoad={load} />} />
            <Route path="/funds" element={<Funds />} />
            <Route path="/funds/:id" element={<Fund />} />
            <Route path="/evidence" element={<Evidence />} />
            <Route path="*" element={<Missing />} />
          </Routes>
        </Safe>
      </main>
      <footer className="shell small">
        <nav aria-label="All pages">
          <ul>{PAGES.map((p) => <li key={p.to}><Link to={p.to}>{p.name}</Link><span className="dim">{p.about}</span></li>)}</ul>
        </nav>
        <p className="dim">Prices from AMFI. Quantara is not affiliated with AMFI, CAMS, KFintech or any fund house, and earns nothing when you switch. This is information, not financial advice.</p>
      </footer>
    </PlanOpen>
    </Kept>
  );
}
