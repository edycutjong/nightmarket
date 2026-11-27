// @vitest-environment happy-dom
// a2a r03 (arch): "skip to the result" on a Stage that stays mounted (breakfast, a shared replay) must stop the night at
// its last turn — before the fix the in-flight requestAnimationFrame chain kept stepping and replayed it from turn ~5.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Stage } from "../ui.tsx";
import { traceNight } from "../../shared/story.ts";
import { houseField } from "../../shared/night.ts";
import type { Hex } from "viem";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Stage skip", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("stops at the final turn and never steps back", async () => {
    let clock = 0;
    const frames = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => (frames.set(++id, cb), id));
    vi.stubGlobal("cancelAnimationFrame", (h: number) => frames.delete(h));
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const pump = async (ms: number) => {
      clock += ms;
      const due = [...frames.entries()];
      frames.clear();
      await act(async () => due.forEach(([, cb]) => cb(clock)));
    };
    const field = houseField().slice(0, 12);
    const res = traceNight(5, ("0x" + "ab".repeat(32)) as Hex, field);
    const you = field[0].id as Hex;
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    let doneCalls = 0;
    await act(async () => root.render(<Stage res={res} field={field} youId={you} youText="YOU" beats={[]} onDone={() => doneCalls++} durationMs={6500} />));
    await pump(16);
    await pump(500);
    const turn = () => el.querySelector(".turn")!.textContent!;
    expect(turn()).not.toBe("TURN 300/300");
    const skip = [...el.querySelectorAll("button")].find((b) => b.textContent === "skip to the result")!;
    await act(async () => skip.click());
    expect(turn()).toBe("TURN 300/300");
    for (let i = 0; i < 5; i++) await pump(16); // frames that were already requested must not rewind it
    expect(turn()).toBe("TURN 300/300");
    expect(el.textContent).not.toContain("skip to the result");
    expect(doneCalls).toBe(1);
    await act(async () => root.unmount());
  });
});
