// In-memory stand-ins for Devvit redis and the Reddit API: same call shapes as the market's ports.
import type { KV, RedditPort } from "../market.ts";

export class FakeKV implements KV {
  s = new Map<string, string>();
  h = new Map<string, Map<string, string>>();
  z = new Map<string, Map<string, number>>();
  bits = new Map<string, Set<number>>();
  /** fault injection: the next `times` calls of `op` on a key matching `key` throw */
  fault: { op: string; key: RegExp; times: number; skip?: number } | null = null;
  private trip(op: string, k: string) {
    if (this.fault && this.fault.op === op && this.fault.key.test(k) && this.fault.times > 0) {
      if (this.fault.skip) { this.fault.skip--; return; }
      this.fault.times--;
      throw new Error(`injected ${op} ${k}`);
    }
  }
  /** test hook: runs once, right after the first hGetAll of `key` (to interleave a concurrent writer) */
  afterHGetAll: { key: string; fn: () => Promise<void> } | null = null;
  async get(k: string) { this.trip("get", k); return this.s.get(k); }
  async set(k: string, v: string, o?: { nx?: boolean }) {
    this.trip("set", k);
    if (o?.nx && this.s.has(k)) return "";
    this.s.set(k, v);
    return "OK";
  }
  async del(...ks: string[]) { for (const k of ks) { this.s.delete(k); this.h.delete(k); this.z.delete(k); } }
  async exists(...ks: string[]) { return ks.filter((k) => this.s.has(k) || (this.h.get(k)?.size ?? 0) > 0 || this.z.has(k)).length; }
  async hSet(k: string, fv: Record<string, string>) {
    this.trip("hSet", k);
    const m = this.h.get(k) ?? new Map();
    let added = 0;
    for (const [f, v] of Object.entries(fv)) { if (!m.has(f)) added++; m.set(f, v); }
    this.h.set(k, m);
    return added;
  }
  async hGet(k: string, f: string) { return this.h.get(k)?.get(f); }
  async hGetAll(k: string) {
    const out = Object.fromEntries(this.h.get(k) ?? []);
    if (this.afterHGetAll?.key === k) { const f = this.afterHGetAll.fn; this.afterHGetAll = null; await f(); }
    return out;
  }
  async hDel(k: string, fs: string[]) { let n = 0; for (const f of fs) if (this.h.get(k)?.delete(f)) n++; return n; }
  async hLen(k: string) { return this.h.get(k)?.size ?? 0; }
  async zAdd(k: string, ...ms: { member: string; score: number }[]) {
    this.trip("zAdd", k);
    const m = this.z.get(k) ?? new Map();
    for (const x of ms) m.set(x.member, x.score);
    this.z.set(k, m);
    return ms.length;
  }
  async zRem(k: string, ms: string[]) { let n = 0; for (const x of ms) if (this.z.get(k)?.delete(x)) n++; return n; }
  async incrBy(k: string, v: number) { const n = Number(this.s.get(k) ?? 0) + v; this.s.set(k, String(n)); return n; }
  async bitfield(k: string, ...cmds: (string | number)[]) {
    const b = this.bits.get(k) ?? new Set<number>();
    this.bits.set(k, b);
    const out: number[] = [];
    for (let i = 0; i < cmds.length; ) {
      const op = cmds[i];
      if (op === "set") { const off = Number(cmds[i + 2]); out.push(b.has(off) ? 1 : 0); if (Number(cmds[i + 3])) b.add(off); else b.delete(off); i += 4; }
      else if (op === "get") { out.push(b.has(Number(cmds[i + 2])) ? 1 : 0); i += 3; }
      else throw new Error(`bitfield op ${op}`);
    }
    return out;
  }
}

export class FakeReddit implements RedditPort {
  posts: { id: string; title: string; postData: Record<string, unknown>; flair?: string }[] = [];
  comments: { postId: string; text: string; id: string }[] = [];
  failSubmit = 0;
  failComment = 0;
  failFlair = 0;
  /** simulate "the post was created but the call threw before we stored its id" */
  loseNextId = false;
  async submitPost(o: { title: string; postData: Record<string, unknown>; entry: string }) {
    if (this.failSubmit > 0) { this.failSubmit--; throw new Error("submitCustomPost 500"); }
    const id = `t3_${this.posts.length + 1}`;
    this.posts.unshift({ id, title: o.title, postData: o.postData });
    if (this.loseNextId) { this.loseNextId = false; throw new Error("socket hang up after create"); }
    return { id };
  }
  async findPost(prefix: string) { return this.posts.find((p) => p.title.startsWith(prefix))?.id; }
  flairWrites = 0;
  async setPostFlair(postId: string, text: string) {
    this.flairWrites++;
    if (this.failFlair > 0) { this.failFlair--; throw new Error("flair 403"); }
    const p = this.posts.find((x) => x.id === postId);
    if (p) p.flair = text;
  }
  userFlair = new Map<string, string>();
  failUserFlair = 0;
  async setUserFlair(username: string, text: string) {
    if (this.failUserFlair > 0) { this.failUserFlair--; throw new Error("user flair 403"); }
    this.userFlair.set(username, text);
  }
  async comment(postId: string, text: string) {
    if (this.failComment > 0) { this.failComment--; throw new Error("comment 429"); }
    const id = `t1_${this.comments.length + 1}`;
    this.comments.push({ postId, text, id });
    return { id };
  }
}

/** deterministic seeds so results are reproducible in tests */
export const seq = () => {
  let i = 0;
  return () => `0x${(++i).toString(16).padStart(64, "0")}` as `0x${string}`;
};
