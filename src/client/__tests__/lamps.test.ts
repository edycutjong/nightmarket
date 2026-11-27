import { expect, test } from "vitest";
import { capLamps, LAMP_MAX, LAMP_SAG, LAMP_STEP, lampSpots, wirePath } from "../lamps.ts";

test("one lamp per stall, evenly spaced inside the viewBox, in street order", () => {
  const lamps = Array.from({ length: 31 }, (_, i) => ({ h: (i % 3 ? 1 : 0) as 0 | 1, b: (i % 9) + 1 }));
  const { w, spots } = lampSpots(lamps);
  expect(w).toBe(31 * LAMP_STEP);
  expect(spots).toHaveLength(31);
  spots.forEach((s, i) => {
    expect(s.i).toBe(i);
    expect(s.x).toBeGreaterThan(0);
    expect(s.x).toBeLessThan(w);
    if (i) expect(s.x - spots[i - 1].x).toBeCloseTo(LAMP_STEP, 1);
  });
});

test("every lamp hangs on the wire: the quadratic through both posts passes through each hook", () => {
  const { w, spots } = lampSpots(Array.from({ length: 12 }, () => ({ h: 0 as const, b: 5 })));
  const m = /M0 3 Q([\d.]+) ([\d.]+) ([\d.]+) 3/.exec(wirePath(w))!;
  const [cx, cy] = [Number(m[1]), Number(m[2])];
  for (const s of spots) {
    const t = s.x / w; // control point at the midpoint → x is linear in t
    const y = (1 - t) ** 2 * 3 + 2 * t * (1 - t) * cy + t ** 2 * 3;
    expect(cx).toBe(w / 2);
    expect(s.y).toBeCloseTo(y, 1);
  }
  expect(Math.max(...spots.map((s) => s.y))).toBeLessThanOrEqual(3 + LAMP_SAG);
});

test("brightness maps the server's 1..9 rank bucket onto 0.25..1 glass, clamped; house flag kept", () => {
  const { spots } = lampSpots([{ h: 0, b: 1 }, { h: 0, b: 9 }, { h: 1, b: 5 }, { h: 0, b: 0 }, { h: 0, b: 42 }]);
  expect(spots.map((s) => s.glass)).toEqual([0.25, 1, 0.625, 0.25, 1]);
  expect(spots.map((s) => s.house)).toEqual([false, false, true, false, false]);
});

test("an empty street still yields a valid viewBox", () => {
  const { w, h, spots } = lampSpots([]);
  expect(w).toBeGreaterThan(0);
  expect(h).toBeGreaterThan(0);
  expect(spots).toEqual([]);
});

test("the feed card caps the string and counts the rest: street order kept, nothing dropped silently", () => {
  const street = Array.from({ length: 41 }, (_, i) => ({ h: (i < 11 ? 0 : 1) as 0 | 1, b: 5 }));
  const { shown, extra } = capLamps(street);
  expect(shown).toHaveLength(LAMP_MAX);
  expect(shown.length + extra).toBe(41);
  expect(shown.slice(0, 11).every((l) => l.h === 0)).toBe(true); // redditors (first in street order) all still shown
  expect(capLamps(street.slice(0, 10))).toEqual({ shown: street.slice(0, 10), extra: 0 });
});
