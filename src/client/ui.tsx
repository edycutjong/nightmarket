// Night-market pieces: awnings, the street grid, the lamp string, paper tickets with filled-block stamps, and the stage
// that time-lapses one stall's night (slowing on the beats). Pure presentation: every number comes from the engine trace.
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { Hex } from "viem";
import { START_COINS, type NightResult } from "../shared/sim/index.ts";
import type { PublicStall } from "../shared/night.ts";
import type { Beat, Encounter } from "../shared/story.ts";
import { awningLabels } from "../shared/awning.ts";

export const ACT_WORD = ["gathers", "guards", "shares", "steals"] as const;
export const ACT_CLASS = ["gather", "guard", "share", "steal"] as const;

export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- awning ----------
export function Awning({ text, house, you, robber, rank, coins, onTap, small }: { text: string; house: boolean; you?: boolean; robber?: boolean; rank?: number; coins?: number; onTap?: () => void; small?: boolean }) {
  const body = (
    <>
      <span className="awning-canvas" aria-hidden="true" />
      <span className="awning-name" title={text}>{text}</span>
      {(rank !== undefined || house) && (
        <span className="awning-meta data">
          {rank !== undefined && <>#{rank}</>}
          {coins !== undefined && <> · {coins}c</>}
          {house && <span className="awning-house">HOUSE</span>}
        </span>
      )}
    </>
  );
  const cls = `awning${house ? " is-house" : ""}${you ? " is-you" : ""}${robber ? " is-robber" : ""}${small ? " is-small" : ""}`;
  return onTap ? (
    <button type="button" className={cls} onClick={onTap} aria-label={`${house ? "house stall " : ""}${text}${rank ? `, rank ${rank}` : ""}`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Every awning of a night with final rank + coins (M8): the street stays even when the replay is cut down. */
export function StreetGrid({ res, field, youId, limit, collapsible, describe }: { res: NightResult | null; field: PublicStall[]; youId?: Hex | null; limit?: number; collapsible?: boolean; describe?: (s: PublicStall) => string }) {
  const [full, setFull] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    const byId = new Map(field.map((s) => [s.id.toLowerCase(), s]));
    const ordered = res
      ? res.ranking.map((r, i) => ({ s: byId.get(r.id.toLowerCase()), rank: i + 1, coins: r.coins })).filter((x) => x.s)
      : field.map((s) => ({ s, rank: undefined, coins: undefined }));
    const labels = awningLabels(ordered.map((x) => x.s!));
    return ordered.map((x, i) => ({ ...x, text: labels[i] }));
  }, [res, field]);
  // collapsed: the top `limit` plus your row and its 3 neighbours each side (spec M18 fallback), the rest behind one tap
  const mine = youId ? rows.findIndex((x) => x.s!.id.toLowerCase() === youId.toLowerCase()) : -1;
  const keep = (i: number) => !limit || (collapsible && all) || i < limit || (collapsible && mine >= 0 && Math.abs(i - mine) <= 3);
  const shown = rows.map((x, i) => ({ ...x, i })).filter((x) => keep(x.i));
  return (
    <div className="street-wrap">
      <div className="street" role="list" aria-label="the street: every stall last night">
        {shown.map((x, k) => (
          <Fragment key={x.s!.id}>
          {k > 0 && x.i - shown[k - 1]!.i > 1 && <div role="listitem" className="street-gap muted small" aria-label={`${x.i - shown[k - 1]!.i - 1} more stalls hidden`}><span aria-hidden="true">{x.i - shown[k - 1]!.i - 1} more stalls</span></div>}
          <div role="listitem">
            <Awning
              text={x.text}
              house={x.s!.house}
              you={!!youId && x.s!.id.toLowerCase() === youId.toLowerCase()}
              rank={x.rank}
              coins={x.coins}
              small
              onTap={() => setFull(`${x.s!.house ? `HOUSE · ${x.s!.label}` : x.s!.label}${describe ? ` · ${describe(x.s!)}` : ""}`)}
            />
          </div>
          </Fragment>
        ))}
      </div>
      {limit && rows.length > shown.length &&
        (collapsible ? (
          <button type="button" className="link" onClick={() => setAll(true)}>Show all {rows.length} stalls</button>
        ) : (
          <p className="muted small">+{rows.length - shown.length} more stalls</p>
        ))}
      {collapsible && limit && all && rows.length > limit + 1 && (
        <button type="button" className="link" onClick={() => setAll(false)}>Show fewer</button>
      )}
      {full && (
        <p className="full-name" role="status">
          {full} <button type="button" className="link" onClick={() => setFull(null)}>close</button>
        </p>
      )}
    </div>
  );
}

// ---------- lamp canopy ----------
/** Rows of the canopy: ≤ 14 petromax lamps a row, at most 4 rows (a 200-stall street packs tighter), balanced. */
export function canopyRows(n: number): number[] {
  const rows = n <= 0 ? 1 : Math.min(4, Math.ceil(n / 14));
  const per = Math.ceil(Math.max(1, n) / rows);
  return Array.from({ length: rows }, (_, r) => Math.max(0, Math.min(per, n - r * per)));
}
const C_STEP = 22; // viewBox units per lamp
const C_ROW = 46; // one strung row: wire sag + hook + lamp + air
const C_SAG = 5;

/** The street as strings of petromax lamps (design.md §5; the launch card's drawing). Each lamp burns by its stall's coins at
 *  turn t; house lamps hang paper-white; `flash` lamps burn steal-red (the thief of the moment); `you` wears an amber ring. */
export function LampCanopy({ res, t, you, flash }: { res: NightResult; t: number; you?: number; flash?: readonly number[] }) {
  const gid = useId().replace(/:/g, "");
  const row = res.trace![Math.max(0, Math.min(res.trace!.length, t) - 1)];
  const max = Math.max(1, ...row.coins);
  const rows = canopyRows(res.field.length);
  const per = rows[0] || 1;
  const w = per * C_STEP;
  const lamps: ReactNode[] = [];
  const wires: ReactNode[] = [];
  let k = 0;
  rows.forEach((count, r) => {
    const y0 = r * C_ROW + 3;
    wires.push(<path key={r} d={`M0 ${y0} Q${w / 2} ${y0 + C_SAG * 2} ${w} ${y0}`} className="cn-wire" />);
    for (let j = 0; j < count; j++, k++) {
      const i = k;
      const u = (j + 0.5 + (per - count) / 2) / per;
      const x = u * w;
      const y = y0 + C_SAG * 4 * u * (1 - u);
      const house = !!res.field[i].house;
      const b = row.coins[i] / max;
      const hot = !!flash?.includes(i);
      lamps.push(
        <g key={res.field[i].id} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} className={`cn-lamp${house ? " h" : ""}${hot ? " hot" : ""}`}>
          {!house && <circle cx="0" cy="14" r="12" fill={`url(#${gid}${hot ? "r" : "a"})`} opacity={hot ? 1 : b} />}
          {house && hot && <circle cx="0" cy="14" r="12" fill={`url(#${gid}r)`} />}
          <line x1="0" y1="0" x2="0" y2="4" className="cn-hook" />
          <path d="M-4.5 4h9l2.5 4h-14z" className="cn-metal" />
          <rect x="-6" y="8" width="12" height="13" rx="3.5" className="cn-glass" opacity={hot ? 1 : 0.28 + 0.72 * b} />
          <ellipse cx="0" cy="14.5" rx="2.3" ry="3.3" className="cn-mantle" />
          <rect x="-7" y="21" width="14" height="2.2" rx="1.1" className="cn-metal" />
          <rect x="-7.5" y="23.2" width="15" height="6.8" rx="3.4" className="cn-tank" />
          {i === you && <rect x="-9.5" y="5.5" width="19" height="27" rx="6" className="cn-you" />}
        </g>,
      );
    }
  });
  return (
    <svg className="canopy" viewBox={`0 0 ${w} ${rows.length * C_ROW}`} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={`${gid}a`}><stop offset="0" stopColor="var(--after)" stopOpacity="0.55" /><stop offset="1" stopColor="var(--after)" stopOpacity="0" /></radialGradient>
        <radialGradient id={`${gid}r`}><stop offset="0" stopColor="var(--act-steal)" stopOpacity="0.8" /><stop offset="1" stopColor="var(--act-steal)" stopOpacity="0" /></radialGradient>
      </defs>
      {wires}
      {lamps}
    </svg>
  );
}

/** One petromax as an inline icon (replaces the 🏮 emoji: one drawn icon family). */
export function LampIcon({ className }: { className?: string }) {
  return (
    <svg className={`lamp-icon ${className ?? ""}`} viewBox="-8 -1 16 32" aria-hidden="true" focusable="false">
      <path d="M-4.5 4h9l2.5 4h-14z" className="cn-metal" />
      <rect x="-6" y="8" width="12" height="13" rx="3.5" className="li-glass" />
      <ellipse cx="0" cy="14.5" rx="2.3" ry="3.3" className="cn-mantle" />
      <rect x="-7" y="21" width="14" height="2.2" rx="1.1" className="cn-metal" />
      <rect x="-7.5" y="23.2" width="15" height="6.8" rx="3.4" className="li-tank" />
    </svg>
  );
}

// ---------- ticket + stamp ----------
export function Ticket({ children, stub, className }: { children: ReactNode; stub?: string; className?: string }) {
  return (
    <div className={`ticket ${className ?? ""}`}>
      {stub && <span className="ticket-stub data">{stub}</span>}
      {children}
    </div>
  );
}
export function Stamp({ kind, children }: { kind: "practice" | "settled" | "sealed"; children: ReactNode }) {
  return <div className={`stamp stamp-${kind} display`} role="status">{children}</div>;
}

// ---------- live countdown ----------
export function useNow(serverNow: number) {
  const skew = useRef(serverNow - Date.now());
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    skew.current = serverNow - Date.now();
    setNow(serverNow);
    const id = setInterval(() => setNow(Date.now() + skew.current), 15_000);
    return () => clearInterval(id);
  }, [serverNow]);
  return now;
}

// ---------- the stage ----------
type StageProps = {
  res: NightResult;
  field: PublicStall[];
  youId: Hex;
  youText: string;
  beats: Beat[];
  /** the ticket's robber (Story.topRobber): the end frame names the same stall, with the total it took */
  robber?: Encounter | null;
  onDone?: () => void;
  durationMs?: number;
};

/** Turn schedule: the night plays in ~6.5 s and slows ×8 around the beats (the robberies against you + the decisive turn). */
export function schedule(beats: Beat[], turns: number) {
  const key = new Set<number>();
  const robbed = beats.filter((b) => b.kind === "robbed").sort((a, b) => a.delta - b.delta).slice(0, 5);
  for (const b of [...robbed, ...beats.filter((b) => b.kind === "decisive")]) for (let d = -2; d <= 3; d++) key.add(b.t + d);
  const w = Array.from({ length: turns }, (_, i) => (key.has(i + 1) ? 8 : 1));
  const cum: number[] = [];
  w.reduce((a, x, i) => ((cum[i] = a + x), a + x), 0);
  return { cum, total: cum[turns - 1] };
}

/** Photosensitivity guard (WCAG 2.3.1): a theft against you flashes the thief's lamp + the stage red, but a night with thefts on
 *  consecutive turns would flash at up to ~30 Hz. Only robberies at least MIN_FLASH_MS of replay time apart flash (<= 3 Hz), and at
 *  most MAX_FLASHES per night; the caption still names every theft. */
export const MIN_FLASH_MS = 340;
export const MAX_FLASHES = 8;
export function flashTurns(beats: Beat[], sched: { cum: number[]; total: number }, durationMs: number): Set<number> {
  const msAt = (turn: number) => ((sched.cum[turn - 1] ?? sched.total) / sched.total) * durationMs;
  const keep = new Set<number>();
  let last = -Infinity;
  for (const b of beats.filter((x) => x.kind === "robbed").sort((x, y) => x.t - y.t)) {
    if (keep.size >= MAX_FLASHES) break;
    const ms = msAt(b.t);
    if (ms - last >= MIN_FLASH_MS) {
      keep.add(b.t);
      last = ms;
    }
  }
  return keep;
}

export function Stage({ res, field, youId, youText, beats, robber, onDone, durationMs = 6500 }: StageProps) {
  const turns = res.trace!.length;
  const i = useMemo(() => res.field.findIndex((a) => a.id.toLowerCase() === youId.toLowerCase()), [res, youId]);
  const labels = useMemo(() => {
    const byId = new Map(field.map((s) => [s.id.toLowerCase(), s]));
    const stalls = res.field.map((a) => byId.get(a.id.toLowerCase()) ?? { label: "stall", house: !!a.house });
    const text = awningLabels(stalls);
    return res.field.map((_, k) => ({ text: k === i ? youText : text[k], house: stalls[k].house }));
  }, [res, field, i, youText]);
  const sched = useMemo(() => schedule(beats, turns), [beats, turns]);
  const flashes = useMemo(() => flashTurns(beats, sched, durationMs), [beats, sched, durationMs]);
  const [t, setT] = useState(() => (reducedMotion() ? turns : 1));
  const done = useRef(false);
  const raf = useRef(0);
  useEffect(() => {
    if (reducedMotion()) {
      onDone?.();
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      if (done.current) return; // skipped: a frame already in flight must never step the night back
      const units = ((now - t0) / durationMs) * sched.total;
      let k = sched.cum.findIndex((c) => c >= units);
      if (k < 0) k = turns - 1;
      setT(k + 1);
      if (k + 1 < turns) raf.current = requestAnimationFrame(step);
      else {
        done.current = true;
        onDone?.();
      }
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [sched, turns, durationMs]); // eslint-disable-line react-hooks/exhaustive-deps
  const row = res.trace![t - 1];
  const end = t >= turns;
  // the end frame is a summary, not turn 300's partner: the worst robbery against you, its thief's lamp held red
  const worst = useMemo(() => {
    if (robber) {
      const k = res.field.findIndex((a) => a.id.toLowerCase() === robber.id.toLowerCase());
      return { t: robber.worstTurn, p: k, total: robber.coins, count: robber.count };
    }
    const b = beats.filter((x) => x.kind === "robbed").sort((x, y) => x.delta - y.delta)[0];
    return b ? { t: b.t, p: res.trace![b.t - 1].partner[i], total: -b.delta, count: 0 } : null;
  }, [beats, robber, res, i]);
  const p = end && worst && worst.p >= 0 ? worst.p : row.partner[i];
  const prev = t === 1 ? START_COINS : res.trace![t - 2].coins[i];
  const delta = row.coins[i] - prev;
  const beat = end ? undefined : beats.find((b) => b.t === t);
  const robbedNow = beat?.kind === "robbed";
  const flashNow = robbedNow && flashes.has(t); // the red flash is rate-limited; the caption still names every theft
  const who = (k: number) => `${labels[k]?.house ? "HOUSE · " : ""}${labels[k]?.text}`;
  const caption = end
    ? worst && worst.p >= 0
      ? worst.count ? `${who(worst.p)} took ${worst.total}c from you in ${worst.count} theft${worst.count === 1 ? "" : "s"}` : `worst theft: ${who(worst.p)} · turn ${worst.t} · −${worst.total}c`
      : "nobody robbed you all night"
    : beat
      ? beat.kind === "robbed"
        ? `${who(p)} robbed you · −${Math.abs(beat.delta)}c`
        : beat.kind === "robbed-them"
          ? `you robbed ${who(p)} · +${beat.delta}c`
          : `the decisive turn · ${beat.delta >= 0 ? "+" : ""}${beat.delta}`
      : null;
  const robberEnd = end && !!worst && worst.p >= 0;
  const skip = () => {
    cancelAnimationFrame(raf.current); // the stage stays mounted under the result (breakfast, shared): stop it, don't replay it
    done.current = true;
    setT(turns);
    onDone?.();
  };
  return (
    <section className={`stage-wrap${end ? " is-end" : ""}`} aria-label="your night, time-lapsed">
      <LampCanopy res={res} t={t} you={i} flash={flashNow || robberEnd ? [p] : undefined} />
      <div className={`stage${flashNow ? " is-robbed" : ""}`}>
        <div className="stage-side">
          <Awning text={labels[i].text} house={false} you />
          {!end && <ActPill a={row.act[i]} />}
        </div>
        <div className="stage-side">
          {p >= 0 && (!end || robberEnd) ? (
            <>
              <Awning text={labels[p].text} house={labels[p].house} robber={flashNow || robberEnd} />
              {end ? <span className="act act-robbed display">ROBBED YOU</span> : <ActPill a={row.act[p]} />}
            </>
          ) : (
            <span className="muted small alone">{end ? "the street was kind" : "alone this turn"}</span>
          )}
        </div>
        <div className="stage-mid">
          <span className="data turn">TURN {String(t).padStart(3, "0")}/{turns}</span>
          <span className="data coins">{row.coins[i]}c</span>
          {!end && <span className={`data delta ${delta < 0 ? "neg" : "pos"}`}>{delta >= 0 ? `+${delta}` : delta}</span>}
        </div>
      </div>
      <p className={`caption${beat || end ? " display" : ""}${robbedNow ? " is-theft" : ""}`} aria-live="polite">{caption ? nums(caption) : " "}</p>
      {t < turns && (
        <button type="button" className="link skip" onClick={skip}>skip to the result</button>
      )}
    </section>
  );
}

/** numbers inside a display-face caption set in the data face (Bungee's 7 reads as "?" at 14 px; design.md: mono = numbers) */
function nums(text: string): ReactNode {
  return text.split(/(\d+)/).map((part, k) => (k % 2 ? <span key={k} className="data">{part}</span> : part));
}

function ActPill({ a }: { a: number }) {
  return <span className={`act act-${ACT_CLASS[a]} display`}>{ACT_WORD[a].toUpperCase()}</span>;
}

/** S1: the whole street's night in ≤ 5 s — lamps brighten by coins, captions name real thefts as they happen. */
export function FieldReplay({ res, captions, onDone, onEnd, durationMs = 4500 }: { res: NightResult; captions: { t: number; text: string; thief: number }[]; onDone: () => void; onEnd?: () => void; durationMs?: number }) {
  const turns = res.trace!.length;
  const [t, setT] = useState(() => (reducedMotion() ? turns : 1));
  useEffect(() => {
    if (reducedMotion()) {
      onEnd?.();
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(turns, Math.max(1, Math.round(((now - t0) / durationMs) * turns)));
      setT(k);
      if (k < turns) raf = requestAnimationFrame(step);
      else onEnd?.(); // the street's final ranks appear; the player moves on with "next" (S1 stays ≤ 5 s of motion)
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // onEnd is read on the final frame only; re-running the animation when the parent re-renders would restart the night.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, durationMs]);
  const cap = [...captions].reverse().find((c) => c.t <= t);
  // the named thief's lamp burns red for ~24 turns (≈ 0.36 s at 4.5 s a night: one flash per theft, never above 3 Hz)
  const hot = cap && t - cap.t < 24 ? [cap.thief] : undefined;
  return (
    <section className="field-replay" aria-label="last night's market, replayed">
      <LampCanopy res={res} t={t} flash={hot} />
      <p className={`caption${cap ? " display" : ""}${hot ? " is-theft" : ""}`} aria-live="polite">{cap ? nums(cap.text) : " "}</p>
      <div className="field-foot">
        <span className="data turn">TURN {String(t).padStart(3, "0")}/{turns}</span>
        <button type="button" className="link" onClick={onDone}>{t < turns ? "skip" : "next"}</button>
      </div>
    </section>
  );
}
