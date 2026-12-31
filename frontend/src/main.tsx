import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, NavLink, Route, Routes } from "react-router";
import { Ask } from "./pages/Ask";
import { Evidence } from "./pages/Evidence";
import { Forecaster } from "./pages/Forecaster";
import { Forecasters } from "./pages/Forecasters";
import { Market, Markets } from "./pages/Markets";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <div className="shell">
        <div className="top">
          <Link className="brand" to="/">Quantara</Link>
          <nav aria-label="Main">
            <NavLink to="/" end>Forecasters</NavLink>
            <NavLink to="/markets">Open markets</NavLink>
            <NavLink to="/evidence">Evidence</NavLink>
            <NavLink to="/ask">Ask</NavLink>
          </nav>
        </div>
        <main>
          <Routes>
            <Route path="/" element={<Forecasters />} />
            <Route path="/forecasters/:username" element={<Forecaster />} />
            <Route path="/markets" element={<Markets />} />
            <Route path="/markets/:id" element={<Market />} />
            <Route path="/evidence" element={<Evidence />} />
            <Route path="/ask" element={<Ask />} />
            <Route path="*" element={<p>There is no page here. <Link to="/">Go to the forecasters</Link></p>} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  </StrictMode>,
);
