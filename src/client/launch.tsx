// S0 inline feed card: CSS only, no engine, no scroll capture. Every value is read live from /api/init (postData is only
// the first paint), so a post opened days later shows tonight's market. One tap opens the market (expanded "game" entry).
import "./tokens.css";
import "./launch.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { context, requestExpandedMode, showToast } from "@devvit/web/client";
import { awningLabels } from "../shared/awning.ts";
import { tableLabel, tableTail } from "../shared/tables.ts";
import { countdown, getInit, humanError, postKeep, resultsBy, type InitState } from "./api.ts";

type PostData = { night?: number; sealed?: number; redditors?: number; lantern?: string | null };
const safe = <T,>(f: () => T, fallback: T): T => {
  try {
    return f();
  } catch {
    return fallback;
  }
};
const plain = (l: string) => l.replace(/^u\//, "");

function Launch() {
  const pd = safe(() => (context.postData ?? {}) as PostData, {} as PostData);
  const [s, setS] = useState<InitState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  // a failed /api/init says so in words and offers a retry (it used to print the raw "init 500" with no way out)
  const load = () => {
    setErr(null);
    getInit()
      .then((x) => {
        setS(x);
        setTick(0); // the countdown runs from this answer's server time, not from when the card mounted
      })
      // the retry button carries the "tap again", so the line ends at the sentence
      .catch((e) => setErr(humanError(String(e?.message ?? e), "The market didn't answer").replace(/ — check your connection and tap again\.$/, ".")));
  };
  useEffect(() => {
    load();
    const id = setInterval(() => setTick((x) => x + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  const now = s ? s.now + tick * 30_000 : Date.now();
  const night = s?.night ?? pd.night;
  const lantern = s?.last?.lantern;
  const me = s?.me;
  const inLast = !!(me && me.lastRank);
  // breakfast first: a player who traded last night is sent to who robbed them, sealed for tonight or not
  const cta = !s ? "OPEN THE MARKET" : inLast ? "SEE WHO ROBBED YOU →" : me?.sealedTonight ? "YOUR STALL IS SEALED ✓" : "OPEN YOUR STALL →";
  const awn = s?.street?.awnings ?? [];
  const labels = awningLabels(awn);
  const oldPost = pd.night && s && pd.night < s.night;

  async function keep() {
    setBusy(true);
    const r = await postKeep().catch((e) => ({ error: String(e) }) as { error: string; night?: number });
    setBusy(false);
    safe(() => showToast(r.error ? humanError(r.error, "Your stall could not be kept") : `kept for Night ${r.night}`), undefined);
    load();
  }

  return (
    <main className="card">
      <header className="card-top">
        <span className="display brand">SEMALAM · NIGHT {night ?? "…"}</span>
        {s && (
          <span className="data clock">{s.counting ? resultsBy(s.closesAt, now) : `◖${countdown(s.closesAt, now)}◗`}</span>
        )}
      </header>
      <p className="tagline">Set your stall's rules before bed. Wake up to see who robbed you.</p>
      {s && <p className="data tonight"><b>TONIGHT · {tableLabel(s.tableId)}</b> {tableTail(s.tableId)}</p>}
      <div className="lamp-row" aria-hidden="true">
        {(s?.street?.lamps ?? Array.from({ length: 30 }, () => ({ h: 1 as const, b: 3 }))).slice(0, 44).map((l, i) => (
          <span key={i} className={`lamp${l.h ? " h" : ""}`} style={{ opacity: 0.2 + l.b * 0.09, animationDelay: `${(i * 137) % 2000}ms` }} />
        ))}
      </div>
      <div className="awnings">
        {awn.map((a, i) => (
          <div key={i} className={`awning${a.house ? " is-house" : ""}`}>
            <span className="awning-canvas" aria-hidden="true" />
            <span className="awning-name">{labels[i]}</span>
            {a.house && <span className="awning-house">HOUSE</span>}
          </div>
        ))}
        {s?.street && s.street.size > awn.length && <span className="more data">+{s.street.size - awn.length} more stalls on the street</span>}
      </div>
      {s?.last && (
        <p className="line">
          {s.last.night === 0
            ? "Last night: the house rehearsal (30 house stalls)"
            : lantern && !lantern.house
              ? `Last night: ${plain(lantern.label)} held the lantern${lantern.carried ? " · lamp left on" : ""}`
              : "Last night: the house held the lantern"}
        </p>
      )}
      {s?.last ? (
        <p className="muted counts">
          <span className="data">{s.last.redditors}</span> redditors · <span className="data">{s.last.house}</span> house ·{" "}
          <span className="data">{s.sealed}</span> sealed tonight{me?.sealedTonight ? " · yours ✓" : ""}
        </p>
      ) : s ? (
        <p className="muted counts">the market opens tonight · <span className="data">{s.sealed}</span> sealed</p>
      ) : null}
      {err && <p className="muted counts" role="status">{err} · <button type="button" className="retry" onClick={load}>try again</button></p>}
      <button type="button" className="ticket-cta display" onClick={(e) => requestExpandedMode(e.nativeEvent, "game")}>
        {cta}
      </button>
      {me?.keepable && me.lampLeftOn && !me.sealedTonight && (
        <button type="button" className="keep display" disabled={busy} onClick={keep}>
          {busy ? "KEEPING…" : `KEEP MY STALL · lamp left on · night ${me.lampLeftOn}`}
        </button>
      )}
      {oldPost && <p className="muted footer">Night {pd.night}'s thread</p>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Launch />
  </StrictMode>,
);
