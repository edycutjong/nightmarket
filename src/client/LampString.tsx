// Launch art: the street as a string of petromax lamps (same drawing as the app icon and README hero). Redditors' lamps
// burn amber by last night's rank; house stalls hang paper-white and unlit, as on the old dot row. Decorative: aria-hidden.
import { capLamps, LABEL_W, lampSpots, wirePath, type StreetLamp } from "./lamps.ts";

export function LampString({ lamps }: { lamps: readonly StreetLamp[] }) {
  const { shown, extra } = capLamps(lamps);
  const { w, h, spots } = lampSpots(shown);
  const vw = w + (extra > 0 ? LABEL_W : 0);
  return (
    <svg className="lamp-string" viewBox={`0 0 ${vw} ${h}`} preserveAspectRatio="xMidYMin meet" aria-hidden="true" focusable="false">
      <path d={wirePath(w)} className="ls-wire" />
      {extra > 0 && (
        <text x={w + 4} y={h / 2 + 4} className="ls-more">
          +{extra}
        </text>
      )}
      {spots.map((s) => (
        <g key={s.i} transform={`translate(${s.x} ${s.y})`} className={s.house ? "ls-lamp h" : "ls-lamp"}>
          <line x1="0" y1="0" x2="0" y2="4" className="ls-hook" />
          <path d="M-4.5 4h9l2.5 4h-14z" className="ls-metal" />
          <rect x="-6" y="8" width="12" height="13" rx="3.5" className="ls-glass" style={{ opacity: s.glass, animationDelay: `${(s.i * 137) % 2400}ms` }} />
          <ellipse cx="0" cy="14.5" rx="2.3" ry="3.3" className="ls-mantle" />
          <rect x="-7" y="21" width="14" height="2.2" rx="1.1" className="ls-metal" />
          <rect x="-7.5" y="23.2" width="15" height="6.8" rx="3.4" className="ls-tank" />
        </g>
      ))}
    </svg>
  );
}
