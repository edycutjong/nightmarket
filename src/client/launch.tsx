// Inline feed card: CSS only, no engine. One tap opens the market (expanded "game" entry).
import "./tokens.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { requestExpandedMode } from "@devvit/web/client";
import { countdown, getInit, type InitState } from "./api.ts";

function Launch() {
  const [s, setS] = useState<InitState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    getInit().then(setS).catch((e) => setErr(String(e.message ?? e)));
  }, []);
  const lantern = s?.last?.lantern;
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 16, textAlign: "center" }}>
      <div>
        <p className="muted" style={{ margin: 0, fontSize: 13, letterSpacing: "0.12em" }}>SEMALAM · NIGHT MARKET</p>
        <h1 className="display" style={{ margin: "8px 0", fontSize: 30, color: "var(--after)" }}>
          {s ? `NIGHT ${s.night}` : err ? "MARKET" : "…"}
        </h1>
        {s && (
          <p style={{ margin: "0 0 4px" }}>
            <span className="data">{s.sealed}</span> sealed ·{" "}
            {s.counting ? "the market is counting" : <>closes in <span className="data">{countdown(s.closesAt, s.now)}</span></>}
          </p>
        )}
        {s?.last && (
          <p className="muted" style={{ margin: "0 0 16px", fontSize: 14 }}>
            last night: {s.last.redditors} redditors + {s.last.house} house ·{" "}
            {lantern && !lantern.house ? `${lantern.label} held the lantern` : s.last.night === 0 ? "house rehearsal" : "the house held the lantern"}
          </p>
        )}
        {err && <p className="muted">{err}</p>}
        <button
          onClick={(e) => requestExpandedMode(e.nativeEvent, "game")}
          style={{ background: "var(--after)", color: "var(--paper-ink)", border: 0, borderRadius: 10, padding: "12px 22px", fontFamily: "var(--font-display)", fontSize: 16 }}
        >
          OPEN THE MARKET
        </button>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Launch /></StrictMode>);
