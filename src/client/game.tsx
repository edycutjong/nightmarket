// P1a bare seal screen: the four preset tickets + seal. P1b replaces this with the replay-first flow.
import "./tokens.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { navigateTo, showToast } from "@devvit/web/client";
import { PRESET_KEYS, PRESET_LABEL, PRESET_READBACK, type PresetKey } from "../shared/presets.ts";
import { countdown, getInit, postSeal, type InitState } from "./api.ts";

function Game() {
  const [s, setS] = useState<InitState | null>(null);
  const [pick, setPick] = useState<PresetKey>("haggler");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => getInit().then(setS).catch((e) => setMsg(String(e.message ?? e)));
  useEffect(() => { load(); }, []);

  async function onSeal() {
    setBusy(true);
    const r: Awaited<ReturnType<typeof postSeal>> = await postSeal(pick).catch((e) => ({ error: String(e) }));
    setBusy(false);
    if (r.error) return setMsg(r.error);
    const text = r.counting ? `Sealed for Night ${r.night} — Night ${(r.night ?? 1) - 1} is being counted` : `Sealed for Night ${r.night}`;
    setMsg(text);
    showToast(text);
    load();
  }

  return (
    <main style={{ maxWidth: 520, margin: "0 auto", padding: 16 }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <h1 className="display" style={{ margin: 0, fontSize: 22, color: "var(--after)" }}>NIGHT {s?.night ?? "…"}</h1>
        {s && <span className="muted">{s.counting ? "counting" : <>closes in <span className="data">{countdown(s.closesAt, s.now)}</span></>}</span>}
      </header>
      <p className="muted" style={{ marginTop: 4 }}>Pick tonight's rules. At the close every stall trades 300 turns; at breakfast you see who robbed you.</p>
      <div role="radiogroup" aria-label="Tonight's ticket" style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        {PRESET_KEYS.map((k) => (
          <button
            key={k}
            role="radio"
            aria-checked={pick === k}
            onClick={() => setPick(k)}
            style={{ textAlign: "left", background: "var(--paper)", color: "var(--paper-ink)", border: pick === k ? "3px solid var(--after)" : "3px solid transparent", borderRadius: 8, padding: 12 }}
          >
            <span className="display" style={{ fontSize: 16 }}>{PRESET_LABEL[k]}</span>
            <span style={{ display: "block", fontSize: 14, marginTop: 4 }}>{PRESET_READBACK[k]}</span>
          </button>
        ))}
      </div>
      {s && !s.loggedIn ? (
        <button onClick={() => navigateTo("https://www.reddit.com/login")} style={btn}>LOG IN TO SEAL</button>
      ) : (
        <button disabled={busy || !s} onClick={onSeal} style={btn}>{busy ? "SEALING…" : s?.me?.sealedTonight ? "RE-SEAL MY STALL" : "SEAL MY STALL"}</button>
      )}
      {msg && <p role="status">{msg}</p>}
      {s?.last && (
        <p className="muted" style={{ fontSize: 13 }}>
          Night {s.last.night}: {s.last.redditors} redditors + {s.last.house} house · result <span className="data">{s.last.resultHash.slice(0, 10)}…</span>
        </p>
      )}
    </main>
  );
}

const btn: React.CSSProperties = { marginTop: 14, width: "100%", background: "var(--after)", color: "var(--paper-ink)", border: 0, borderRadius: 10, padding: "14px 0", fontFamily: "var(--font-display)", fontSize: 17 };

createRoot(document.getElementById("root")!).render(<StrictMode><Game /></StrictMode>);
