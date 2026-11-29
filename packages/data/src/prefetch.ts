/**
 * Starting the lookups early. Most steps of the check only need the plot outline, yet they run one
 * after the other. A prefetcher lets the pipeline start their requests all at once, as soon as the
 * plot is known ("warm" jobs), while the steps themselves stay exactly as they are: when a step
 * asks for something already on its way, it gets that answer instead of asking again.
 *
 * Each answer is shared, never re-used for a second request by the steps: a step that repeats a
 * request (a retry after a failure) goes to the source again.
 *
 * Answers are read into memory the moment they arrive. A request's timeout keeps running after
 * its headers are in, and when it fires the browser destroys any body nobody has read yet, even
 * one that arrived long ago. A step that runs late (because an earlier step waited on a slow
 * source) would then find an empty body. Buffered answers cannot be destroyed that way.
 *
 * Slow public map services: when PDOK or 3DBAG has not answered a GET within HEDGE_MS, the same
 * request is sent once more and the first answer wins. A single hung request otherwise costs the
 * whole timeout (8 s). Our own server is never asked twice: its jobs are heavy.
 */
import type { StepContext } from "@vergunbuy/engine";
import { DEFAULT_TIMEOUT_MS, type FetchFn } from "./http.ts";

const keyOf = (input: Parameters<FetchFn>[0], init?: RequestInit) =>
  `${init?.method ?? "GET"} ${urlOf(input)} ${typeof init?.body === "string" ? init.body : ""}`;

const urlOf = (input: Parameters<FetchFn>[0]) =>
  input instanceof Request ? input.url : String(input);

/** A step context that records nothing (for warm jobs; the real step records its own calls). */
export const silentCtx: StepContext = {
  summarize() {},
  degrade() {},
  recordCall() {},
};

export interface Prefetcher {
  /** The fetch the steps use. */
  fetch: FetchFn;
  /** Starts a job early; its requests' answers wait for the step that asks for them. */
  warm(job: (fetchFn: FetchFn) => Promise<unknown>): void;
}

/** Wait this long for a public map service before sending the same request once more. */
export const HEDGE_MS = 2500;
const HEDGE_HOSTS = new Set(["api.pdok.nl", "service.pdok.nl", "api.3dbag.nl"]);

interface Buffered {
  status: number;
  statusText: string;
  headers: Headers;
  body: ArrayBuffer | null;
}

const NULL_BODY = new Set([204, 205, 304]);

async function buffered(p: Promise<Response>): Promise<Buffered> {
  const r = await p;
  return {
    status: r.status,
    statusText: r.statusText,
    headers: new Headers(r.headers),
    body: NULL_BODY.has(r.status) ? null : await r.arrayBuffer(),
  };
}

/** A fresh Response per reader (the body bytes are copied, so readers never share a stream). */
const responseOf = (b: Buffered) =>
  new Response(b.body ? b.body.slice(0) : null, {
    status: b.status,
    statusText: b.statusText,
    headers: b.headers,
  });

function shouldHedge(input: Parameters<FetchFn>[0], init?: RequestInit): boolean {
  if ((init?.method ?? "GET").toUpperCase() !== "GET") return false;
  try {
    return HEDGE_HOSTS.has(new URL(urlOf(input)).hostname);
  } catch {
    return false;
  }
}

export function prefetcher(base: FetchFn, opts: { hedgeMs?: number } = {}): Prefetcher {
  const hedgeMs = opts.hedgeMs ?? HEDGE_MS;
  /** Started by a warm job, not yet asked for by a step. */
  const waiting = new Map<string, Promise<Buffered>>();
  /** Already asked for by a step (a warm job that gets there later shares it). */
  const taken = new Map<string, Promise<Buffered>>();

  const live = (input: Parameters<FetchFn>[0], init?: RequestInit): Promise<Buffered> => {
    const hedge = hedgeMs > 0 && shouldHedge(input, init);
    const p = new Promise<Buffered>((resolve, reject) => {
      let settled = false;
      let running = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        settled = true;
        if (timer) clearTimeout(timer);
        timer = undefined;
      };
      const win = (b: Buffered) => {
        if (settled) return;
        finish();
        resolve(b);
      };
      const lose = (err: unknown) => {
        running--;
        // A hedge still due is cancelled: a request that failed (rather than hung) fails again.
        if (timer) clearTimeout(timer);
        timer = undefined;
        if (settled || running > 0) return;
        finish();
        reject(err);
      };
      const send = (signal?: AbortSignal | null) => {
        running++;
        buffered(base(input, signal === undefined ? init : { ...init, signal })).then(win, lose);
      };
      send();
      if (hedge) {
        timer = setTimeout(() => {
          timer = undefined;
          // Its own timeout: the first request's timer started HEDGE_MS earlier.
          if (!settled) send(AbortSignal.timeout(DEFAULT_TIMEOUT_MS));
        }, hedgeMs);
      }
    });
    p.catch(() => {});
    return p;
  };

  const copy = (p: Promise<Buffered>) => p.then(responseOf);

  const warmFetch: FetchFn = (input, init) => {
    const k = keyOf(input, init);
    const known = taken.get(k) ?? waiting.get(k);
    if (known) return copy(known);
    const p = live(input, init);
    waiting.set(k, p);
    return copy(p);
  };
  const stepFetch: FetchFn = (input, init) => {
    const k = keyOf(input, init);
    const early = waiting.get(k);
    if (early) {
      waiting.delete(k);
      taken.set(k, early);
      return copy(early);
    }
    const p = live(input, init);
    taken.set(k, p);
    return copy(p);
  };
  return {
    fetch: stepFetch,
    warm(job) {
      job(warmFetch).catch(() => {});
    },
  };
}
