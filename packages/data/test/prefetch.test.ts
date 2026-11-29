/**
 * The prefetcher: early answers survive their request's timeout, and a hung request to a public
 * map service is sent once more.
 */
import { describe, expect, it } from "vitest";
import { prefetcher, silentCtx } from "../src/prefetch.ts";
import { getJson } from "../src/http.ts";
import { z } from "zod";

const PDOK = "https://api.pdok.nl/kadaster/bgt/ogc/v1/collections/wegdeel/items";
const OWN = "https://vergunbuy-inky.vercel.app/api/ahn/echoes";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Like a browser: when the request's signal fires, a body that nobody has read yet is destroyed,
 * even when its bytes arrived long ago (the stream is errored and its queued bytes are dropped).
 * Copies made with clone() from such a body fail too.
 */
class AbortableResponse extends Response {
  aborted = false;
  override clone(): Response {
    if (this.aborted) return new Response(errored());
    return super.clone();
  }
  override arrayBuffer() {
    return this.aborted ? Promise.reject(gone()) : super.arrayBuffer();
  }
  override json() {
    return this.aborted ? Promise.reject(gone()) : super.json();
  }
  override text() {
    return this.aborted ? Promise.reject(gone()) : super.text();
  }
}
const gone = () => new DOMException("The operation was aborted.", "AbortError");
const errored = () =>
  new ReadableStream({
    start(c) {
      c.error(gone());
    },
  });

function browserLike(json: unknown, opts: { delayMs?: number } = {}) {
  let calls = 0;
  const fetchFn = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls++;
    if (opts.delayMs) await sleep(opts.delayMs);
    const res = new AbortableResponse(JSON.stringify(json), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    init?.signal?.addEventListener("abort", () => {
      if (!res.bodyUsed) res.aborted = true;
    });
    return res;
  }) as typeof fetch;
  return { fetchFn, calls: () => calls };
}

describe("prefetcher", () => {
  it("an early answer read after its request's timeout is still intact", async () => {
    const src = browserLike({ ok: 1 });
    const pre = prefetcher(src.fetchFn, { hedgeMs: 0 });
    const ctrl = new AbortController();
    pre.warm((f) => f(PDOK, { signal: ctrl.signal }));
    await sleep(10);
    ctrl.abort(); // the 8 s timeout fires while the answer waits for its step
    const got = await getJson({
      url: new URL(PDOK),
      schema: z.object({ ok: z.number() }),
      ctx: silentCtx,
      fetchFn: (input, init) => pre.fetch(input, { ...init, signal: ctrl.signal }),
      serviceName: "PDOK",
    });
    expect(got.ok).toBe(1);
    expect(src.calls()).toBe(1);
  });

  it("two readers of one answer each get the whole body", async () => {
    const src = browserLike({ n: [1, 2, 3] });
    const pre = prefetcher(src.fetchFn, { hedgeMs: 0 });
    const warm = new Promise<unknown>((resolve) =>
      pre.warm(async (f) => resolve(await (await f(PDOK)).json())),
    );
    const step = await (await pre.fetch(PDOK)).json();
    expect(await warm).toEqual({ n: [1, 2, 3] });
    expect(step).toEqual({ n: [1, 2, 3] });
    expect(src.calls()).toBe(1);
  });

  it("a hung request to PDOK is sent once more and the first answer wins", async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      if (calls === 1) await sleep(10_000); // never answers in time
      return new Response(JSON.stringify({ hedged: true }), { status: 200 });
    }) as typeof fetch;
    const pre = prefetcher(fetchFn, { hedgeMs: 20 });
    const t0 = performance.now();
    const res = await (await pre.fetch(PDOK)).json();
    expect(res).toEqual({ hedged: true });
    expect(calls).toBe(2);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it("a quick answer is not sent twice", async () => {
    const src = browserLike({ ok: 1 });
    const pre = prefetcher(src.fetchFn, { hedgeMs: 20 });
    await (await pre.fetch(PDOK)).json();
    await sleep(40);
    expect(src.calls()).toBe(1);
  });

  it("our own server is never asked twice", async () => {
    const src = browserLike({ ok: 1 }, { delayMs: 60 });
    const pre = prefetcher(src.fetchFn, { hedgeMs: 20 });
    await (await pre.fetch(OWN)).json();
    expect(src.calls()).toBe(1);
  });

  it("a request that fails outright is not repeated", async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      throw new TypeError("network down");
    }) as typeof fetch;
    const pre = prefetcher(fetchFn, { hedgeMs: 20 });
    await expect(pre.fetch(PDOK)).rejects.toThrow("network down");
    await sleep(40);
    expect(calls).toBe(1);
  });
});
