import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/urbanist/latin-400.css";
import "@fontsource/urbanist/latin-500.css";
import "@fontsource/urbanist/latin-600.css";
import "@fontsource/urbanist/latin-700.css";
import "../styles/app.css";
import App from "../App";

/** A small, click-through tag so nobody mistakes the prototype for the real app: every number in it is made up. */
function PrototypeTag() {
  return (
    <div
      aria-hidden="true"
      style={{
        position: "fixed", left: 18, bottom: 5, zIndex: 5, pointerEvents: "none", padding: "3px 10px", borderRadius: 999,
        font: "600 11px/1.5 Urbanist, system-ui, sans-serif", letterSpacing: ".02em", color: "var(--t-chrome-2)",
        background: "rgb(var(--glass) / .82)", border: "1px solid var(--ctl-glass-line)", boxShadow: "var(--ctl-glass-shadow)",
      }}
    >
      UX prototype · dummy data
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
    <PrototypeTag />
  </React.StrictMode>,
);
