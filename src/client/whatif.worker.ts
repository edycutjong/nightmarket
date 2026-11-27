// A returning player's own-stall what-if search (M5) runs here so the practice stamp never waits for it.
import { suggest } from "../shared/whatif.ts";

self.onmessage = (e: MessageEvent) => {
  const { n, seed, field, policy, myId, job, tableId } = e.data;
  try {
    const result = suggest(n, seed, field, policy, myId, (done, total) => {
      if (done % 8 === 0) (self as unknown as Worker).postMessage({ job, progress: [done, total] });
    }, tableId);
    (self as unknown as Worker).postMessage({ job, result });
  } catch (err) {
    (self as unknown as Worker).postMessage({ job, error: String((err as Error)?.message ?? err) });
  }
};
