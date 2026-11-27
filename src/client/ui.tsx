// Night-market pieces: awnings, the street grid, the lamp string, paper tickets with filled-block stamps, and the stage
// that time-lapses one stall's night (slowing on the beats). Pure presentation: every number comes from the engine trace.
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Hex } from "viem";
import { START_COINS, type NightResult } from "../shared/sim/index.ts";
import type { PublicStall } from "../shared/night.ts";
import type { Beat } from "../shared/story.ts";
import { awningLabels } from "../shared/awning.ts";

export const ACT_GLYPH = ["G", "D", "S", "X"] as const; // GATHER, GUARD (defend), SHARE, STEAL
export const ACT_WORD = ["gathers", "guards", "shares", "steals"] as const;
export const ACT_CLASS = ["gather", "guard", "share", "steal"] as const;

export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- awning ----------
export function Awning({ text, house, you, rank, coins, onTap, small }: { text: string; house: boolean; you?: boolean; rank?: number; coins?: number; onTap?: () => void; small?: boolean }) {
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
  const cls = `awning${house ? " is-house" : ""}${you ? " is-you" : ""}${small ? " is-small" : ""}`;
  return onTap ? (
    <button type="button" className={cls} onClick={onTap} aria-label={`${house ? "house stall " : ""}${text}${rank ? `, rank ${rank}` : ""}`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Every awning of a night with final rank + coins (M8): the street stays even when the replay is cut down. */
export function StreetGrid({ res, field, youId, limit, collapsible }: { res: NightResult | null; field: PublicStall[]; youId?: Hex | null; limit?: number; collapsible?: boolean }) {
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
          {k > 0 && x.i - shown[k - 1]!.i > 1 && <div role="listitem" className="street-gap muted small" aria-label={`${x.i - shown[k - 1]!.i - 1} more stalls hidden`}><span aria-hidden="true">⋯ {x.i - shown[k - 1]!.i - 1} more stalls ⋯</span></div>}
          <div role="listitem">
            <Awning
              text={x.text}
              house={x.s!.house}
              you={!!youId && x.s!.id.toLowerCase() === youId.toLowerCase()}
              rank={x.rank}
              coins={x.coins}
              small
              onTap={() => setFull(x.s!.house ? `HOUSE · ${x.s!.label}` : x.s!.label)}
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
          {full} <button type="button" className="link" onClick={() => setFull(null)}>ok</button>
        </p>
      )}
    </div>
  );
}

// ---------- lamp string ----------
export function LampString({ res, t, youIndex, flash }: { res: NightResult; t: number; youIndex?: number; flash?: boolean }) {
  const row = res.trace![Math.max(0, Math.min(res.trace!.length, t) - 1)];
  const max = Math.max(1, ...row.coins);
  return (
    <div className="lamps" aria-hidden="true">
      {res.field.map((a, i) => {
        const b = row.coins[i] / max;
        return (
          <span
            key={a.id}
            className={`lamp${a.house ? " h" : ""}${i === youIndex ? " you" : ""}${i === youIndex && flash ? " flash" : ""}`}
            style={{ opacity: 0.18 + 0.82 * b }}
          />
        );
      })}
    </div>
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
  onDone?: () => void;
  durationMs?: number;
};

/** Turn schedule: the night plays in ~6.5 s and slows ×8 around the beats (the robberies against you + the decisive turn). */
function schedule(beats: Beat[], turns: number) {
  const key = new Set<number>();
  const robbed = beats.filter((b) => b.kind === "robbed").sort((a, b) => a.delta - b.delta).slice(0, 5);
  for (const b of [...robbed, ...beats.filter((b) => b.kind === "decisive")]) for (let d = -2; d <= 3; d++) key.add(b.t + d);
  const w = Array.from({ length: turns }, (_, i) => (key.has(i + 1) ? 8 : 1));
  const cum: number[] = [];
  w.reduce((a, x, i) => ((cum[i] = a + x), a + x), 0);
  return { cum, total: cum[turns - 1] };
}

export function Stage({ res, field, youId, youText, beats, onDone, durationMs = 6500 }: StageProps) {
  const turns = res.trace!.length;
  const i = useMemo(() => res.field.findIndex((a) => a.id.toLowerCase() === youId.toLowerCase()), [res, youId]);
  const labels = useMemo(() => {
    const byId = new Map(field.map((s) => [s.id.toLowerCase(), s]));
    const stalls = res.field.map((a) => byId.get(a.id.toLowerCase()) ?? { label: "stall", house: !!a.house });
    const text = awningLabels(stalls);
    return res.field.map((_, k) => ({ text: k === i ? youText : text[k], house: stalls[k].house }));
  }, [res, field, i, youText]);
  const sched = useMemo(() => schedule(beats, turns), [beats, turns]);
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
      else (done.current = true), onDone?.();
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [sched, turns, durationMs]); // eslint-disable-line react-hooks/exhaustive-deps
  const row = res.trace![t - 1];
  const p = row.partner[i];
  const prev = t === 1 ? START_COINS : res.trace![t - 2].coins[i];
  const delta = row.coins[i] - prev;
  const beat = beats.find((b) => b.t === t);
  const robbedNow = beat?.kind === "robbed";
  const caption = beat
    ? beat.kind === "robbed"
      ? `${labels[p]?.house ? "HOUSE · " : ""}${labels[p]?.text} robbed you · ${beat.delta}`
      : beat.kind === "robbed-them"
        ? `you robbed ${labels[p]?.house ? "HOUSE · " : ""}${labels[p]?.text} · +${beat.delta}`
        : `the decisive turn · ${beat.delta >= 0 ? "+" : ""}${beat.delta}`
    : null;
  const skip = () => {
    cancelAnimationFrame(raf.current); // the stage stays mounted under the result (breakfast, shared): stop it, don't replay it
    done.current = true;
    setT(turns);
    onDone?.();
  };
  return (
    <section className="stage-wrap" aria-label="your night, time-lapsed">
      <LampString res={res} t={t} youIndex={i} flash={robbedNow} />
      <div className={`stage${robbedNow ? " is-robbed" : ""}`}>
        <div className="stage-side">
          <Awning text={labels[i].text} house={false} you />
          <span className={`act act-${ACT_CLASS[row.act[i]]}`} aria-label={ACT_WORD[row.act[i]]}>{ACT_GLYPH[row.act[i]]}</span>
        </div>
        <div className="stage-side">
          {p >= 0 ? (
            <>
              <Awning text={labels[p].text} house={labels[p].house} />
              <span className={`act act-${ACT_CLASS[row.act[p]]}`} aria-label={ACT_WORD[row.act[p]]}>{ACT_GLYPH[row.act[p]]}</span>
            </>
          ) : (
            <span className="muted small">alone this turn</span>
          )}
        </div>
        <div className="stage-mid">
          <span className="data turn">TURN {String(t).padStart(3, "0")}/{turns}</span>
          <span className="data coins">{row.coins[i]}c</span>
          <span className={`data delta ${delta < 0 ? "neg" : "pos"}`}>{delta >= 0 ? `+${delta}` : delta}</span>
        </div>
      </div>
      <p className="caption" aria-live="polite">{caption ?? " "}</p>
      {t < turns && (
        <button type="button" className="link skip" onClick={skip}>skip to the result</button>
      )}
    </section>
  );
}

/** S1: the whole street's night in ≤ 5 s — lamps brighten by coins, captions name real thefts as they happen. */
export function FieldReplay({ res, captions, onDone, onEnd, durationMs = 4500 }: { res: NightResult; captions: { t: number; text: string }[]; onDone: () => void; onEnd?: () => void; durationMs?: number }) {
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
  }, [turns, durationMs]);
  const cap = [...captions].reverse().find((c) => c.t <= t);
  return (
    <section className="field-replay" aria-label="last night's market, replayed">
      <LampString res={res} t={t} />
      <p className="caption" aria-live="polite">{cap ? cap.text : " "}</p>
      <div className="field-foot">
        <span className="data turn">TURN {String(t).padStart(3, "0")}/{turns}</span>
        <button type="button" className="link" onClick={onDone}>{t < turns ? "skip" : "next"}</button>
      </div>
    </section>
  );
}
