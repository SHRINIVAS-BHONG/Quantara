import { Component, useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router";
import { Kept } from "./kept";
import { Check } from "./pages/Check";
import { Evidence } from "./pages/Evidence";
import { Fund } from "./pages/Fund";
import { Funds } from "./pages/Funds";
import { Plan } from "./pages/Plan";
import { Hero } from "./ui";

/** A new page starts at its top, as it would without scripting. */
function ToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    // Not returned: browsers now answer with a promise, and React would try to run it as this effect's clean-up.
    window.scrollTo(0, 0);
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

export function App() {
  const { pathname } = useLocation();
  const [kept] = useState(() => new Map<string, unknown>());
  return (
    <Kept value={kept}>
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
            <NavLink to="/" end>Switch plan</NavLink>
            <NavLink to="/estimate">Quick estimate</NavLink>
            <NavLink to="/evidence">Evidence</NavLink>
          </nav>
        </div>
      </header>
      <main>
        <Safe page={pathname}>
          <ToTop />
          <Routes>
            <Route path="/" element={<Plan />} />
            <Route path="/estimate" element={<Check />} />
            <Route path="/funds" element={<Funds />} />
            <Route path="/funds/:id" element={<Fund />} />
            <Route path="/evidence" element={<Evidence />} />
            <Route path="*" element={<Hero field="plain"><h1>There is no page here</h1><p className="lede"><Link to="/">Make a switch plan</Link></p></Hero>} />
          </Routes>
        </Safe>
      </main>
      <footer className="shell small dim">
        <p>Prices from AMFI. Quantara is not affiliated with AMFI, CAMS, KFintech or any fund house, and earns nothing when you switch.</p>
      </footer>
    </Kept>
  );
}
