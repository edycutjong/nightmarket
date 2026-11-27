// Expanded view: the daily loop. Opens on last night (your own breakfast if you traded in it, the street's replay if not),
// then four tickets → an instant practice night on last night's real field → one-rule what-if → seal for tonight.
import "./tokens.css";
import "./game.css";
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Hex } from "viem";
import { context, getShareData, navigateTo, showLoginPrompt, showShareSheet, showToast } from "@devvit/web/client";
import { PRESET_KEYS, PRESET_LABEL, PRESET_READBACK, presetPolicy, type PresetKey, type PublicStall } from "../shared/night.ts";
import { ACTIONS, CONDITIONS, Policy, canonical, shadowed } from "../shared/policy/index.ts";
import type { NightResult } from "../shared/sim/index.ts";
import { effectLine, practiceField, reportLine, robbedLine, robberLine, storyOf, theftCaptions, traceNight, type Story } from "../shared/story.ts";
import { tableLabel, tableTail } from "../shared/tables.ts";
import { ACTION_CHIP, ruleChip, suggestAsync, TURN_AFTER_N, type Suggestion } from "../shared/whatif.ts";
import WhatIfWorker from "./whatif.worker.ts?worker&inline";
import { countdown, getInit, getNight, getSuggest, humanError, humanErrorBeside, postClose, postKeep, postSeal, resultsBy, type InitState, type NightRecord, type SealReply } from "./api.ts";
import { ACT_CLASS, Awning, FieldReplay, LampIcon, Stage, Stamp, StreetGrid, Ticket, useNow } from "./ui.tsx";
import { LampString } from "./LampString.tsx";

type Run = { policy: Policy; res: NightResult; story: Story; id: Hex; ms?: number };
type Screen = "loading" | "error" | "empty" | "shared" | "opener" | "breakfast" | "pick" | "practice" | "sealed";
const DRAFT_KEY = "nightmarket:draft";

const plain = (l: string) => l.replace(/^u\//, "");
const presetOf = (p: Policy): PresetKey | null => PRESET_KEYS.find((k) => canonical(presetPolicy(k)) === canonical(p)) ?? null;
const nameOf = (p: Policy) => {
  const k = presetOf(p) ?? (PRESET_KEYS as readonly string[]).find((x) => x === p.name);
  return k ? PRESET_LABEL[k as PresetKey] : p.name;
};
const policySummary = (p: Policy) => {
  const k = presetOf(p);
  if (k) return PRESET_LABEL[k];
  const base = (PRESET_KEYS as readonly string[]).includes(p.name) ? PRESET_LABEL[p.name as PresetKey] : p.name;
  return `${base} + ${p.rules.map((r) => ruleChip(r, p.grudge)).join(" + ") || `${p.default} all night`}`;
};
/** "opens SHARE · else GATHER"; "always GATHER" for a stall with one action and no rules; "GATHER by default" when rules exist. */
const baseChip = (p: Policy) =>
  p.opening !== p.default
    ? `opens ${ACTION_CHIP[p.opening]} · else ${ACTION_CHIP[p.default]}`
    : p.rules.length ? `${ACTION_CHIP[p.default]} by default` : `always ${ACTION_CHIP[p.default]}`;
/** A settled stall's rules, shown when you tap its awning: rules are public once a night has closed. */
const rulesLine = (s: PublicStall) => {
  const k = presetOf(s.policy);
  return `rules: ${k ? `${PRESET_LABEL[k]} · ` : ""}${baseChip(s.policy)}${s.policy.rules.map((r) => ` · ${ruleChip(r, s.policy.grudge)}`).join("")}`;
};
const postUrl = (postId: string | null) => (postId ? `https://www.reddit.com/comments/${postId.replace(/^t3_/, "")}` : null);
const safe = <T,>(f: () => T, fallback: T): T => {
  try {
    return f();
  } catch {
    return fallback;
  }
};

function runPractice(rec: NightRecord, policy: Policy, myId: Hex | null, label: string): Run {
  const t0 = performance.now();
  const { field, id } = practiceField(rec.field, rec.night, policy, myId, label);
  const res = traceNight(rec.night, rec.seed, field, rec.meta.tableId);
  const story = storyOf(res, field, id);
  const ms = Math.round(performance.now() - t0); // measured on this device: the practice night's cost (HUMAN phone check)
  console.log(`PRACTICE night-${rec.night} ${field.length} stalls ${ms} ms`);
  return { policy, res, story, id, ms };
}

function actionMix(run: Run): number[] {
  const i = run.res.field.findIndex((a) => a.id.toLowerCase() === run.id.toLowerCase());
  const c = [0, 0, 0, 0];
  run.res.trace!.forEach((row) => c[row.act[i]]++);
  const total = c.reduce((a, b) => a + b, 0) || 1;
  return c.map((x) => x / total);
}

// ---------- the what-if worker (returning players and edited drafts) ----------
let worker: Worker | null = null;
let workerBroken = false;
let job = 0;
/** last time the worker said anything (any job): a live worker reports progress every 8 candidates */
let heardAt = 0;
const WORKER_SILENCE_MS = 6000;
function killWorker() {
  workerBroken = true;
  try {
    worker?.terminate();
  } catch {
    /* already gone */
  }
  worker = null;
}
/**
 * Worker first (inlined into the bundle); if the webview refuses it — an error event, or a worker that was created but
 * never speaks (CSP behaviour varies) — the same search runs on the main thread, yielding, so the chip never hangs.
 */
function searchInWorker(rec: NightRecord, policy: Policy, myId: Hex | null): Promise<Suggestion> {
  const fallback = () => suggestAsync(rec.night, rec.seed, rec.field, policy, myId, undefined, rec.meta.tableId);
  if (workerBroken) return fallback();
  return new Promise((resolve) => {
    let w: Worker;
    try {
      w = worker ??= new WhatIfWorker();
    } catch {
      workerBroken = true;
      return resolve(fallback());
    }
    const mine = ++job;
    let watch = 0;
    // every handler works on its own `w`: a sibling search that killed the worker must not leave this one hanging
    const done = () => {
      clearInterval(watch);
      w.removeEventListener("message", onMsg);
      w.removeEventListener("error", onErr);
    };
    const giveUp = () => {
      done();
      if (worker === w) killWorker();
      resolve(fallback());
    };
    const onMsg = (e: MessageEvent) => {
      heardAt = performance.now();
      if (e.data.job !== mine || e.data.progress) return;
      done();
      if (e.data.error) resolve(fallback());
      else resolve(e.data.result as Suggestion);
    };
    const onErr = () => giveUp();
    watch = window.setInterval(() => {
      if (performance.now() - heardAt >= WORKER_SILENCE_MS) giveUp();
    }, 1000);
    w.addEventListener("message", onMsg);
    w.addEventListener("error", onErr);
    heardAt = performance.now();
    w.postMessage({ job: mine, n: rec.night, seed: rec.seed, field: rec.field, policy, myId, tableId: rec.meta.tableId });
  });
}

/** keeps "1×" on the line of the name it counts (a non-breaking space before every N×) */
const glue = (s: string) => s.replace(/ (\d+×)/g, "\u00a0$1");

/** "your record · 5 nights traded · best #2 · 🏮 1 lantern" from the per-player record the settle keeps (user:{id}:stats). */
function recordLine(st: { nights?: string; bestRank?: string; lanterns?: string } | undefined) {
  const nights = Number(st?.nights ?? 0);
  if (!nights) return null;
  const best = Number(st?.bestRank ?? 0);
  const lan = Number(st?.lanterns ?? 0);
  return (
    <p className="muted small record">
      your record · <span className="data">{nights}</span> night{nights === 1 ? "" : "s"} traded
      {best ? <> · best <span className="data">#{best}</span> among redditors</> : null}
      {lan ? <> · <LampIcon /> <span className="data">{lan}</span> lantern{lan === 1 ? "" : "s"}</> : null}
    </p>
  );
}

function Game() {
  const [init, setInit] = useState<InitState | null>(null);
  const [rec, setRec] = useState<NightRecord | null>(null);
  const [lastRes, setLastRes] = useState<NightResult | null>(null);
  const [replayOk, setReplayOk] = useState(true);
  const [screen, setScreen] = useState<Screen>("loading");
  const [err, setErr] = useState<string | null>(null);
  const [shared, setShared] = useState<{ rec: NightRecord; res: NightResult; story: Story } | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [history, setHistory] = useState<Run[]>([]);
  const [sugg, setSugg] = useState<Suggestion | "loading" | "error" | null>(null);
  const [busy, setBusy] = useState(false);
  const [sealed, setSealed] = useState<{ night: number; counting: boolean; streak: number; from: number; name: string | null; flair: string | null } | null>(null);
  const [closed, setClosed] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [origin, setOrigin] = useState<number | null>(null); // the rank before any what-if (the delta's baseline)
  const suggJob = useRef(0);
  const [suggMs, setSuggMs] = useState<number | null>(null);
  const [emptyDraft, setEmptyDraft] = useState<Policy | null>(null);
  const [copyFallback, setCopyFallback] = useState<string | null>(null);
  const [stageDone, setStageDone] = useState(false);
  const [baseRun, setBaseRun] = useState<Run | null>(null); // breakfast: your real night (the stage always plays it)
  const presetRuns = useRef(new Map<PresetKey, Run>());

  const myId = init?.me?.id ?? null;
  const inLast = !!(rec && myId && rec.field.some((s) => !s.house && s.id.toLowerCase() === myId.toLowerCase()));
  const myLabel = init?.username ?? "YOU";
  const now = useNow(init?.now ?? Date.now());

  useEffect(() => setConfirmClose(false), [screen]);
  const refreshInit = useCallback(() => getInit().then(setInit).catch(() => undefined), []);

  // ---------- load ----------
  useEffect(() => {
    (async () => {
      const s = await getInit();
      setInit(s);
      if (!s.last) {
        const draft = s.loggedIn ? Policy.safeParse(safe(() => JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null"), null)) : null;
        if (draft?.success) setEmptyDraft(draft.data);
        return setScreen("empty");
      }
      let r: NightRecord;
      try {
        r = await getNight(s.last.night);
      } catch (e) {
        // the replay is optional: a failed night read must not wall off tonight's market (sealing needs init only)
        setErr(humanErrorBeside(String((e as Error)?.message ?? e), "Last night's replay could not load just now"));
        return setScreen("empty");
      }
      setRec(r);
      const res = traceNight(r.night, r.seed, r.field, r.meta.tableId);
      const ok = !!r.result && res.resultHash === r.result.resultHash;
      setReplayOk(ok);
      setLastRes(res);
      const meId = s.me?.id;
      const mine = !!meId && r.field.some((x) => !x.house && x.id.toLowerCase() === meId.toLowerCase());
      // a shared link ({n, stall}) opens that night's replay on the sharer's stall
      const raw = safe(() => getShareData(), undefined);
      const data = raw ? safe(() => JSON.parse(raw) as { n?: number; stall?: string; invite?: number; from?: string }, {}) : {};
      if (data.stall && typeof data.n === "number") {
        try {
          const sr = data.n === r.night ? r : await getNight(data.n);
          const sres = data.n === r.night ? res : traceNight(sr.night, sr.seed, sr.field, sr.meta.tableId);
          if (sr.field.some((x) => x.id.toLowerCase() === data.stall!.toLowerCase())) {
            setShared({ rec: sr, res: sres, story: storyOf(sres, sr.field, data.stall as Hex) });
            return setScreen("shared");
          }
        } catch {
          /* fall through to the normal opener */
        }
      }
      // an invite ({n, invite, from}) says who asked you in; the name is checked, the link is untrusted text
      if (data.invite && typeof data.n === "number") {
        const who = typeof data.from === "string" && /^[A-Za-z0-9_-]{3,20}$/.test(data.from) ? `u/${data.from}` : "a redditor";
        // an invite opened after its night closed still says who asked, without naming a night that is over
        const where = init && data.n < init.night ? "the market" : `Night ${data.n}`;
        safe(() => showToast(`${who} invited you to ${where}: pick a ticket to join their market`), undefined);
      }
      // a draft kept across the login boundary goes straight back to its practice night
      const kept = safe(() => sessionStorage.getItem(DRAFT_KEY), null);
      if (kept && s.loggedIn) {
        const p = Policy.safeParse(safe(() => JSON.parse(kept), null));
        safe(() => sessionStorage.removeItem(DRAFT_KEY), undefined);
        if (p.success) {
          startPractice(r, p.data, mine ? meId! : null, s.username ?? "YOU");
          return;
        }
      }
      if (mine && ok) {
        const st = storyOf(res, r.field, meId!);
        const own = r.field.find((x) => x.id.toLowerCase() === meId!.toLowerCase())!;
        const real = { policy: own.policy, res, story: st, id: meId! };
        setRun(real);
        setBaseRun(real);
        setOrigin(st.rank);
        setScreen("breakfast");
        loadSuggestion(r, own.policy, meId!);
      } else setScreen(ok ? "opener" : "pick");
    })().catch((e) => {
      setErr(humanErrorBeside(String((e as Error)?.message ?? e), "The street could not be loaded just now"));
      setScreen("error");
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // the four tickets' practice nights, computed once (tapping a ticket is then instant) + their action mix
  const mixCache = useRef<{ key: string; out: Map<PresetKey, number[]> } | null>(null);
  const mixes = useMemo(() => {
    if (!rec || screen !== "pick") return null;
    // four traced practice nights: computed once per night + player, not again on every return to the pick screen
    const key = `${rec.night}|${inLast ? myId : ""}|${myLabel}`;
    if (mixCache.current?.key === key) return mixCache.current.out;
    const out = new Map<PresetKey, number[]>();
    for (const k of PRESET_KEYS) {
      const r = runPractice(rec, presetPolicy(k), inLast ? myId : null, myLabel);
      presetRuns.current.set(k, r);
      out.set(k, actionMix(r));
    }
    mixCache.current = { key, out };
    return out;
  }, [rec, screen, inLast, myId, myLabel]);

  // ---------- suggestion: cached server answer for a cold preset, the Worker for everything else ----------
  const loadSuggestion = useCallback(
    (r: NightRecord, policy: Policy, own: Hex | null) => {
      const mine = ++suggJob.current; // only the latest request may paint its chip
      setSugg("loading");
      const k = presetOf(policy);
      const p: Promise<Suggestion> =
        !own && k
          ? getSuggest(k, r.night)
              // the cached answer must be for the night on screen, else search this night here
              .then((s) => (s.night === r.night ? s : searchInWorker(r, policy, null)))
              .catch(() => searchInWorker(r, policy, null))
          : searchInWorker(r, policy, own);
      const t0 = performance.now();
      p.then((s) => {
        if (mine !== suggJob.current) return;
        setSuggMs(Math.round(performance.now() - t0));
        setSugg(s);
      }).catch(() => mine === suggJob.current && setSugg("error"));
    },
    [],
  );

  function startPractice(r: NightRecord, policy: Policy, own: Hex | null, label: string) {
    const k = presetOf(policy);
    const cached = k ? presetRuns.current.get(k) : undefined;
    const next = cached && canonical(cached.policy) === canonical(policy) && own === (inLast ? myId : null) ? cached : runPractice(r, policy, own, label);
    setRun(next);
    setHistory([]);
    setOrigin(next.story.rank);
    setStageDone(false);
    setScreen("practice");
    loadSuggestion(r, policy, own);
  }

  function tryPolicy(policy: Policy) {
    if (!rec || !run) return;
    const next = runPractice(rec, policy, inLast ? myId : null, myLabel);
    setHistory((h) => [run, ...h].slice(0, 3)); // Semalam MAX_VARIANTS
    setRun(next);
    setStageDone(true);
    loadSuggestion(rec, policy, inLast ? myId : null);
  }

  function undo() {
    if (!history.length || !rec) return;
    const [prev, ...rest] = history;
    setRun(prev);
    setHistory(rest);
    loadSuggestion(rec, prev.policy, inLast ? myId : null);
  }

  async function onSeal(policy: Policy) {
    if (!init?.loggedIn) {
      safe(() => sessionStorage.setItem(DRAFT_KEY, JSON.stringify(policy)), undefined);
      safe(() => showLoginPrompt(), undefined);
      return;
    }
    setBusy(true);
    const k = presetOf(policy);
    const r = await postSeal(k ? { preset: k } : { policy }).catch((e): SealReply => ({ error: String(e) }));
    setBusy(false);
    if (r.error || !r.night) return safe(() => showToast(humanError(r.error, "Your stall could not be sealed")), undefined);
    safe(() => sessionStorage.removeItem(DRAFT_KEY), undefined);
    setSealed({ night: r.night, counting: !!r.counting, streak: r.streak ?? 0, from: r.from ?? r.night - 1, name: nameOf(policy), flair: r.userFlair ?? null });
    setClosed(false);
    setScreen("sealed");
    refreshInit();
  }

  async function onKeep() {
    setBusy(true);
    const r = await postKeep().catch((e): SealReply => ({ error: String(e) }));
    setBusy(false);
    if (r.error || !r.night) return safe(() => showToast(humanError(r.error, "Your stall could not be kept")), undefined);
    setSealed({ night: r.night, counting: !!r.counting, streak: r.streak ?? 0, from: r.from ?? r.night - 1, name: baseRun ? nameOf(baseRun.policy) : null, flair: r.userFlair ?? null });
    setClosed(false);
    setScreen("sealed");
    refreshInit();
  }

  async function onClose() {
    if (busy) return;
    if (!confirmClose) {
      setConfirmClose(true); // one-tap destructive → a second tap within 4 s confirms
      if (confirmTimer.current) clearTimeout(confirmTimer.current);
      confirmTimer.current = setTimeout(() => setConfirmClose(false), 4000);
      return;
    }
    setConfirmClose(false);
    const r = await postClose().catch((e): SealReply => ({ error: String(e) }));
    if (r.error) return safe(() => showToast(humanError(r.error, "Your stall could not be closed")), undefined);
    setClosed(true);
    refreshInit();
  }

  function share(data: object, text: string) {
    showShareSheet({ data: JSON.stringify(data).slice(0, 1024), title: "Semalam: Night Market", text }).catch(() => undefined);
  }

  async function copyResult(st: Story, policy: Policy, night: number) {
    const r = st.topRobber;
    const line = `🏮 finished #${st.rank} of ${st.fieldSize} on Night ${night} · ${r ? `robbed ${r.count}× by ${r.house ? `HOUSE · ${r.label}` : plain(r.label)}` : "nobody robbed me"} · ${policySummary(policy)}`;
    let ok = false;
    try {
      await navigator.clipboard.writeText(line);
      ok = true;
    } catch {
      setCopyFallback(line);
    }
    if (ok) {
      safe(() => showToast("result copied — paste it as your comment"), undefined);
      const url = postUrl(init?.postId ?? null);
      if (url) safe(() => navigateTo(url), undefined);
    }
  }

  // ---------- pieces ----------
  const header = init && (
    <header className="top">
      <h1 className="display"><span className="brand-pre">SEMALAM · </span>NIGHT {init.night}</h1>
      <span className="muted small">
        {init.counting ? (
          <>counting · {resultsBy(init.closesAt, now)}</>
        ) : (
          <>
            closes in <span className="data">{countdown(init.closesAt, now)}</span>
          </>
        )}
      </span>
      <span className="tonight"><b>TONIGHT · {tableLabel(init.tableId)}</b> {tableTail(init.tableId)}</span>
    </header>
  );

  const lanternLine = (() => {
    if (!rec?.result) return null;
    const l = rec.result.lantern;
    const holder = l && !l.house ? rec.field.find((s) => s.id.toLowerCase() === l.id.toLowerCase()) : undefined;
    if (rec.night === 0) return "Night 0 · house rehearsal · 30 house stalls";
    return `Night ${rec.night} · ${rec.result.redditors} redditor${rec.result.redditors === 1 ? "" : "s"} · ${rec.result.house} house · ${
      holder ? `${plain(holder.label)} held the lantern (best redditor stall)` : "the house held the lantern"
    }`;
  })();

  // Verb agreement: "you hold" / "fajar holds"; one carried stall "trades", several "trade" (P6: the video caught "you holds").
  const holdsLine = (who: string) => `${who} ${who === "you" ? "hold" : "holds"} the lantern`;
  const carryLine = (carry: number, redditors: number) =>
    carry === redditors
      ? redditors === 1
        ? "last night's one redditor stall trades again tonight"
        : `all ${redditors} of last night's redditor stalls trade again tonight`
      : `${carry} of last night's ${redditors} redditor stall${redditors === 1 ? "" : "s"} ${carry === 1 ? "trades" : "trade"} again tonight`;

  const resultLine = init && (
    <p className="result-line">
      Tonight: <span className="data">{init.sealed}</span> sealed ·{" "}
      {init.counting ? `counting, ${resultsBy(init.closesAt, now)}` : <>closes in <span className="data">{countdown(init.closesAt, now)}</span></>}
      {init.last?.lantern && !init.last.lantern.house ? ` · ${holdsLine(plain(init.last.lantern.label))}` : ""}
      {init.street && init.street.redditors > 0
        ? ` · ${carryLine(init.street.carry, init.street.redditors)}`
        : ""}
    </p>
  );

  const sealCta = (policy: Policy, label?: string) =>
    init?.loggedIn ? (
      <button type="button" className="cta" disabled={busy} onClick={() => onSeal(policy)}>
        {busy ? "SEALING…" : label ?? `SEAL FOR NIGHT ${init.counting ? init.night + 1 : init.night}`}
      </button>
    ) : (
      <button type="button" className="cta" onClick={() => onSeal(policy)}>SIGN IN TO SEAL YOUR STALL<span className="cta-sub">your draft is kept</span></button>
    );

  const sealNote = init?.loggedIn ? (
    <ul className="facts small" aria-label="how sealing works">
      <li><b>Hidden</b> new or changed rules stay secret until the close, then play under your name in the replay.</li>
      <li><b>Kept</b> your rules trade every night, public after their first close, until you re-seal or close (21 nights at most); KEEP MY STREAK re-seals the same rules and keeps your streak.</li>
      <li><b>Named</b> last night's top redditor stall goes in the next post's title.</li>
    </ul>
  ) : (
    <p className="seal-note small">Sealing puts your stall in tonight's real market; your rules stay hidden until the close.</p>
  );

  // ---------- screens ----------
  if (closed && screen !== "sealed")
    return (
      <main className="wrap">
        {header}
        <section className="hang is-closed" aria-hidden="true">
          <LampString lamps={Array.from({ length: 16 }, () => ({ h: 1 as const, b: 1 }))} />
          <div className="hang-awning"><Awning text={myLabel} house={false} /></div>
        </section>
        <Ticket className="result-ticket">
          <p className="display">STALL CLOSED</p>
          <p>Your stall is out of the market: it trades in no night that closes from now on. Your streak and past nights stay. Seal again any night before the close to reopen it.</p>
          {init && !init.counting && <p className="muted small">The next market closes in <span className="data">{countdown(init.closesAt, now)}</span>.</p>}
        </Ticket>
        <button type="button" className="cta" onClick={() => { setClosed(false); setScreen(rec ? "pick" : "empty"); }}>OPEN A STALL AGAIN</button>
      </main>
    );
  if (screen === "loading") return <main className="wrap"><p className="muted">opening the market…</p></main>;
  if (screen === "error")
    return (
      <main className="wrap">
        <h1 className="display">THE MARKET DID NOT OPEN</h1>
        <p>{err}.</p>
        <p>Nothing was sealed and nothing was lost.</p>
        <button type="button" className="cta" onClick={() => window.location.reload()}>TRY AGAIN</button>
      </main>
    );
  if (screen === "empty")
    return (
      <main className="wrap">
        {header}
        {init?.last && err ? (
          <>
            <p>{err}.</p>
            <p>
              Tonight's market is open: you can still seal your stall below ·{" "}
              <button type="button" className="link" onClick={() => window.location.reload()}>load the replay again</button>
            </p>
          </>
        ) : (
          <p>The market opens tonight · 30 house stalls · 0 redditors yet — be the first awning.</p>
        )}
        {init?.me?.sealedTonight && <p className="small sealed-line"><span className="display">SEALED · NIGHT {init.night}</span> tapping a ticket replaces your rules</p>}
        {emptyDraft && <p className="small">your kept draft: {policySummary(emptyDraft)}</p>}
        {emptyDraft ? (
          sealCta(emptyDraft)
        ) : (
          <div className="tickets">
            {PRESET_KEYS.map((k) => (
              <button key={k} type="button" className="ticket preset" onClick={() => onSeal(presetPolicy(k))}>
                <span className="display preset-name">{PRESET_LABEL[k]}</span>
                <span className="preset-read">{PRESET_READBACK[k]}</span>
              </button>
            ))}
          </div>
        )}
        {sealNote}
      </main>
    );

  if (screen === "shared" && shared) {
    const st = shared.story;
    const who = plain(st.label);
    return (
      <main className="wrap">
        {header}
        <h2 className="section">{who}'s night · Night {shared.rec.night}</h2>
        <Stage res={shared.res} field={shared.rec.field} youId={st.id} youText={who} beats={st.beats} robber={st.topRobber} onDone={() => setStageDone(true)} />
        <Ticket stub={`NIGHT ${shared.rec.night}`}>
          <Stamp kind="settled">SETTLED · #{st.rank} OF {st.fieldSize}</Stamp>
          <RobberHero st={st} victim={who} />
        </Ticket>
        <button type="button" className="cta" onClick={() => setScreen("pick")}>OPEN YOUR OWN STALL →</button>
      </main>
    );
  }

  if (screen === "opener" && rec && lastRes) {
    return (
      <main className="wrap">
        {header}
        <h2 className="section">{rec.night === 0 ? "Night 0 · house rehearsal" : `last night · Night ${rec.night}`}</h2>
        <FieldReplay res={lastRes} captions={theftCaptions(lastRes, rec.field)} onDone={() => setScreen("pick")} onEnd={() => setStageDone(true)} />
        <p className="muted small opener-why">Pick a ticket tonight and tweak up to three rules. At the nightly close every sealed or kept stall plays 300 turns; breakfast shows who robbed you.</p>
        <button type="button" className="cta" onClick={() => setScreen("pick")}>PICK A TICKET →</button>
        {stageDone && (
          <>
            <p className="lantern-line">{lanternLine}</p>
            <StreetGrid res={lastRes} field={rec.field} limit={12} describe={rulesLine} />
          </>
        )}
      </main>
    );
  }

  if (screen === "pick" && rec) {
    return (
      <main className="wrap">
        {header}
        {!replayOk && (
          <>
            <p className="muted small">replay unavailable for this night — the ranking below is the stored result</p>
            <StreetGrid res={null} field={rec.field} limit={12} describe={rulesLine} />
          </>
        )}
        <h2 className="section">pick a ticket · it plays last night's real market</h2>
        <div className="tickets">
          {PRESET_KEYS.map((k) => (
            <button key={k} type="button" className="ticket preset" onClick={() => startPractice(rec, presetPolicy(k), inLast ? myId : null, myLabel)}>
              <span className="display preset-name">{PRESET_LABEL[k]}</span>
              <span className="preset-read">{PRESET_READBACK[k]}</span>
              {mixes?.get(k) && (
                <span className="mix" aria-hidden="true">
                  {mixes.get(k)!.map((w, a) => (w > 0 ? <span key={a} className={`mix-${ACT_CLASS[a]}`} style={{ flexGrow: w }} /> : null))}
                </span>
              )}
            </button>
          ))}
        </div>
        <p className="muted small legend">The bar shows how each ticket played last night:{" "}
          {ACT_CLASS.map((a) => <span key={a} className="legend-item"><span className={`swatch mix-${a}`} aria-hidden="true" />{a}</span>)}
        </p>
      </main>
    );
  }

  if ((screen === "practice" || screen === "breakfast") && rec && run) {
    const st = run.story;
    const breakfast = screen === "breakfast";
    const prev = history[0];
    const cold = !inLast;
    return (
      <main className="wrap">
        {header}
        <h2 className="section">
          {breakfast ? `your night · Night ${rec.night}` : `practice · ${nameOf(run.policy)} on Night ${rec.night}'s real market`}
        </h2>
        {breakfast && baseRun ? (
          <Stage key="breakfast" res={baseRun.res} field={rec.field} youId={baseRun.id} youText={myLabel} beats={baseRun.story.beats} robber={baseRun.story.topRobber} onDone={() => setStageDone(true)} />
        ) : !stageDone ? (
          <Stage key={canonical(run.policy)} res={run.res} field={practiceField(rec.field, rec.night, run.policy, inLast ? myId : null, myLabel).field} youId={run.id} youText={inLast ? myLabel : "YOU"} beats={st.beats} robber={st.topRobber} onDone={() => setStageDone(true)} />
        ) : null}
        {stageDone && (<>
        <Ticket stub={`NIGHT ${rec.night}`} className="result-ticket drop">
          <Stamp kind={breakfast && !history.length ? "settled" : "practice"}>
            {breakfast ? (history.length ? "WHAT-IF" : "SETTLED") : "PRACTICE"} · #{st.rank} OF {st.fieldSize}
          </Stamp>
          {history.length > 0 && origin !== null && (
            <p className="delta display">{origin === st.rank ? `still #${st.rank} — no change` : `#${origin} → #${st.rank}`}</p>
          )}
          <RobberHero st={st} />
          <p>{glue(breakfast ? robbedLine(st) : effectLine(st))}</p>
          <p className="sub">
            {breakfast
              ? `${st.fieldSize} stalls · ${st.redditors} redditor${st.redditors === 1 ? "" : "s"}`
              : cold && presetOf(run.policy)
                ? `practice uses last night's real stalls — everyone who taps ${nameOf(run.policy)} gets this same night.`
                : cold
                ? "practice uses last night's real stalls, with your edited stall in it."
                : "last night's market, with you in it."}
            {!breakfast && init && rec.meta.tableId !== init.tableId && <><br />Last night's mood: {tableLabel(rec.meta.tableId)} · tonight: {tableLabel(init.tableId)}.</>}
          </p>
          {breakfast && <p className="muted small">{reportLine(st)}</p>}
        </Ticket>

        {/* practice: experiment, then seal · breakfast: the keep/seal decision first, the what-if after it */}
        {!breakfast && <WhatIf policy={run.policy} sugg={sugg} onTry={tryPolicy} onUndo={history.length ? undo : undefined} />}

        {resultLine}
        {(init?.me?.sealedTonight || init?.me?.sealedNext) && (
          <p className="small sealed-line">
            <span className="display">SEALED · NIGHT {init.me.sealedTonight ? init.night : init.night + 1}</span>{" "}
            {init.me.sealedTonight ? "your stall is in tonight's market" : "your stall opens on the next night"} — sealing again replaces its rules
          </p>
        )}
        {breakfast && init?.me?.keepable ? (
          <>
            <button type="button" className="cta" disabled={busy} onClick={onKeep}>{busy ? "KEEPING…" : "KEEP MY STREAK · same rules"}</button>
            {canonical(run.policy) !== canonical(rec.field.find((s) => s.id.toLowerCase() === run.id.toLowerCase())?.policy ?? run.policy) &&
              sealCta(run.policy, "SEAL THESE RULES")}
          </>
        ) : (
          sealCta(run.policy, init?.me?.sealedTonight || init?.me?.sealedNext ? "RE-SEAL THESE RULES" : undefined)
        )}
        {sealNote}
        {breakfast && (
          <>
            <div className="actions-2">
              {/* the real night only — never a what-if rank */}
              <button type="button" className="btn2" onClick={() => share({ n: rec.night, stall: (baseRun ?? run).id }, `I finished #${(baseRun ?? run).story.rank} of ${(baseRun ?? run).story.fieldSize} in the night market`)}>Share my night</button>
              <button type="button" className="btn2" onClick={() => copyResult((baseRun ?? run).story, (baseRun ?? run).policy, rec.night)}>Copy my result</button>
            </div>
            {copyFallback && <p className="copy-fallback data" tabIndex={0}>{copyFallback}</p>}
            <WhatIf policy={run.policy} sugg={sugg} onTry={tryPolicy} onUndo={history.length ? undo : undefined} />
            <div className="quiet-row">
              {postUrl(init?.postId ?? null) && (
                <button type="button" className="link" onClick={() => safe(() => navigateTo(postUrl(init?.postId ?? null)!), undefined)}>Talk it over in the thread</button>
              )}
              <button type="button" className="link" onClick={() => setScreen("pick")}>practice another ticket</button>
            </div>
            <h2 className="section">the street · {rec.field.length} stalls</h2>
            <StreetGrid res={run.res} field={rec.field} youId={run.id} limit={12} collapsible describe={rulesLine} />
          </>
        )}
        {!breakfast && <button type="button" className="link" onClick={() => setScreen("pick")}>← other tickets</button>}
        </>)}
        <details className="proof-box">
          <summary className="link">How do I know it's fair?</summary>
          <p className="proof small">
            {rec.night === 0
              ? <>Night 0 is the house rehearsal, run once at install; its seed commit <span className="data">{rec.meta.seedCommit.slice(0, 10)}…</span> (a fingerprint of the seed, fixed before the run) is public with the result · replay{" "}</>
              : <>Night {rec.night}'s seed was committed at <span className="data">{rec.meta.seedCommit.slice(0, 10)}…</span> in its post, before it closed · replay{" "}</>}
            {replayOk ? <span className="ok">✓ matches</span> : "✗ unavailable"}
          </p>
          {(run.ms !== undefined || suggMs !== null) && (
            <p className="proof tiny">
              on this device: {run.ms !== undefined ? `practice night ${run.ms} ms` : "your real night"}
              {suggMs !== null ? ` · suggestion ready ${suggMs} ms after the tap` : ""}
            </p>
          )}
        </details>
        {breakfast && stageDone && (init?.me?.lampLeftOn || init?.me?.sealedTonight || init?.me?.sealedNext || init?.me?.keepable) && !init?.me?.closed && (
          <div className="foot-row">
            <button type="button" className="link quiet" onClick={async () => { await onClose(); }}>{confirmClose ? "tap again to close your stall" : "Close my stall"}</button>
          </div>
        )}
      </main>
    );
  }

  if (screen === "sealed" && sealed && init) {
    const streak = sealed.streak;
    if (closed)
      return (
        <main className="wrap">
          {header}
          <section className="hang is-closed" aria-hidden="true">
            <LampString lamps={Array.from({ length: 16 }, () => ({ h: 1 as const, b: 1 }))} />
            <div className="hang-awning"><Awning text={myLabel} house={false} /></div>
          </section>
          <Ticket className="result-ticket">
            <p className="display">STALL CLOSED</p>
            <p>Your stall is out of the market: it trades in no night that closes from now on. Your streak and past nights stay.</p>
          </Ticket>
          <button type="button" className="cta" onClick={() => { setClosed(false); setScreen(rec ? "pick" : "empty"); }}>OPEN A STALL AGAIN</button>
        </main>
      );
    return (
      <main className="wrap">
        {header}
        <section className="hang" aria-label={`your stall ${sealed.counting ? `opens on Night ${sealed.night}` : "hangs in tonight's market"}`}>
          <LampString lamps={init.street?.lamps?.length ? init.street.lamps : Array.from({ length: 16 }, () => ({ h: 1 as const, b: 3 }))} />
          <div className="hang-awning"><Awning text={myLabel} house={false} you /></div>
        </section>
        <Ticket className="result-ticket drop">
          <Stamp kind="sealed">SEALED · NIGHT {sealed.night}</Stamp>
          {sealed.name && <p className="sealed-name display">{sealed.name} · {sealed.counting ? `opens Night ${sealed.night}` : "hanging tonight"}</p>}
          {!sealed.counting && !init.counting && <p className="small"><span className="data">{init.sealed}</span> stall{init.sealed === 1 ? "" : "s"} sealed for Night {init.night} so far</p>}
          {sealed.counting && <p className="sub">Night {sealed.from} is being counted, so your stall opens on Night {sealed.night}.</p>}
          <p>
            {streak > 0 ? (
              <>
                <LampIcon /> <span className="data">{streak}</span> night streak
              </>
            ) : (
              "seal tomorrow too to start a streak"
            )}
          </p>
          {sealed.flair && <p className="small muted">your user flair in this sub now reads “{sealed.flair}”</p>}
          {recordLine(init.me?.stats)}
          <p className="muted">{sealed.counting || init.counting ? <>Night {sealed.from} is still being counted · {resultsBy(init.closesAt, now)}</> : <>your rules stay hidden until the close</>} · breakfast is the replay of who robbed you</p>
        </Ticket>
        <button type="button" className="cta" onClick={() => share({ n: sealed.night, invite: 1, from: init.username ?? undefined }, `I opened a stall for Night ${sealed.night}. Come rob me.`)}>
          SHARE AN INVITE
        </button>
        <div className="quiet-row">
          <button type="button" className="link" onClick={() => (context.subredditName ? safe(() => navigateTo(`https://www.reddit.com/r/${context.subredditName}`), undefined) : safe(() => showToast("open this post from the subreddit to join it"), undefined))}>Join the sub</button>
        </div>
        <div className="foot-row">
          <button type="button" className="link quiet" onClick={onClose}>{confirmClose ? "tap again to close your stall" : "Close my stall"}</button>
        </div>
      </main>
    );
  }
  return <main className="wrap"><p className="muted">…</p></main>;
}

// ---------- the payoff: who robbed you, as the ticket's headline ----------
function RobberHero({ st, victim = "you" }: { st: Story; victim?: string }) {
  const r = st.topRobber;
  if (!r) return <p className="robber kind"><LampIcon /> {robberLine(st, victim)}</p>;
  return (
    <div className="robber-hero" role="group" aria-label={robberLine(st, victim)}>
      <p className="robber-name display">
        {r.house && <span className="robber-house">HOUSE</span>}
        {r.label}
      </p>
      <p className="robber-stamp display" aria-hidden="true">ROBBED {victim === "you" ? "YOU" : victim.toUpperCase()} {r.count}×</p>
      <p className="robber-when small" aria-hidden="true"><span className="data">−{r.coins}c</span> in all · worst at turn <span className="data">{r.worstTurn}</span></p>
    </div>
  );
}

// ---------- S4: one-rule what-if ----------
function WhatIf({ policy, sugg, onTry, onUndo }: { policy: Policy; sugg: Suggestion | "loading" | "error" | null; onTry: (p: Policy) => void; onUndo?: () => void }) {
  const [adding, setAdding] = useState(false);
  const [cond, setCond] = useState<(typeof CONDITIONS)[number]>("partner_stole_from_me");
  const [act, setAct] = useState<(typeof ACTIONS)[number]>("STEAL");
  const [n, setN] = useState<number>(TURN_AFTER_N[0]);
  const [refused, setRefused] = useState<string | null>(null);
  const shadow = shadowed(policy);
  const drop = (i: number) => onTry(Policy.parse({ ...policy, rules: policy.rules.filter((_, k) => k !== i) }));
  const add = () => {
    const rule = cond === "turn_after" ? { if: cond, n, then: act } : { if: cond, then: act };
    const next = Policy.safeParse({ ...policy, grudge: cond === "partner_stole_from_me" && policy.grudge === 0 ? 1 : policy.grudge, rules: [...policy.rules, rule] });
    if (next.success && shadowed(next.data).length <= shadow.length) {
      setAdding(false);
      setRefused(null);
      onTry(next.data);
    } else setRefused(next.success ? "that rule could never fire: an earlier rule already matches first" : "that rule is not allowed with this stall");
  };
  return (
    <section className="whatif" aria-label="what if one rule were different">
      <h2 className="section">what if · one rule different, same night</h2>
      <div className="chips">
        <span className="chip base">{baseChip(policy)}</span>
        {policy.rules.map((r, i) => (
          <button key={i} type="button" className={`chip${shadow.some(([j]) => j === i) ? " shadowed" : ""}`} onClick={() => drop(i)} aria-label={`drop rule ${i + 1}: ${ruleChip(r, policy.grudge)}`}>
            {ruleChip(r, policy.grudge)} <span aria-hidden="true">×</span>
          </button>
        ))}
        {policy.rules.length < 3 && (
          <button type="button" className="chip add" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
            + one rule
          </button>
        )}
      </div>
      {shadow.length > 0 && <p className="muted small">rule {shadow[0][0] + 1} can never fire — rule {shadow[0][1] + 1} already matches first</p>}
      {adding && (
        <div className="add-rule">
          <label>
            if
            <select value={cond} onChange={(e) => setCond(e.target.value as typeof cond)}>
              {CONDITIONS.map((c) => (
                <option key={c} value={c}>{ruleChip(c === "turn_after" ? { if: c, n, then: "GATHER" } : { if: c, then: "GATHER" }, Math.max(1, policy.grudge)).replace(/ → GATHER$/, "").replace(/^if /, "")}</option>
              ))}
            </select>
          </label>
          {cond === "turn_after" && (
            <select value={n} onChange={(e) => setN(Number(e.target.value))} aria-label="turn">
              {TURN_AFTER_N.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          )}
          <label>
            →
            <select value={act} onChange={(e) => setAct(e.target.value as typeof act)}>
              {ACTIONS.map((a) => <option key={a} value={a}>{ACTION_CHIP[a]}</option>)}
            </select>
          </label>
          <button type="button" className="chip after" onClick={add}>try it</button>
          {refused && <p className="small" role="alert">{refused}</p>}
        </div>
      )}
      <div className="suggest" aria-live="polite">
        {sugg === "loading" && <p className="muted small">checking every single-rule change on this night…</p>}
        {sugg === "error" && <p className="muted small">the suggestion could not be computed on this device</p>}
        {sugg && typeof sugg === "object" && sugg.kind === "chip" && (
          <button type="button" className="suggest-stub suggested" onClick={() => onTry(sugg.policy)} aria-label={`try ${sugg.chip}: rank ${sugg.from} to ${sugg.to}`}>
            <span className="suggest-rule">{sugg.chip}<span className="suggest-try">try it</span></span>
            <span className="suggest-delta display">#{sugg.from} → #{sugg.to}</span>
          </button>
        )}
        {sugg && typeof sugg === "object" && sugg.kind === "preset" && (
          <p className="small">
            no one-rule change helps {nameOf(policy)} on this night · a different ticket would have:{" "}
            <button type="button" className="suggest-stub" onClick={() => onTry(sugg.policy)}>
              <span className="suggest-rule">{sugg.label}<span className="suggest-try">try it</span></span>
              <span className="suggest-delta display">#{sugg.from} → #{sugg.to}</span>
            </button>
          </p>
        )}
        {sugg && typeof sugg === "object" && sugg.kind === "hold" && <p className="small">nothing beats your stall on this night — hold it</p>}
        {sugg && typeof sugg === "object" && <p className="muted tiny">Tried {sugg.tried} one-rule changes on this exact night</p>}
      </div>
      {onUndo && <button type="button" className="link" onClick={onUndo}>undo</button>}
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Game />
  </StrictMode>,
);
